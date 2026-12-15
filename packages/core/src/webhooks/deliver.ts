import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BOOKING_COLUMNS, bookingResource, LEAD_COLUMNS, leadResource, type BookingRow, type LeadRow } from "../api/resources";
import { seal, unseal } from "../calendar/crypto";
import { reportError } from "../monitoring/errors";
import { createAdminClient } from "../supabase/admin";
import {
  bookingEventFor,
  delivered,
  isPrivateAddress,
  MAX_ATTEMPTS,
  newSigningSecret,
  nextAttemptAt,
  sign,
  webhookUrlProblem,
  type WebhookEvent,
} from "./rules";

// Webhooks out (supabase/migrations/20261112120000_integrations.sql).
//
// sendBookingWebhooks and sendLeadWebhook are called where bookings and leads change.
// Each queues one delivery per endpoint that wants the event and tries it
// once the response has gone (sendSoon); failures are retried by the next event for that business
// and by the daily job (runWebhookJobs). The hooks never throw: a business's
// server being down mustn't lose a booking.

type Db = SupabaseClient;

export const MAX_ENDPOINTS = 10;
const TIMEOUT_MS = 5_000;
// Paused after this many failures in a row; the owner switches it back on.
const PAUSE_AFTER = 50;
const KEEP_DAYS = 30;
// A booking first seen this soon after it was made is new.
const NEW_WITHIN_MS = 60 * 60_000;

const allowLocal = () => process.env.NODE_ENV !== "production";

async function quietly(label: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (error) {
    console.error(`[webhooks] ${label} failed`, error);
    await reportError(error, { source: "background", location: `webhooks: ${label}` });
  }
}

// ------------------------------------------------------------------ payloads

// The shapes are the API's (api/resources.ts), so a booking from a webhook
// and one from GET /v1/bookings/{id} are the same object.

async function leadData(db: Db, tenantId: string, leadId: string) {
  const { data, error } = await db
    .from("leads")
    .select(LEAD_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", leadId)
    .maybeSingle<LeadRow>();
  if (error) throw error;
  return data ? leadResource(data) : null;
}

// ------------------------------------------------------------------ queueing

type Endpoint = { id: string; url: string; secret: string; events: string[] };

async function activeEndpoints(db: Db, tenantId: string): Promise<Endpoint[]> {
  const { data, error } = await db
    .from("webhook_endpoints")
    .select("id, url, secret, events")
    .eq("tenant_id", tenantId)
    .eq("active", true);
  if (error) throw error;
  return data;
}

function envelope(type: string, data: unknown) {
  return { id: `evt_${randomUUID().replace(/-/g, "")}`, type, createdAt: new Date().toISOString(), data };
}

// Sends after the response has gone (Next's after()), so a slow or broken
// receiver never keeps a customer waiting on the Book button. Outside a
// request (a script, the daily job) it just sends now.
async function sendSoon(db: Db, tenantId: string) {
  const task = () => quietly("sending", async () => void (await deliverDue(db, { tenantId, limit: 20 })));
  try {
    const { after } = await import("next/server");
    after(task);
  } catch {
    await task();
  }
}

async function queue(db: Db, tenantId: string, endpoints: Endpoint[], type: WebhookEvent, data: unknown) {
  const wanted = endpoints.filter((e) => e.events.includes(type));
  if (!wanted.length) return;
  const event = envelope(type, data);
  const { error } = await db.from("webhook_deliveries").insert(
    wanted.map((e) => ({ tenant_id: tenantId, endpoint_id: e.id, event_id: event.id, event_type: type, payload: event })),
  );
  if (error) throw error;
  await sendSoon(db, tenantId);
}

// Called wherever a booking changes. Works out what happened from what was
// last sent, so callers don't have to say.
export async function sendBookingWebhooks(tenantId: string, bookingId: string) {
  await quietly("booking event", async () => {
    const db = createAdminClient();
    const endpoints = await activeEndpoints(db, tenantId);
    if (!endpoints.length) return;

    const [booking, state] = await Promise.all([
      db.from("bookings").select(BOOKING_COLUMNS).eq("tenant_id", tenantId).eq("id", bookingId).maybeSingle<BookingRow>(),
      db.from("webhook_booking_state").select("status, starts_at").eq("booking_id", bookingId).maybeSingle(),
    ]);
    if (booking.error) throw booking.error;
    if (state.error) throw state.error;
    const b = booking.data;
    if (!b) return;

    const before = state.data ? { status: state.data.status, startsAt: state.data.starts_at } : null;
    const createdRecently = Date.now() - new Date(b.created_at).getTime() < NEW_WITHIN_MS;
    const type = bookingEventFor(before, { status: b.status, startsAt: b.starts_at }, { createdRecently });

    const saved = await db
      .from("webhook_booking_state")
      .upsert({ booking_id: b.id, tenant_id: tenantId, status: b.status, starts_at: b.starts_at, updated_at: new Date().toISOString() });
    if (saved.error) throw saved.error;
    if (type) await queue(db, tenantId, endpoints, type, { booking: bookingResource(b) });
  });
}

// A new lead (not a returning customer's open one being updated).
export async function sendLeadWebhook(tenantId: string, leadId: string) {
  await quietly("lead event", async () => {
    const db = createAdminClient();
    const endpoints = await activeEndpoints(db, tenantId);
    if (!endpoints.some((e) => e.events.includes("lead.created"))) return;
    const lead = await leadData(db, tenantId, leadId);
    if (lead) await queue(db, tenantId, endpoints, "lead.created", { lead });
  });
}

// ------------------------------------------------------------------ sending

type Attempt = { status: number | null; body: string };

// Refuses to send anywhere on a private network. The name is looked up once,
// that answer is checked, and the connection goes to the address that was
// checked: looking it up again to connect would let a name that answers
// differently the second time (DNS rebinding) reach 127.0.0.1 or the cloud's
// metadata address after passing the check.
class PrivateAddressError extends Error {
  code = "EPRIVATE";
}

const pinnedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { all: true }, (error, found) => {
    const addresses = found as unknown as LookupAddress[];
    if (error) return callback(error, "", 4);
    if (!addresses?.length) return callback(Object.assign(new Error("Not found"), { code: "ENOTFOUND" }), "", 4);
    if (addresses.some((a) => isPrivateAddress(a.address))) return callback(new PrivateAddressError("Private address"), "", 4);
    const first = addresses[0]!;
    // Node asks for every address when it tries IPv4 and IPv6 side by side.
    if ((options as { all?: boolean }).all) {
      return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, [first]);
    }
    callback(null, first.address, first.family);
  });
};

const PRIVATE = "The address points at a private network, so nothing was sent.";

function post(url: string, headers: Record<string, string>, body: string): Promise<Attempt> {
  const target = new URL(url);
  const host = target.hostname.replace(/^\[|\]$/g, "");
  // An address written as numbers isn't looked up, so it's checked here.
  if (!allowLocal() && isIP(host) && isPrivateAddress(host)) return Promise.resolve({ status: null, body: PRIVATE });

  return new Promise((resolve) => {
    let settled = false;
    const finish = (attempt: Attempt) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(attempt);
    };
    const send = target.protocol === "https:" ? httpsRequest : httpRequest;
    const req = send(
      target,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          "User-Agent": "BookingWebhooks/1",
          ...headers,
        },
        // Local development may post to localhost; production never can.
        lookup: allowLocal() ? undefined : pinnedLookup,
      },
      // Redirects aren't followed: one could point anywhere, and the receiver
      // should give its final address.
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          if (text.length < 500) text += chunk;
        });
        res.on("end", () => finish({ status: res.statusCode ?? null, body: text.slice(0, 500) }));
        res.on("error", () => finish({ status: res.statusCode ?? null, body: text.slice(0, 500) }));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish({ status: null, body: `No answer within ${TIMEOUT_MS / 1000} seconds.` });
    }, TIMEOUT_MS);
    req.on("error", (error: NodeJS.ErrnoException) => {
      if (error instanceof PrivateAddressError || error.code === "EPRIVATE") return finish({ status: null, body: PRIVATE });
      if (error.code === "ENOTFOUND" || error.code === "EAI_AGAIN") return finish({ status: null, body: "The address couldn't be found (DNS)." });
      finish({ status: null, body: "Couldn't connect." });
    });
    req.end(body);
  });
}

type DueRow = {
  id: string;
  tenant_id: string;
  event_id: string;
  payload: unknown;
  attempts: number;
  next_attempt_at: string;
  endpoint: { id: string; url: string; secret: string; active: boolean; consecutive_failures: number } | null;
};

async function attempt(db: Db, row: DueRow): Promise<Attempt> {
  const endpoint = row.endpoint;
  const now = new Date();
  if (!endpoint?.active) {
    await db.from("webhook_deliveries").update({ status: "failed", response_body: "The webhook was switched off." }).eq("id", row.id);
    return { status: null, body: "The webhook was switched off." };
  }
  const secret = unseal(endpoint.secret);
  const body = JSON.stringify(row.payload);
  const timestamp = Math.floor(now.getTime() / 1000);
  const result = secret
    ? await post(endpoint.url, {
        "Webhook-Id": row.event_id,
        "Webhook-Timestamp": String(timestamp),
        "Webhook-Signature": sign(secret, row.event_id, timestamp, body),
      }, body)
    : { status: null, body: "The signing secret can't be read any more. Roll the secret." };

  const ok = delivered(result.status);
  const attempts = row.attempts + 1;
  const next = ok ? null : nextAttemptAt(attempts, now);
  const failedForGood = !ok && (!next || attempts >= MAX_ATTEMPTS);
  const updated = await db
    .from("webhook_deliveries")
    .update({
      attempts,
      status: ok ? "delivered" : failedForGood ? "failed" : "pending",
      next_attempt_at: (next ?? now).toISOString(),
      response_status: result.status,
      response_body: result.body || null,
      delivered_at: ok ? now.toISOString() : null,
    })
    .eq("id", row.id);
  if (updated.error) throw updated.error;

  const failures = ok ? 0 : endpoint.consecutive_failures + 1;
  const ep = await db
    .from("webhook_endpoints")
    .update({
      last_delivery_at: now.toISOString(),
      last_status: result.status,
      consecutive_failures: failures,
      ...(failures >= PAUSE_AFTER && { active: false }),
    })
    .eq("id", endpoint.id);
  if (ep.error) throw ep.error;
  return result;
}

// Sends what's due, oldest first. Each row is claimed (its next try pushed
// back) before sending, so two runs at once don't both send it.
async function deliverDue(db: Db, opts: { tenantId?: string; limit: number; ids?: string[] }) {
  let q = db
    .from("webhook_deliveries")
    .select("id, tenant_id, event_id, payload, attempts, next_attempt_at, endpoint:webhook_endpoints(id, url, secret, active, consecutive_failures)")
    .eq("status", "pending")
    .lte("next_attempt_at", new Date().toISOString())
    .order("next_attempt_at")
    .limit(opts.limit);
  if (opts.tenantId) q = q.eq("tenant_id", opts.tenantId);
  if (opts.ids) q = q.in("id", opts.ids);
  const { data, error } = await q.returns<DueRow[]>();
  if (error) throw error;

  let sent = 0;
  let failed = 0;
  for (const row of data) {
    const claimed = await db
      .from("webhook_deliveries")
      .update({ next_attempt_at: new Date(Date.now() + 2 * 60_000).toISOString() })
      .eq("id", row.id)
      .eq("next_attempt_at", row.next_attempt_at)
      .select("id");
    if (claimed.error) throw claimed.error;
    if (!claimed.data.length) continue;
    const result = await attempt(db, row);
    if (delivered(result.status)) sent++;
    else failed++;
  }
  return { sent, failed };
}

// Daily (and whenever the job runs): retries what's due and clears out old
// deliveries, which hold customer details.
export async function runWebhookJobs() {
  const db = createAdminClient();
  const result = await deliverDue(db, { limit: 500 });
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
  const { error } = await db.from("webhook_deliveries").delete().lt("created_at", cutoff);
  if (error) throw error;
  return result;
}

// After a customer is erased: what was sent about them isn't kept here.
export async function forgetCustomerDeliveries(tenantId: string, customerId: string) {
  const db = createAdminClient();
  for (const path of ["data->booking->customer->>id", "data->lead->customer->>id"]) {
    const { error } = await db.from("webhook_deliveries").delete().eq("tenant_id", tenantId).eq(`payload->${path}`, customerId);
    if (error) throw error;
  }
}

// ------------------------------------------------------------------ managing

export type EndpointSummary = {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  active: boolean;
  consecutiveFailures: number;
  lastDeliveryAt: string | null;
  lastStatus: number | null;
  createdAt: string;
  recent: {
    id: string;
    eventType: string;
    status: string;
    attempts: number;
    responseStatus: number | null;
    responseBody: string | null;
    createdAt: string;
    nextAttemptAt: string;
  }[];
};

export async function listEndpoints(tenantId: string): Promise<EndpointSummary[]> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("webhook_endpoints")
    .select("id, url, description, events, active, consecutive_failures, last_delivery_at, last_status, created_at")
    .eq("tenant_id", tenantId)
    .order("created_at");
  if (error) throw error;
  if (!data.length) return [];
  const recent = await Promise.all(
    data.map((e) =>
      db
        .from("webhook_deliveries")
        .select("id, event_type, status, attempts, response_status, response_body, created_at, next_attempt_at")
        .eq("tenant_id", tenantId)
        .eq("endpoint_id", e.id)
        .order("created_at", { ascending: false })
        .limit(15),
    ),
  );
  return data.map((e, i) => {
    const r = recent[i];
    if (r.error) throw r.error;
    return {
      id: e.id,
      url: e.url,
      description: e.description,
      events: e.events,
      active: e.active,
      consecutiveFailures: e.consecutive_failures,
      lastDeliveryAt: e.last_delivery_at,
      lastStatus: e.last_status,
      createdAt: e.created_at,
      recent: r.data.map((d) => ({
        id: d.id,
        eventType: d.event_type,
        status: d.status,
        attempts: d.attempts,
        responseStatus: d.response_status,
        responseBody: d.response_body,
        createdAt: d.created_at,
        nextAttemptAt: d.next_attempt_at,
      })),
    };
  });
}

export type EndpointInput = { url: string; description: string | null; events: WebhookEvent[] };

export function endpointProblem(url: string) {
  return webhookUrlProblem(url, { allowLocal: allowLocal() });
}

// Returns the signing secret, which is shown once.
export async function createEndpoint(tenantId: string, userId: string | null, input: EndpointInput) {
  const problem = endpointProblem(input.url);
  if (problem) return { error: problem } as const;
  const db = createAdminClient();
  const count = await db.from("webhook_endpoints").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  if (count.error) throw count.error;
  if ((count.count ?? 0) >= MAX_ENDPOINTS) return { error: `You can have up to ${MAX_ENDPOINTS} webhooks.`, limit: true } as const;
  const secret = newSigningSecret(randomBytes(24));
  const { data, error } = await db
    .from("webhook_endpoints")
    .insert({ tenant_id: tenantId, created_by: userId, url: input.url.trim(), description: input.description, events: input.events, secret: seal(secret) })
    .select("id")
    .single();
  if (error) throw error;
  return { id: data.id, secret } as const;
}

export async function updateEndpoint(tenantId: string, id: string, input: EndpointInput & { active: boolean }) {
  const problem = endpointProblem(input.url);
  if (problem) return { error: problem };
  const { error } = await createAdminClient()
    .from("webhook_endpoints")
    .update({
      url: input.url.trim(),
      description: input.description,
      events: input.events,
      active: input.active,
      // Switching it back on starts the count again.
      ...(input.active && { consecutive_failures: 0 }),
    })
    .eq("tenant_id", tenantId)
    .eq("id", id);
  if (error) throw error;
  return {};
}

export async function deleteEndpoint(tenantId: string, id: string) {
  const { error } = await createAdminClient().from("webhook_endpoints").delete().eq("tenant_id", tenantId).eq("id", id);
  if (error) throw error;
}

export async function rollSecret(tenantId: string, id: string) {
  const secret = newSigningSecret(randomBytes(24));
  const { data, error } = await createAdminClient()
    .from("webhook_endpoints")
    .update({ secret: seal(secret) })
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .select("id");
  if (error) throw error;
  return data.length ? secret : null;
}

// A "ping" event to check the address and the signature, sent now.
export async function sendTestEvent(tenantId: string, id: string) {
  const db = createAdminClient();
  const event = envelope("ping", { message: "A test from your booking dashboard. Nothing has happened to a booking." });
  const inserted = await db
    .from("webhook_deliveries")
    .insert({ tenant_id: tenantId, endpoint_id: id, event_id: event.id, event_type: "ping", payload: event, attempts: MAX_ATTEMPTS - 1 })
    .select("id")
    .single();
  if (inserted.error) throw inserted.error;
  await deliverDue(db, { tenantId, limit: 1, ids: [inserted.data.id] });
  const { data, error } = await db.from("webhook_deliveries").select("status, response_status, response_body").eq("id", inserted.data.id).single();
  if (error) throw error;
  return { ok: data.status === "delivered", status: data.response_status as number | null, body: data.response_body as string | null };
}

// Sends one delivery again now, whatever happened to it before.
export async function resendDelivery(tenantId: string, deliveryId: string) {
  const db = createAdminClient();
  const { data, error } = await db
    .from("webhook_deliveries")
    .update({ status: "pending", next_attempt_at: new Date().toISOString(), attempts: MAX_ATTEMPTS - 1 })
    .eq("tenant_id", tenantId)
    .eq("id", deliveryId)
    .select("id");
  if (error) throw error;
  if (!data.length) return false;
  await deliverDue(db, { tenantId, limit: 1, ids: [deliveryId] });
  return true;
}
