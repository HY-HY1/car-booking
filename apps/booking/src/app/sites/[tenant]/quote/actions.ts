"use server";

import { assessCondition } from "@leadgen/core/booking/assess";
import {
  checkArea,
  confirmBooking,
  findOpenDates,
  findSlots,
  holdSlot,
  saveLead,
  type HoldRequest,
  type LeadRequest,
  type OpenDatesRequest,
  type SlotRequest,
} from "@leadgen/core/booking/engine";
import { confirmedPath } from "@leadgen/core/booking/manage-link";
import { findPromo } from "@leadgen/core/booking/promo";
import { removePendingPhoto, storePhoto } from "@leadgen/core/photos";
import { createDepositCheckout } from "@leadgen/core/stripe/checkout";
import { releaseHold } from "@leadgen/core/stripe/payments";
import { isHuman, NOT_HUMAN } from "@leadgen/core/turnstile";
import { TOO_MANY, visitorIp, withinLimit, type LimitName } from "@/lib/limits";
import { getRequestTenant } from "@/lib/tenant";
import { pageUrl } from "@/lib/urls";

// Server actions for the booking form. The tenant always comes from the
// URL, through the proxy; the browser only sends answers, which the engine
// validates. Anyone can call these, so each one is rate limited (lib/limits.ts),
// and the two that email people also need a pass from the bot check
// (Turnstile, when it's set up).

async function requestTenant() {
  const tenant = await getRequestTenant();
  if (!tenant) throw new Error("No tenant for this request");
  return tenant;
}

async function tenantId() {
  return (await requestTenant()).id;
}

const tooMany = { ok: false as const, code: "rate_limited", message: TOO_MANY };
const notHuman = { ok: false as const, code: "not_human", message: NOT_HUMAN };
// The business's subscription has lapsed (tenant.paused): the pages show
// "closed for now", and a form left open from before gets this.
const closed = {
  ok: false as const,
  code: "booking_closed",
  message: "Online booking is closed for now. Please get in touch with the business directly.",
};

// The tenant's id, or the answer to send back instead: online booking is
// closed, or this visitor or business is over the limit.
async function admit(name: LimitName): Promise<{ id: string } | { refused: typeof closed | typeof tooMany }> {
  const tenant = await requestTenant();
  if (tenant.paused) return { refused: closed };
  if (!(await withinLimit(name, tenant.id))) return { refused: tooMany };
  return { id: tenant.id };
}

export async function checkAreaAction(postcode: string) {
  const a = await admit("lookup");
  return "refused" in a ? a.refused : checkArea(a.id, postcode);
}

export async function checkPromoAction(code: string) {
  const a = await admit("promo");
  return "refused" in a ? a.refused : findPromo(a.id, code);
}

export async function saveLeadAction(input: LeadRequest, human?: string | null) {
  if (!(await isHuman(human, await visitorIp()))) return notHuman;
  const a = await admit("lead");
  return "refused" in a ? a.refused : saveLead(a.id, input);
}

export async function findOpenDatesAction(input: OpenDatesRequest) {
  const a = await admit("lookup");
  return "refused" in a ? a.refused : findOpenDates(a.id, input);
}

export async function findSlotsAction(input: SlotRequest) {
  const a = await admit("lookup");
  return "refused" in a ? a.refused : findSlots(a.id, input);
}

export async function bookAction(input: HoldRequest, human?: string | null) {
  if (!(await isHuman(human, await visitorIp()))) return notHuman;
  const tenant = await requestTenant();
  const id = tenant.id;
  if (tenant.paused) return closed;
  if (!(await withinLimit("book", id))) return tooMany;
  const hold = await holdSlot(id, input);
  if (!hold.ok) return hold;
  // With the key that shows this browser the manage link (manage-rules.ts).
  const confirmed = await confirmedPath(id, hold.bookingId);

  // Deposit due and Stripe connected: the slot stays held while the customer
  // pays on Stripe's page, and the webhook confirms the booking once it lands.
  if (hold.depositCheckout) {
    const d = hold.depositCheckout;
    try {
      const checkoutUrl = await createDepositCheckout({
        tenantId: id,
        bookingId: hold.bookingId,
        leadId: d.leadId,
        stripeAccountId: d.stripeAccountId,
        depositPence: d.depositPence,
        description: d.description,
        customerEmail: d.customerEmail,
        confirmedUrl: pageUrl(tenant, confirmed, { absolute: true }),
      });
      return { ok: true as const, bookingId: hold.bookingId, confirmedPath: confirmed, checkoutUrl };
    } catch (error) {
      console.error("Couldn't start the deposit checkout", error);
      await releaseHold(id, hold.bookingId);
      return {
        ok: false as const,
        code: "payment_unavailable",
        message: "We couldn't start the payment. Please try again in a moment.",
      };
    }
  }

  // No online deposit (none due, or Stripe isn't connected): confirmed as
  // soon as it's held (or sent to the owner to approve), and the owner
  // collects any deposit themselves.
  const done = await confirmBooking(id, hold.bookingId);
  if (!done.ok) return done;
  return { ok: true as const, bookingId: hold.bookingId, confirmedPath: confirmed, checkoutUrl: null, status: done.status };
}

export async function uploadPhotoAction(formData: FormData) {
  const a = await admit("photo");
  if ("refused" in a) return { ok: false as const, message: a.refused.message };
  return storePhoto(a.id, formData.get("photo"), {
    width: Number(formData.get("width")),
    height: Number(formData.get("height")),
  });
}

// Rates the car's condition from its photos. The booking form sends back the
// check's id; quotes read the level from the stored check. Each check is a
// paid call to Claude, hence the daily cap per business as well as per visitor.
export async function assessPhotosAction(photoIds: string[]) {
  const a = await admit("assess");
  return "refused" in a ? a.refused : assessCondition(a.id, photoIds);
}

export async function removePhotoAction(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  await removePendingPhoto(await tenantId(), id);
}
