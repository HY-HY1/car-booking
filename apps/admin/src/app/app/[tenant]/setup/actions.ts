"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { createAdminClient } from "@leadgen/core/supabase/admin";
import { isWizardStep, seenOf } from "@leadgen/core/onboarding/wizard";
import type { SaveState } from "@/app/app/[tenant]/pricing/actions";
import { logActivity } from "@/lib/activity";
import { requireTenant } from "@/lib/auth";
import { slugify } from "@/lib/pricing-fields";
import { nextOrder } from "@/lib/reorder";
import { stripeOnboardingUrl } from "@/lib/stripe";
import { createClient } from "@/lib/supabase/server";
import { tipsCookieName } from "@/lib/setup-tips";

// "Dismiss" on the Overview's next-steps card. Remembered per browser in a
// cookie, so there's nothing to store for what is only a nudge.
export async function dismissTipsAction(slug: string) {
  await requireTenant(slug);
  (await cookies()).set(tipsCookieName(slug), "1", {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
  refresh();
}

// A wizard step's Continue or Skip: remembers it's been through, so the
// wizard picks up after it. Written with the secret key, as managers run
// setup but can't update the business row themselves. If it can't be
// written the owner still moves on; they'd only see the step again later.
export async function completeStepAction(slug: string, step: string): Promise<{ message?: string } | void> {
  const { tenant, can } = await requireTenant(slug);
  if (!can("setup")) return { message: "Your access level doesn't include setting up the business." };
  if (!isWizardStep(step)) return { message: "That isn't a setup step." };

  const admin = createAdminClient();
  const current = await admin.from("tenants").select("setup_progress").eq("id", tenant.id).single();
  if (current.error) {
    console.error("Couldn't read the setup progress", current.error);
    return;
  }
  const seen = seenOf(current.data.setup_progress);
  if (seen.includes(step)) return;
  const { error } = await admin
    .from("tenants")
    .update({ setup_progress: { seen: [...seen, step] } })
    .eq("id", tenant.id);
  if (error) console.error("Couldn't save the setup progress", error);
  if (step === "live") await logActivity(tenant.id, "settings.business", "Finished the setup wizard");
}

// Connect Stripe from the wizard: back to its payments step afterwards.
export async function connectStripeFromSetupAction(slug: string) {
  redirect(await stripeOnboardingUrl(slug, "setup"));
}

// ------------------------------------------------------------------ services

const MAX_SERVICES = 12;

const pounds = (value: string) => {
  const v = value.trim().replace(/[£,\s]/g, "");
  return /^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : null;
};

// The wizard's quick list of services: name, a line about it, price and time
// for each. Rows match up by position in the form. Existing services keep
// everything else they have (size prices, photos, their page); new ones start
// plain and are offered wherever the business works. Taking one off hides it
// rather than deleting it, so nothing set up on its page is lost.
export async function saveSetupServicesAction(slug: string, formData: FormData): Promise<SaveState> {
  const { tenant, can } = await requireTenant(slug);
  if (!can("pricing.edit")) return { message: "Your access level doesn't include changing prices." };

  const list = (name: string) => formData.getAll(name).map((v) => (typeof v === "string" ? v : ""));
  const ids = list("service_id");
  const names = list("service_name");
  const descriptions = list("service_description");
  const prices = list("service_price");
  const durations = list("service_duration");
  const removed = new Set(list("service_removed"));
  if (ids.length > MAX_SERVICES) return { message: `Add up to ${MAX_SERVICES} services here. You can add more under Pricing.` };

  const errors: Record<string, string> = {};
  const rows = ids.map((id, i) => {
    const name = names[i]?.trim() ?? "";
    const description = descriptions[i]?.trim() ?? "";
    const price = pounds(prices[i] ?? "");
    const duration = Number(durations[i]);
    if (!name) errors[`service_name_${i}`] = "Enter a name.";
    else if (name.length > 100) errors[`service_name_${i}`] = "Keep the name under 100 characters.";
    if (description.length > 300) errors[`service_description_${i}`] = "Keep this under 300 characters.";
    if (price === null) errors[`service_price_${i}`] = "Enter a price in pounds, like 45 or 45.50.";
    if (!Number.isInteger(duration) || duration < 15 || duration > 1440) errors[`service_duration_${i}`] = "Pick how long it takes.";
    return { id: id === "new" ? null : id, name, description: description || null, price: price ?? 0, duration };
  });
  if (Object.keys(errors).length) return { errors };
  if (rows.length === 0) return { message: "Add at least one service, so customers have something to book." };

  const supabase = await createClient();
  const [existing, settings] = await Promise.all([
    supabase.from("services").select("id, slug").eq("tenant_id", tenant.id),
    supabase.from("booking_settings").select("offers_mobile, offers_unit").eq("tenant_id", tenant.id).maybeSingle(),
  ]);
  if (existing.error || settings.error) {
    console.error("Loading services failed", existing.error ?? settings.error);
    return { message: "Couldn't save your services. Try again." };
  }
  const ours = new Set(existing.data.map((s) => s.id));
  const slugs = new Set(existing.data.map((s) => s.slug).filter(Boolean));
  const uniqueSlug = (name: string) => {
    const base = slugify(name) || "service";
    let candidate = base;
    for (let n = 2; slugs.has(candidate); n++) candidate = `${base}-${n}`;
    slugs.add(candidate);
    return candidate;
  };
  const locations = [settings.data?.offers_mobile && "mobile", settings.data?.offers_unit && "unit"].filter(Boolean) as string[];

  let order = await nextOrder("services", tenant.id);
  for (const row of rows) {
    const fields = { name: row.name, description: row.description, base_price_pence: row.price, duration_mins: row.duration };
    if (row.id) {
      // Only this business's own services; anything else in the form is ignored.
      if (!ours.has(row.id)) continue;
      const { error } = await supabase
        .from("services")
        .update({ ...fields, active: true })
        .eq("tenant_id", tenant.id)
        .eq("id", row.id);
      if (error) {
        console.error("Saving a service failed", error);
        return { message: `Couldn't save ${row.name}. Try again.` };
      }
    } else {
      const { error } = await supabase.from("services").insert({
        ...fields,
        tenant_id: tenant.id,
        slug: uniqueSlug(row.name),
        location_types: locations.length ? locations : ["mobile", "unit"],
        active: true,
        sort_order: order++,
      });
      if (error) {
        console.error("Adding a service failed", error);
        return { message: `Couldn't add ${row.name}. Try again.` };
      }
    }
  }

  const hide = [...removed].filter((id) => ours.has(id));
  if (hide.length) {
    const { error } = await supabase.from("services").update({ active: false }).eq("tenant_id", tenant.id).in("id", hide);
    if (error) {
      console.error("Hiding services failed", error);
      return { message: "Couldn't take those services off your booking page. Try again." };
    }
  }

  await logActivity(tenant.id, "pricing.service_edited", "Set up services in the setup wizard");
  refresh();
  return { saved: true };
}
