import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { calendarBusyByResource } from "../calendar/sync";
import { bookingChanged } from "./changed";
import { sendLeadWebhook } from "../webhooks/deliver";
import { beforeAfterOf } from "./before-after-load";
import { ADDRESS_HAS_LINK, addressHasLink, formatPhone, looksLikeLink, NAME_HAS_LINK, normalizePhone, normalizePostcode } from "../customer-fields";
import { notifyBookingSecured, notifyMarketingConsent } from "../email/notify";
import { attachPhotos, MAX_PHOTOS } from "../photos";
import { verifiedSender } from "../email/senders-server";
import { notificationsOf } from "../settings/notifications";
import { createAdminClient } from "../supabase/admin";
import { getTenantPayments } from "../stripe/accounts";
import { depositDescription } from "../stripe/checkout";
import { collectsDepositOnline, holdMinutesFor } from "../stripe/rules";
import { loadAssessment } from "./assess";
import { dayRange, type BusyPeriod } from "./availability";
import { bookableDatesFor, bookableDatesForAny, openSlots } from "./capacity";
import { availabilityStrip, type NextAvailability } from "./next-available";
import {
  addOnSchema,
  bookingSettingsSchema,
  bufferFor,
  formatPence,
  locationTypeSchema,
  multiCarOf,
  withExtraCars,
  resourceSchema,
  resourcesFor,
  serviceSchema,
  sizeClassSchema,
  type AddOn,
  type BookingSettings,
  type LocationType,
  type Resource,
  type Service,
} from "./config";
import {
  checkServiceArea,
  coordsFor,
  estimateDriveMins,
  haversineMiles,
  isUkPostcode,
  lookupPostcodes,
  type Coords,
} from "./geo";
import { conditionCheck } from "./condition";
import { PHOTO_PRICING } from "./photo-pricing";
import { getQuote, QuoteError, type ExtraCarInput, type Quote } from "./pricing";
import { findPromo } from "./promo";
import { applyPromo } from "./promo-rules";
import { SITE_NEED_LABELS, siteNeedsOf, unmetSiteNeed } from "./site-needs";
import { isIsoDate, localDate, localTime } from "./time";
import { detailsSchema } from "./answers";

// The booking engine: the tool layer the booking form uses today and the
// Booking Agent will call tomorrow. Every function takes the tenant id from
// the caller's server context (hostname or session), parses the rest of its
// input as untrusted, applies the tenant's rules and returns a small result.
// Errors customers can act on come back as { ok: false, message }.

export type EngineResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; code: string; message: string };

function fail(code: string, message: string) {
  return { ok: false as const, code, message };
}

function invalid(error: z.ZodError) {
  return fail("invalid_input", error.issues[0]?.message ?? "Check your answers and try again.");
}

export type BookingConfig = {
  // offers_mobile / offers_unit here mean "can actually be booked": switched
  // on, and with at least one active van or bay to do it.
  settings: BookingSettings;
  services: Service[];
  addOns: AddOn[];
  // Active vans and bays, in the order they're filled.
  resources: Resource[];
};

// list_services: everything a customer can pick from. Null until the tenant
// has booking settings.
export async function getBookingConfig(tenantId: string): Promise<BookingConfig | null> {
  const db = createAdminClient();
  const [settings, services, addOns, resources, beforeAfter] = await Promise.all([
    db.from("booking_settings").select("*").eq("tenant_id", tenantId).maybeSingle(),
    db
      .from("services")
      .select("id, name, description, tagline, includes, image_path, slug, badge, body, not_included, gallery, steps, faqs, seo_title, seo_description, duration_mins, base_price_pence, size_adjustments, location_types")
      .eq("tenant_id", tenantId)
      .eq("active", true)
      .order("sort_order")
      .order("name"),
    db
      .from("add_ons")
      .select("id, name, description, price_pence, duration_mins, service_ids")
      .eq("tenant_id", tenantId)
      .eq("active", true)
      .order("sort_order")
      .order("name"),
    db
      .from("resources")
      .select("id, name, location_types, weekly_hours, sort_order")
      .eq("tenant_id", tenantId)
      .eq("active", true)
      .order("sort_order")
      .order("created_at"),
    beforeAfterOf(db, tenantId),
  ]);
  if (settings.error) throw settings.error;
  if (services.error) throw services.error;
  if (addOns.error) throw addOns.error;
  if (resources.error) throw resources.error;
  if (!settings.data) return null;

  const parsed = bookingSettingsSchema.parse(settings.data);
  const active = z.array(resourceSchema).parse(resources.data);
  return {
    settings: {
      ...parsed,
      offers_mobile: parsed.offers_mobile && resourcesFor(active, "mobile").length > 0,
      offers_unit: parsed.offers_unit && resourcesFor(active, "unit").length > 0,
    },
    services: z.array(serviceSchema).parse(services.data.map((s) => ({ ...s, before_after: beforeAfter.get(s.id) ?? [] }))),
    addOns: z.array(addOnSchema).parse(addOns.data),
    resources: active,
  };
}

async function requireConfig(tenantId: string) {
  const config = await getBookingConfig(tenantId);
  if (!config) throw new Error(`Tenant ${tenantId} has no booking settings`);
  return config;
}

// ---------------------------------------------------------------- inputs

const postcodeSchema = z
  .string()
  .trim()
  .refine(isUkPostcode, "Enter a full UK postcode, like BS1 4DJ.")
  .transform(normalizePostcode);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || undefined);

const registrationSchema = optionalText(10).transform((v) => v?.replace(/\s/g, "").toUpperCase() || undefined);

// A car after the first, on the same visit. Make and model are only needed
// to book (holdSlot checks); a quote or the diary only need the job.
const extraCarSchema = z.object({
  serviceId: z.uuid(),
  sizeClass: sizeClassSchema,
  addOnIds: z.array(z.uuid()).max(20).default([]),
  make: optionalText(60),
  model: optionalText(60),
  registration: registrationSchema,
});

export const quoteRequestSchema = z.object({
  serviceId: z.uuid(),
  sizeClass: sizeClassSchema,
  // The photo check (assess.ts) that decides the condition level, if any.
  assessmentId: z.uuid().nullish(),
  addOnIds: z.array(z.uuid()).max(20).default([]),
  locationType: locationTypeSchema,
  // More cars on the same visit (Settings → Hours & rules → More than one car).
  extraCars: z.array(extraCarSchema).max(3).default([]),
});
export type QuoteRequest = z.input<typeof quoteRequestSchema>;

export const contactSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(200).refine((v) => !looksLikeLink(v), NAME_HAS_LINK),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  phone: z
    .string()
    .trim()
    .refine((v) => normalizePhone(v) !== null, "Enter a valid phone number.")
    .transform((v) => normalizePhone(v)!),
  emailMarketing: z.boolean().default(false),
});

const accessSchema = z.object({
  // Yes or no. "Not sure" was an answer once; a form still open from then
  // sends it, and it's read as unanswered rather than refused.
  water: z.enum(["yes", "no"]).optional().catch(undefined),
  power: z.enum(["yes", "no"]).optional().catch(undefined),
  parking: z.enum(["driveway", "street", "car_park", "other"]).optional(),
  carLocation: optionalText(300),
});

export const leadRequestSchema = quoteRequestSchema.extend({
  contact: contactSchema,
  postcode: postcodeSchema.optional(),
  addressLine: optionalText(300).refine((v) => !v || !addressHasLink(v), ADDRESS_HAS_LINK),
  source: z.string().max(50).default("booking_page"),
  // Photos uploaded earlier in the flow (see photos.ts), to attach.
  photoIds: z.array(z.uuid()).max(MAX_PHOTOS).default([]),
  // What they've told us so far, kept on the lead so the owner sees it even
  // if they never finish booking.
  draft: z
    .object({
      vehicle: z.object({ make: optionalText(60), model: optionalText(60), registration: registrationSchema }).optional(),
      access: accessSchema.optional(),
      details: detailsSchema.optional(),
    })
    .optional(),
});
export type LeadRequest = z.input<typeof leadRequestSchema>;

export const slotRequestSchema = quoteRequestSchema.extend({
  postcode: postcodeSchema.optional(),
  date: z.string().refine(isIsoDate, "Pick a date."),
});
export type SlotRequest = z.input<typeof slotRequestSchema>;

export const openDatesRequestSchema = quoteRequestSchema.extend({
  postcode: postcodeSchema.optional(),
});
export type OpenDatesRequest = z.input<typeof openDatesRequestSchema>;

export const holdRequestSchema = leadRequestSchema.extend({
  startsAt: z.iso.datetime({ offset: true }),
  // Make and model are required so the owner knows what they're detailing.
  // Not limited to vehicles/catalog.ts: "Other" lets customers type theirs.
  vehicle: z.object({
    make: z.string().trim().min(1, "Choose the car's make.").max(60),
    model: z.string().trim().min(1, "Choose the car's model.").max(60),
    registration: registrationSchema,
  }),
  access: accessSchema.prefault({}),
  details: detailsSchema.prefault({}),
  notes: optionalText(1000),
  // The total the customer was shown. If prices changed while they were
  // booking, they see the new total before anything is held.
  expectedTotalPence: z.number().int().optional(),
  promoCode: optionalText(30),
});
export type HoldRequest = z.input<typeof holdRequestSchema>;

// ---------------------------------------------------------------- get_quote

// The condition level comes from the photo check the booking form sent back
// (assess.ts), read from the stored row so the browser can't choose it. With
// photo pricing off there's no level, and none is recorded.
async function quoteFor(tenantId: string, config: BookingConfig, req: z.output<typeof quoteRequestSchema>, travelMiles?: number | null) {
  const service = config.services.find((s) => s.id === req.serviceId);
  if (!service) return fail("unknown_service", "That service isn't available.");
  const multiCar = multiCarOf(config.settings.multi_car);
  if (req.extraCars.length > 0 && !multiCar.enabled) {
    return fail("multi_car_off", "Only one car can be booked at a time. Book the other car separately.");
  }
  if (req.extraCars.length > multiCar.max_cars - 1) {
    return fail("too_many_cars", `Up to ${multiCar.max_cars} cars can be booked together.`);
  }
  const extraCars: ExtraCarInput[] = [];
  for (const car of req.extraCars) {
    const s = config.services.find((x) => x.id === car.serviceId);
    if (!s) return fail("unknown_service", "One of the services isn't available any more.");
    extraCars.push({ service: s, sizeClass: car.sizeClass, addOnIds: car.addOnIds });
  }
  const assessment = PHOTO_PRICING && req.assessmentId ? await loadAssessment(tenantId, req.assessmentId) : null;
  const condition = PHOTO_PRICING ? conditionCheck(config.settings.condition_tiers, assessment) : null;
  try {
    const quote = getQuote({
      service,
      addOns: config.addOns,
      addOnIds: req.addOnIds,
      sizeClass: req.sizeClass,
      conditionKey: condition?.key ?? null,
      locationType: req.locationType,
      travelMiles,
      settings: config.settings,
      extraCars,
      setupMins: multiCar.setup_mins,
    });
    return { ok: true as const, quote, condition };
  } catch (error) {
    if (error instanceof QuoteError) return fail(error.code, error.message);
    throw error;
  }
}

// get_quote: the price for a job. A postcode adds any travel fee.
export async function quote(tenantId: string, input: unknown): Promise<EngineResult<{ quote: Quote }>> {
  const parsed = openDatesRequestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const config = await requireConfig(tenantId);
  return quoteFor(tenantId, config, parsed.data, await travelMilesFor(config.settings, parsed.data.postcode));
}

// ---------------------------------------------------------------- check_service_area

async function areaCheck(settings: BookingSettings, postcode: string) {
  const lookup = await lookupPostcodes([postcode, settings.base_postcode ?? postcode]);
  const job = coordsFor(lookup, postcode);
  // null = postcodes.io says the postcode doesn't exist.
  if (lookup.get(postcode.replace(/\s/g, "")) === null) {
    return fail("unknown_postcode", "We couldn't find that postcode. Check it and try again.");
  }
  const result = checkServiceArea(postcode, settings.service_area, {
    job,
    base: coordsFor(lookup, settings.base_postcode),
  });
  if (result.ok) return { ok: true as const, miles: result.miles };
  // Lookup service unreachable: let the booking through rather than lose
  // it; the owner sees the postcode on the booking.
  if (result.reason === "unknown_postcode") return { ok: true as const, miles: undefined };
  return fail(
    "outside_area",
    "Sorry, that's outside the area we cover. Get in touch and we'll see what we can do.",
  );
}

export async function checkArea(
  tenantId: string,
  input: unknown,
): Promise<EngineResult<{ miles?: number; travelMiles?: number | null }>> {
  const parsed = postcodeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { settings } = await requireConfig(tenantId);
  const area = await areaCheck(settings, parsed.data);
  return area.ok ? { ...area, travelMiles: await travelMilesFor(settings, parsed.data) } : area;
}

// How far a job is, for the travel fee: from the nearest territory's centre,
// or the business's base postcode. Null when no fee is set or it can't be told.
export async function travelMilesFor(settings: BookingSettings, postcode: string | null | undefined) {
  if (!settings.travel_fee || !postcode) return null;
  const lookup = await lookupPostcodes([postcode, settings.base_postcode ?? postcode]);
  const job = coordsFor(lookup, postcode);
  if (!job) return null;
  const area = settings.service_area;
  const origins: Coords[] = "territories" in area ? area.territories : [coordsFor(lookup, settings.base_postcode)].filter((c): c is Coords => !!c);
  if (origins.length === 0) return null;
  return Math.round(Math.min(...origins.map((o) => haversineMiles(o, job))) * 10) / 10;
}

// ---------------------------------------------------------------- check_availability

function jobPostcode(settings: BookingSettings, req: { locationType: string; postcode?: string }) {
  return req.locationType === "unit" ? settings.unit_postcode : (req.postcode ?? null);
}

// Each van's and bay's jobs and blocked time overlapping a stretch of time,
// as busy periods. Travel is measured from each job to `postcode`; the gap
// kept depends on whether both jobs are at the shop. Time off for the whole
// business goes in every resource's list, time off for one only in its own.
// Busy times in Google Calendar count as time off for the vans using that
// calendar. `exclude` leaves one booking out: the one being moved, so its
// current time doesn't count against it.
export async function loadBusyByResource(
  db: SupabaseClient,
  tenantId: string,
  settings: BookingSettings,
  resources: Resource[],
  from: Date,
  to: Date,
  postcode: string,
  locationType: LocationType,
  exclude?: string,
): Promise<Map<string, BusyPeriod[]>> {
  let bookingsQuery = db
    .from("bookings")
    .select("starts_at, ends_at, postcode, status, hold_expires_at, resource_id, location_type")
    .eq("tenant_id", tenantId)
    .in("status", ["held", "requested", "confirmed"])
    .lt("starts_at", to.toISOString())
    .gt("ends_at", from.toISOString());
  if (exclude) bookingsQuery = bookingsQuery.neq("id", exclude);
  const [bookings, blocked, calendarBusy] = await Promise.all([
    bookingsQuery,
    db
      .from("blocked_times")
      .select("starts_at, ends_at, resource_id")
      .eq("tenant_id", tenantId)
      .lt("starts_at", to.toISOString())
      .gt("ends_at", from.toISOString()),
    calendarBusyByResource(
      db,
      tenantId,
      resources.map((r) => r.id),
      from,
      to,
    ),
  ]);
  if (bookings.error) throw bookings.error;
  if (blocked.error) throw blocked.error;

  const now = Date.now();
  // A hold only counts until it lapses; requested and confirmed jobs always do.
  const live = bookings.data.filter(
    (b) => b.status !== "held" || new Date(b.hold_expires_at).getTime() > now,
  );

  const lookup = await lookupPostcodes([postcode, ...live.map((b) => b.postcode)]);
  const here = coordsFor(lookup, postcode);

  const busy = new Map<string, BusyPeriod[]>(resources.map((r) => [r.id, []]));
  for (const b of live) {
    const there = coordsFor(lookup, b.postcode);
    busy.get(b.resource_id)?.push({
      kind: "job",
      start: new Date(b.starts_at),
      end: new Date(b.ends_at),
      travelMins: here && there ? estimateDriveMins(haversineMiles(here, there)) : undefined,
      bufferMins: bufferFor(settings, b.location_type, locationType),
    });
  }
  for (const b of blocked.data) {
    const period: BusyPeriod = { kind: "blocked", start: new Date(b.starts_at), end: new Date(b.ends_at) };
    if (b.resource_id) busy.get(b.resource_id)?.push(period);
    else for (const list of busy.values()) list.push(period);
  }
  for (const [resourceId, periods] of calendarBusy) {
    for (const p of periods) busy.get(resourceId)?.push({ kind: "blocked", start: p.start, end: p.end });
  }
  return busy;
}

async function loadBusyForDay(
  db: SupabaseClient,
  tenantId: string,
  settings: BookingSettings,
  resources: Resource[],
  date: string,
  postcode: string,
  locationType: LocationType,
) {
  const { from, to } = dayRange(date, settings.timezone);
  return loadBusyByResource(db, tenantId, settings, resources, from, to, postcode, locationType);
}

export type Slot = { startsAt: string; time: string };

export async function findSlots(
  tenantId: string,
  input: unknown,
): Promise<EngineResult<{ date: string; slots: Slot[] }>> {
  const parsed = slotRequestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const req = parsed.data;

  const config = await requireConfig(tenantId);
  const quoted = await quoteFor(tenantId, config, req);
  if (!quoted.ok) return quoted;

  const postcode = jobPostcode(config.settings, req);
  if (!postcode) return fail("postcode_required", "Enter the postcode where the car will be.");

  const busyByResource = await loadBusyForDay(
    createAdminClient(),
    tenantId,
    config.settings,
    config.resources,
    req.date,
    postcode,
    req.locationType,
  );
  const offers = openSlots({
    date: req.date,
    durationMins: quoted.quote.duration_mins,
    locationType: req.locationType,
    settings: config.settings,
    resources: config.resources,
    busyByResource,
    now: new Date(),
  });

  return {
    ok: true,
    date: req.date,
    slots: offers.map((o) => ({
      startsAt: o.start.toISOString(),
      time: localTime(o.start, config.settings.timezone),
    })),
  };
}

// check_availability across the whole booking window: which days have at
// least one start time free for this job. Lets the calendar grey out days
// that are closed or fully booked, instead of the customer finding out by
// picking them one at a time.
export async function findOpenDates(
  tenantId: string,
  input: unknown,
): Promise<EngineResult<{ dates: string[] }>> {
  const parsed = openDatesRequestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const req = parsed.data;

  const config = await requireConfig(tenantId);
  const quoted = await quoteFor(tenantId, config, req);
  if (!quoted.ok) return quoted;

  const postcode = jobPostcode(config.settings, req);
  if (!postcode) return fail("postcode_required", "Enter the postcode where the car will be.");

  const now = new Date();
  const candidates = bookableDatesFor(config.settings, config.resources, req.locationType, now);
  if (candidates.length === 0) return { ok: true, dates: [] };

  // One read for the whole window, then each day is checked against it.
  const from = dayRange(candidates[0], config.settings.timezone).from;
  const to = dayRange(candidates[candidates.length - 1], config.settings.timezone).to;
  const busyByResource = await loadBusyByResource(
    createAdminClient(),
    tenantId,
    config.settings,
    config.resources,
    from,
    to,
    postcode,
    req.locationType,
  );

  const dates = candidates.filter(
    (date) =>
      openSlots({
        date,
        durationMins: quoted.quote.duration_mins,
        locationType: req.locationType,
        settings: config.settings,
        resources: config.resources,
        busyByResource,
        now,
      }).length > 0,
  );
  return { ok: true, dates };
}

// The booking page's "next available": which days a job of `durationMins` still
// fits, at the address (travel measured from the base) or at the shop,
// whichever the business offers. A guide to draw customers in, not a promise:
// the booking form checks the real job and place.
export async function nextAvailability(
  tenantId: string,
  config: BookingConfig,
  durationMins: number,
  now = new Date(),
): Promise<NextAvailability | null> {
  const { settings, resources } = config;
  const kinds = (["mobile", "unit"] as const).filter((k) => (k === "mobile" ? settings.offers_mobile : settings.offers_unit));
  if (kinds.length === 0 || durationMins <= 0) return null;

  const workingDays = bookableDatesForAny(settings, resources, [...kinds], now);
  const today = localDate(now, settings.timezone);
  if (workingDays.length === 0) return availabilityStrip({ today, workingDays, openDays: [] });

  const from = dayRange(workingDays[0], settings.timezone).from;
  const to = dayRange(workingDays[workingDays.length - 1], settings.timezone).to;
  const db = createAdminClient();
  const open = new Set<string>();
  await Promise.all(
    kinds.map(async (locationType) => {
      const postcode = (locationType === "unit" ? settings.unit_postcode : settings.base_postcode) ?? settings.unit_postcode ?? settings.base_postcode;
      const busyByResource = await loadBusyByResource(db, tenantId, settings, resources, from, to, postcode ?? "", locationType);
      for (const date of bookableDatesFor(settings, resources, locationType, now)) {
        if (open.has(date)) continue;
        const offers = openSlots({ date, durationMins, locationType, settings, resources, busyByResource, now });
        if (offers.length > 0) open.add(date);
      }
    }),
  );
  return availabilityStrip({ today, workingDays, openDays: [...open] });
}

// The service area as circles for the booking page's map. Centres are rounded
// to about a kilometre: a radius around a base postcode is often the owner's
// home, which customers don't need pinpointed. Postcode districts have no
// circles; the page lists them instead.
export type CoverageCircle = { lat: number; lng: number; miles: number };

export async function coverageCircles(settings: BookingSettings): Promise<CoverageCircle[]> {
  const round = (n: number) => Math.round(n * 100) / 100;
  const area = settings.service_area;
  if ("territories" in area) return area.territories.map((t) => ({ lat: round(t.lat), lng: round(t.lng), miles: t.radius_miles }));
  if ("radius_miles" in area && settings.base_postcode) {
    const base = coordsFor(await lookupPostcodes([settings.base_postcode]), settings.base_postcode);
    return base ? [{ lat: round(base.lat), lng: round(base.lng), miles: area.radius_miles }] : [];
  }
  return [];
}

// ---------------------------------------------------------------- customers and leads

type Contact = z.output<typeof contactSchema>;

async function upsertCustomer(
  db: SupabaseClient,
  tenantId: string,
  contact: Contact,
  place: { postcode?: string; addressLine?: string },
  retry = true,
): Promise<string> {
  const byEmail = await db
    .from("customers")
    .select("id, phone, address_line, postcode, email_marketing")
    .eq("tenant_id", tenantId)
    .eq("email", contact.email)
    .maybeSingle();
  if (byEmail.error) throw byEmail.error;
  const existing = byEmail.data;

  if (existing) {
    // Fill gaps only; never overwrite what the owner has recorded, and
    // never withdraw consent from here (that's an explicit opt-out).
    const patch: Record<string, unknown> = {};
    if (!existing.phone) patch.phone = contact.phone;
    if (!existing.address_line && place.addressLine) patch.address_line = place.addressLine;
    if (!existing.postcode && place.postcode) patch.postcode = place.postcode;
    if (Object.keys(patch).length) {
      const { error } = await db.from("customers").update(patch).eq("tenant_id", tenantId).eq("id", existing.id);
      // 23505: the phone belongs to another customer; keep both.
      if (error && error.code !== "23505") throw error;
    }
    if (contact.emailMarketing && !existing.email_marketing) await askMarketingConsent(db, tenantId, existing.id);
    return existing.id;
  }

  // Not known by email. Their phone may be on another customer's record, but
  // a number typed into a public form proves nothing: joining the two would
  // send that customer's confirmations, invoices and manage links to whatever
  // address was typed here. So it's a new customer, without the phone (one
  // customer per number), and a note for the owner to merge them if they're
  // the same person.
  const byPhone = await db
    .from("customers")
    .select("name")
    .eq("tenant_id", tenantId)
    .eq("phone", contact.phone)
    .maybeSingle();
  if (byPhone.error) throw byPhone.error;
  const phoneTaken = byPhone.data;

  const { data, error } = await db
    .from("customers")
    .insert({
      tenant_id: tenantId,
      name: contact.name,
      email: contact.email,
      phone: phoneTaken ? null : contact.phone,
      notes: phoneTaken
        ? `Booked online with phone ${formatPhone(contact.phone)}, which is already on ${phoneTaken.name}'s record. If they're the same person, merge them.`
        : null,
      address_line: place.addressLine ?? null,
      postcode: place.postcode ?? null,
      source: "booking_page",
    })
    .select("id")
    .single();
  // Created by a parallel request between our lookup and insert.
  if (error?.code === "23505" && retry) return upsertCustomer(db, tenantId, contact, place, false);
  if (error) throw error;
  if (contact.emailMarketing) await askMarketingConsent(db, tenantId, data.id);
  return data.id;
}

// A tick in "send me offers" is recorded as asked for, then confirmed from
// the customer's own inbox before any marketing goes to them (double
// opt-in): the box can be ticked with anyone's address.
async function askMarketingConsent(db: SupabaseClient, tenantId: string, customerId: string) {
  const { error } = await db
    .from("customers")
    .update({ email_marketing_requested_at: new Date().toISOString() })
    .eq("tenant_id", tenantId)
    .eq("id", customerId);
  // 42703: the column's migration isn't applied yet; the email still goes.
  if (error && error.code !== "42703") console.error("[booking] couldn't record the marketing request", error);
  await notifyMarketingConsent(tenantId, customerId);
}

// One open lead per customer: a second enquiry updates it rather than
// starting another follow-up sequence.
async function upsertLead(
  db: SupabaseClient,
  tenantId: string,
  customerId: string,
  source: string,
  snapshot: object | null,
  created?: { value: boolean },
): Promise<string> {
  const open = await db
    .from("leads")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("customer_id", customerId)
    .in("status", ["new", "quoted"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (open.error) throw open.error;

  const status = snapshot ? "quoted" : "new";
  if (open.data) {
    const { error } = await db
      .from("leads")
      .update({ status, ...(snapshot && { quote_snapshot: snapshot }) })
      .eq("tenant_id", tenantId)
      .eq("id", open.data.id);
    if (error) throw error;
    return open.data.id;
  }

  const { data, error } = await db
    .from("leads")
    .insert({ tenant_id: tenantId, customer_id: customerId, status, source, quote_snapshot: snapshot })
    .select("id")
    .single();
  if (error) throw error;
  if (created) created.value = true;
  return data.id;
}

// save_lead: called as soon as a customer has given contact details, so
// anyone who leaves before booking can be followed up.
export async function saveLead(tenantId: string, input: unknown): Promise<EngineResult<{ leadId: string }>> {
  const parsed = leadRequestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const req = parsed.data;

  const config = await requireConfig(tenantId);
  const quoted = await quoteFor(tenantId, config, req, await travelMilesFor(config.settings, req.postcode));
  const db = createAdminClient();
  const customerId = await upsertCustomer(db, tenantId, req.contact, req);
  const created = { value: false };
  const leadId = await upsertLead(
    db,
    tenantId,
    customerId,
    req.source,
    quoted.ok
      ? { ...quoted.quote, condition: quoted.condition, postcode: req.postcode ?? null, answers: req.draft ?? {} }
      : null,
    created,
  );
  await attachPhotos(db, tenantId, req.photoIds, { customerId, leadId });
  if (created.value) await sendLeadWebhook(tenantId, leadId);
  return { ok: true, leadId };
}

// ---------------------------------------------------------------- hold_slot and confirm

async function expireStaleHolds(db: SupabaseClient, tenantId: string) {
  const { error } = await db
    .from("bookings")
    .update({ status: "expired" })
    .eq("tenant_id", tenantId)
    .eq("status", "held")
    .lt("hold_expires_at", new Date().toISOString());
  if (error) throw error;
}

// What the caller needs to start a Stripe Checkout for the deposit. Null when
// the booking has no online deposit (none due, or Stripe isn't connected).
export type DepositCheckout = {
  stripeAccountId: string;
  depositPence: number;
  description: string;
  customerEmail: string;
  leadId: string;
};

// hold_slot: re-checks the price and the slot server-side, records the
// customer, vehicle and lead, and holds the time while the deposit is paid.
export async function holdSlot(
  tenantId: string,
  input: unknown,
): Promise<
  EngineResult<{
    bookingId: string;
    holdExpiresAt: string;
    quote: Quote;
    depositCheckout: DepositCheckout | null;
  }>
> {
  const parsed = holdRequestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const req = parsed.data;

  const config = await requireConfig(tenantId);
  const { settings } = config;
  const quoted = await quoteFor(tenantId, config, req, req.locationType === "mobile" ? await travelMilesFor(settings, req.postcode) : null);
  if (!quoted.ok) return quoted;
  let { quote } = quoted;
  let promoCodeId: string | null = null;
  if (req.promoCode) {
    const found = await findPromo(tenantId, req.promoCode);
    if (!found.ok) return fail("promo_invalid", found.message);
    quote = applyPromo(quote, found.promo, settings.deposit);
    promoCodeId = found.promo.id;
  }
  if (req.expectedTotalPence !== undefined && req.expectedTotalPence !== quote.total_pence) {
    return fail(
      "price_changed",
      `The price has just been updated to ${formatPence(quote.total_pence)}. Check the new total and confirm again.`,
    );
  }

  const postcode = jobPostcode(settings, req);
  if (!postcode) return fail("postcode_required", "Enter the postcode where the car will be.");
  if (req.locationType === "mobile") {
    const area = await areaCheck(settings, postcode);
    if (!area.ok) return area;
    // A tap or socket the business can't work without (site-needs.ts).
    const unmet = unmetSiteNeed(siteNeedsOf(settings.site_requirements), req.access);
    if (unmet) {
      return fail(
        "site_requirement",
        `We need ${SITE_NEED_LABELS[unmet].thing} to do the job at your address, so it can't be booked there.${settings.offers_unit ? " You could bring the car to us instead." : ""}`,
      );
    }
  }
  if (!req.details.acceptedTerms) return fail("terms_required", "Please accept the booking terms to continue.");
  const unnamed = req.extraCars.findIndex((c) => !c.make || !c.model);
  if (unnamed >= 0) return fail("vehicle_required", `Choose the make and model of car ${unnamed + 2}.`);
  if (settings.photos_required && req.photoIds.length < settings.min_photos) {
    return fail(
      "photos_required",
      settings.min_photos === 1
        ? "Please add a photo of the car before booking."
        : `Please add at least ${settings.min_photos} photos of the car before booking.`,
    );
  }

  const db = createAdminClient();
  await expireStaleHolds(db, tenantId);

  const startsAt = new Date(req.startsAt);
  const date = localDate(startsAt, settings.timezone);
  const busyByResource = await loadBusyForDay(
    db,
    tenantId,
    settings,
    config.resources,
    date,
    postcode,
    req.locationType,
  );
  // Which vans or bays are free at this start; the first takes the job.
  const offer = openSlots({
    date,
    durationMins: quote.duration_mins,
    locationType: req.locationType,
    settings,
    resources: config.resources,
    busyByResource,
    now: new Date(),
  }).find((o) => o.start.getTime() === startsAt.getTime());
  if (!offer) return fail("slot_taken", "Sorry, that time has just gone. Pick another.");

  const customerId = await upsertCustomer(db, tenantId, req.contact, req);
  const { acceptedTerms: _accepted, ...details } = req.details;
  const snapshot = {
    ...quote,
    // How the condition level was settled (condition.ts), for the owner.
    condition: quoted.condition,
    postcode,
    // Everything the customer filled in, beside the price they were shown.
    answers: {
      vehicle: req.vehicle,
      // The other cars on the visit, in order (car 2 first).
      extraVehicles: req.extraCars.map((c) => ({ make: c.make, model: c.model, registration: c.registration })),
      access: req.access,
      notes: req.notes,
      details,
      termsAcceptedAt: new Date().toISOString(),
    },
  };
  const leadId = await upsertLead(db, tenantId, customerId, req.source, snapshot);

  const vehicle = await db
    .from("vehicles")
    .insert({
      tenant_id: tenantId,
      customer_id: customerId,
      size_class: quote.size_class,
      make: req.vehicle.make,
      model: req.vehicle.model,
      registration: req.vehicle.registration ?? null,
    })
    .select("id")
    .single();
  if (vehicle.error) throw vehicle.error;

  // With an online deposit the hold has to outlast the Checkout Session.
  const payments = await getTenantPayments(tenantId);
  const stripeAccountId =
    payments.accountId && collectsDepositOnline(quote.deposit_pence, payments.ready) ? payments.accountId : null;
  const holdMinutes = holdMinutesFor(settings.hold_minutes, stripeAccountId !== null);
  const holdExpiresAt = new Date(Date.now() + holdMinutes * 60_000).toISOString();
  const row = {
    tenant_id: tenantId,
    customer_id: customerId,
    vehicle_id: vehicle.data.id,
    service_id: quote.service_id,
    lead_id: leadId,
    starts_at: startsAt.toISOString(),
    ends_at: new Date(startsAt.getTime() + quote.duration_mins * 60_000).toISOString(),
    status: "held",
    hold_expires_at: holdExpiresAt,
    location_type: quote.location_type,
    address_line: req.locationType === "mobile" ? (req.addressLine ?? null) : settings.unit_address,
    postcode,
    access_notes: req.access,
    customer_notes: req.notes ?? null,
    quote_snapshot: snapshot,
    price_pence: quote.total_pence,
    deposit_pence: quote.deposit_pence,
    deposit_status: quote.deposit_pence > 0 ? "pending" : "none",
    source: req.source,
    // Only sent when used, so nothing here depends on it otherwise.
    ...(promoCodeId && { promo_code_id: promoCodeId }),
  };
  // 23P01: bookings_resource_no_overlap. Someone else took that van or bay in
  // the moment between our check and the insert; try the next free one.
  let data: { id: string } | null = null;
  for (const resourceId of offer.resourceIds) {
    const inserted = await db
      .from("bookings")
      .insert({ ...row, resource_id: resourceId })
      .select("id")
      .single();
    if (inserted.error?.code === "23P01") continue;
    // Its promo code hit its limit since the check above: someone else's
    // booking took the last use (bookings_promo_limit, 20261117120000).
    if (inserted.error?.message?.includes("promo_used_up")) return fail("promo_invalid", "That code has been used up.");
    if (inserted.error) throw inserted.error;
    data = inserted.data;
    break;
  }
  if (!data) return fail("slot_taken", "Sorry, that time has just gone. Pick another.");

  // The other cars, as the dashboard keeps them: what each costs and the time
  // it adds (its own less the setup saved), so editing the booking later
  // works them out the same way.
  if (quote.extra_cars?.length) {
    const cars = quote.extra_cars.map((car, i) => ({
      tenant_id: tenantId,
      booking_id: data.id,
      make: req.extraCars[i].make ?? null,
      model: req.extraCars[i].model ?? null,
      registration: req.extraCars[i].registration ?? null,
      size_class: car.size_class,
      price_pence: car.price_pence,
      extra_mins: car.added_mins,
    }));
    const inserted = await db.from("booking_vehicles").insert(cars);
    if (inserted.error) {
      // Without them the booking would be for one car: let the time go.
      await db.from("bookings").update({ status: "expired" }).eq("tenant_id", tenantId).eq("id", data.id);
      throw inserted.error;
    }
  }

  await attachPhotos(db, tenantId, req.photoIds, { customerId, leadId, bookingId: data.id });
  return {
    ok: true,
    bookingId: data.id,
    holdExpiresAt,
    quote,
    depositCheckout: stripeAccountId
      ? {
          stripeAccountId,
          depositPence: quote.deposit_pence,
          description: depositDescription(quote.service_name, startsAt, settings.timezone),
          customerEmail: req.contact.email,
          leadId,
        }
      : null,
  };
}

// What a hold becomes once it's secured: confirmed, or 'requested' when the
// business approves each booking itself (Settings → Hours & rules).
export async function securedStatus(db: SupabaseClient, tenantId: string): Promise<"confirmed" | "requested"> {
  const { data, error } = await db.from("booking_settings").select("approval_mode").eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  return data?.approval_mode === "manual" ? "requested" : "confirmed";
}

// Turns a hold into a booking straight after the hold, when there's no online
// deposit to wait for. Paid deposits are confirmed by the Stripe webhook
// (stripe/payments.ts), which also copes with holds that lapsed mid-payment.
// The lead only counts as booked once the booking is confirmed.
export async function confirmBooking(
  tenantId: string,
  bookingId: string,
): Promise<EngineResult<{ bookingId: string; status: "confirmed" | "requested" }>> {
  const db = createAdminClient();
  const status = await securedStatus(db, tenantId);
  const { data, error } = await db
    .from("bookings")
    .update({
      status,
      hold_expires_at: null,
    })
    .eq("tenant_id", tenantId)
    .eq("id", bookingId)
    .eq("status", "held")
    .gt("hold_expires_at", new Date().toISOString())
    .select("id, lead_id")
    .maybeSingle();
  if (error) throw error;
  if (!data) return fail("hold_expired", "Your held time ran out. Pick a time again.");

  if (data.lead_id && status === "confirmed") {
    const lead = await db.from("leads").update({ status: "booked" }).eq("tenant_id", tenantId).eq("id", data.lead_id);
    if (lead.error) throw lead.error;
  }
  await notifyBookingSecured(tenantId, data.id);
  await bookingChanged(tenantId, data.id);
  return { ok: true, bookingId: data.id, status };
}

// ---------------------------------------------------------------- booking status

export type BookingSummary = {
  status: "held" | "requested" | "confirmed" | "expired" | "other";
  serviceName: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  locationType: LocationType;
  // Where the job happens: the customer's address, or the business's unit.
  address: string;
  pricePence: number;
  depositPence: number;
  depositStatus: string;
  // The final price waits on the business seeing the car.
  needsInspection: boolean;
  customerEmail: string | null;
  // Whether this business can email its customers, and sends reminders.
  emailsCustomer: boolean;
  remindsCustomer: boolean;
};

// What the page after Stripe's checkout shows. The booking id is an
// unguessable uuid and is only matched within the tenant for this hostname.
export async function getBookingSummary(tenantId: string, bookingId: string): Promise<BookingSummary | null> {
  if (!z.uuid().safeParse(bookingId).success) return null;
  const db = createAdminClient();
  const [booking, settings, tenant, sender] = await Promise.all([
    db
      .from("bookings")
      .select(
        "status, starts_at, ends_at, location_type, address_line, postcode, price_pence, deposit_pence, deposit_status, hold_expires_at, quote_snapshot, service:services(name), customer:customers(email), extras:booking_vehicles(id)",
      )
      .eq("tenant_id", tenantId)
      .eq("id", bookingId)
      .maybeSingle(),
    db.from("booking_settings").select("timezone, unit_address, unit_postcode").eq("tenant_id", tenantId).maybeSingle(),
    db.from("tenants").select("notification_settings").eq("id", tenantId).single(),
    verifiedSender(tenantId, db),
  ]);
  if (booking.error) throw booking.error;
  if (settings.error) throw settings.error;
  if (tenant.error) throw tenant.error;
  if (!booking.data) return null;

  const b = booking.data;
  const notifications = notificationsOf(tenant.data.notification_settings);
  const customerEmail = (b.customer as unknown as { email: string | null } | null)?.email ?? null;
  const emailsCustomer = Boolean(sender) && notifications.channels.email && customerEmail !== null;
  const lapsed = b.status === "held" && new Date(b.hold_expires_at).getTime() <= Date.now();
  const status =
    lapsed || b.status === "expired"
      ? "expired"
      : b.status === "held" || b.status === "requested" || b.status === "confirmed"
        ? b.status
        : "other";
  return {
    status,
    serviceName: (() => {
      const name = (b.service as unknown as { name: string } | null)?.name;
      return name ? withExtraCars(name, (b.extras as unknown as { id: string }[] | null)?.length ?? 0) : null;
    })(),
    startsAt: b.starts_at,
    endsAt: b.ends_at,
    timezone: settings.data?.timezone ?? "Europe/London",
    locationType: b.location_type,
    address:
      b.location_type === "unit"
        ? [settings.data?.unit_address, settings.data?.unit_postcode].filter(Boolean).join(", ")
        : [b.address_line, b.postcode].filter(Boolean).join(", "),
    pricePence: b.price_pence,
    depositPence: b.deposit_pence,
    depositStatus: b.deposit_status,
    needsInspection: (b.quote_snapshot as { needs_inspection?: boolean } | null)?.needs_inspection === true,
    customerEmail,
    emailsCustomer,
    remindsCustomer: emailsCustomer && notifications.messages.reminder.enabled,
  };
}
