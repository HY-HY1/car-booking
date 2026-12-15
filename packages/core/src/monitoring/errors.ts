import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { hitRateLimit } from "../api/rate-limit";
import { PRODUCT_NAME } from "../brand";
import { fromHeader, renderEmail } from "../email/compose";
import { deliver, fromAddress } from "../email/transport";
import { createAdminClient } from "../supabase/admin";
import { adminUrl } from "../urls";
import { cleanPath, errorFacts, fingerprintKey, isBrowserNoise, isControlFlow, type AppName, type ErrorSource } from "./error-rules";

// The platform's own error log: anything that goes wrong in either app is
// kept in error_events (migration 20261207120000), shown on the super-admin's
// System page, and emailed to PLATFORM_ALERT_EMAIL the first time it happens
// (then at most daily while it keeps happening). What feeds it:
//   - each app's src/instrumentation.ts: pages, server actions and routes
//   - the error pages and a listener in the browser (lib/report-error.ts)
//   - background work that catches its own failures: emails, calendar sync,
//     webhooks and the scheduled jobs.
// Reporting never throws, so it can't make a failure worse.

// Which app this server is, set once by instrumentation.ts's register().
let appName: AppName = "core";
export function setAppName(name: AppName) {
  appName = name;
}

export type ErrorContext = {
  source: ErrorSource;
  // A route pattern, action or task name; never a full address with a query.
  location?: string | null;
  tenantSlug?: string | null;
  method?: string | null;
};

// Development only prints errors (the terminal shows them anyway), unless
// ERROR_TRACKING_IN_DEV is set to try this out.
const tracking = () => process.env.NODE_ENV === "production" || Boolean(process.env.ERROR_TRACKING_IN_DEV);

export async function reportError(error: unknown, context: ErrorContext): Promise<void> {
  try {
    const facts = errorFacts(error);
    if (isControlFlow(facts)) return;
    if (context.source === "browser" && isBrowserNoise(facts.message)) return;
    if (!tracking()) return;

    const location = context.location ? (context.source === "browser" ? cleanPath(context.location) : context.location.slice(0, 200)) : null;
    const fingerprint = createHash("sha256").update(fingerprintKey(appName, context.source, facts, location)).digest("hex").slice(0, 32);
    const { data: alert, error: failure } = await createAdminClient().rpc("record_error", {
      p_fingerprint: fingerprint,
      p_app: appName,
      p_source: context.source,
      p_name: facts.name,
      p_message: facts.message,
      p_location: location,
      p_tenant_slug: context.tenantSlug?.slice(0, 60) ?? null,
      p_method: context.method?.slice(0, 10) ?? null,
      p_digest: facts.digest,
      p_stack: facts.stack,
    });
    if (failure) {
      console.error("[errors] couldn't record an error", failure.message);
      return;
    }
    if (alert === true) await alertPlatform(fingerprint, facts, context, location);
  } catch (failure) {
    console.error("[errors] reporting an error failed", failure);
  }
}

async function alertPlatform(fingerprint: string, facts: ReturnType<typeof errorFacts>, context: ErrorContext, location: string | null) {
  const to = process.env.PLATFORM_ALERT_EMAIL;
  if (!to) return;
  const where = { server: "on the server", browser: "in a visitor's browser", background: "in background work" }[context.source];
  const { text, html } = renderEmail({
    content: {
      subject: `[error] ${appName}: ${facts.message.slice(0, 90)}`,
      eyebrow: "New error",
      heading: `${facts.name} ${where}`,
      body: facts.message,
      details: [
        {
          rows: [
            { label: "App", value: appName },
            ...(location ? [{ label: "Where", value: location }] : []),
            ...(context.tenantSlug ? [{ label: "Business", value: context.tenantSlug }] : []),
            ...(facts.digest ? [{ label: "Digest", value: facts.digest }] : []),
          ],
        },
      ],
      button: { label: "See it on the System page", url: adminUrl("/system", { absolute: true }) },
      after: "You'll hear about this one again in a day if it keeps happening, or straight away if it comes back after being marked fixed.",
    },
    audience: "platform",
    brand: { name: PRODUCT_NAME },
    footer: ["Platform alert"],
  });
  const result = await deliver({
    from: fromHeader(`${PRODUCT_NAME} platform alerts`, fromAddress()),
    to,
    subject: `[error] ${appName}: ${facts.message.slice(0, 90)}`,
    text,
    html,
    idempotencyKey: `error:${fingerprint}:${new Date().toISOString().slice(0, 13)}`,
  });
  if (!result.ok) console.error(`[errors] alert email failed: ${result.error}`);
}

// ---------------------------------------------------------------- browser

const browserReportSchema = z.object({
  name: z.string().min(1).max(100),
  message: z.string().min(1).max(2000),
  stack: z.string().max(8000).optional(),
  path: z.string().max(2000),
});

// A crash in a visitor's browser (monitoring/browser-errors.ts), sent through
// each app's server action. Anyone can send one, so it's checked, and each IP
// address is limited to 20 an hour.
export async function recordBrowserError(input: unknown, ip: string, tenantSlug: string | null) {
  if (!tracking()) return;
  const parsed = browserReportSchema.safeParse(input);
  if (!parsed.success) return;
  const limit = await hitRateLimit(`errors:ip:${ip}`, 20, 3600);
  if (!limit.allowed) return;
  const { path, ...error } = parsed.data;
  await reportError(error, { source: "browser", location: path, tenantSlug });
}

// ---------------------------------------------------------------- reading

export type ErrorEvent = {
  id: string;
  app: AppName;
  source: ErrorSource;
  name: string;
  message: string;
  location: string | null;
  tenantSlug: string | null;
  digest: string | null;
  stack: string | null;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
};

// The latest errors, open ones first, for the System page. Null if the table
// isn't there yet (migration 20261207120000 not run).
export async function listErrors(limit = 50): Promise<ErrorEvent[] | null> {
  const { data, error } = await createAdminClient()
    .from("error_events")
    .select("id, app, source, name, message, location, tenant_slug, digest, stack, count, first_seen_at, last_seen_at, resolved_at")
    .order("resolved_at", { ascending: false, nullsFirst: true })
    .order("last_seen_at", { ascending: false })
    .limit(limit);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return null;
    throw error;
  }
  return data.map((r) => ({
    id: r.id,
    app: r.app,
    source: r.source,
    name: r.name,
    message: r.message,
    location: r.location,
    tenantSlug: r.tenant_slug,
    digest: r.digest,
    stack: r.stack,
    count: r.count,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    resolvedAt: r.resolved_at,
  }));
}

export async function markErrorFixed(id: string, fixed: boolean) {
  const { error } = await createAdminClient()
    .from("error_events")
    .update({ resolved_at: fixed ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) throw error;
}

// Errors not seen for 30 days, deleted by the weekly retention job: they may
// hold bits of what people typed, and a fixed problem needs no history.
export async function pruneErrors() {
  const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { error, count } = await createAdminClient().from("error_events").delete({ count: "exact" }).lt("last_seen_at", cutoff);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return 0;
    throw error;
  }
  return count ?? 0;
}
