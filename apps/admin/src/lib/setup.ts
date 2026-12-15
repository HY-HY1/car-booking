import "server-only";
import { cache } from "react";
import { weeklyHoursSchema, type WeeklyHours } from "@leadgen/core/booking/config";
import { setupProgress, setupSteps, type SetupInput } from "@leadgen/core/onboarding/steps";
import { resumeStep, seenOf, wizardSteps, type WizardInput } from "@leadgen/core/onboarding/wizard";
import { brandingSchema, isCustomHostname } from "@leadgen/core/tenants";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

// Loads what the setup checklist needs for one business. Goes through the
// signed-in user's session, so RLS limits it to their own business.

function hoursOrEmpty(value: unknown): WeeklyHours {
  const parsed = weeklyHoursSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

// Cached per request: the Overview nudge and the setup page both call it.
export const loadSetup = cache(async (tenantId: string) => loadSetupWith(await createClient(), tenantId));

// The same, read with whichever client the caller has: the platform admin
// passes the secret-key client, having checked requirePlatformAdmin().
export async function loadSetupWith(supabase: SupabaseClient, tenantId: string) {
  const [settings, services, tenant, domains, bookings, leads, sender] = await Promise.all([
    supabase
      .from("booking_settings")
      .select("offers_mobile, offers_unit, weekly_hours, unit_weekly_hours, base_postcode, deposit")
      .eq("tenant_id", tenantId)
      .maybeSingle(),
    supabase.from("services").select("name, duration_mins, base_price_pence, active").eq("tenant_id", tenantId),
    supabase.from("tenants").select("stripe_account_id, stripe_ready").eq("id", tenantId).single(),
    supabase.from("domains").select("hostname, verified, is_primary").eq("tenant_id", tenantId),
    supabase
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .in("status", ["confirmed", "completed"]),
    supabase.from("leads").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId),
    supabase.from("email_senders").select("status").eq("tenant_id", tenantId).maybeSingle(),
  ]);
  for (const r of [settings, services, tenant, domains, bookings, leads, sender]) if (r.error) throw r.error;

  // No settings row means booking was never set up for this business; the
  // page says so rather than guessing at defaults.
  if (!settings.data) return null;

  const depositType = (settings.data.deposit as { type?: string } | null)?.type;
  const input: SetupInput = {
    services: services.data ?? [],
    offersMobile: settings.data.offers_mobile,
    offersUnit: settings.data.offers_unit,
    weeklyHours: hoursOrEmpty(settings.data.weekly_hours),
    unitWeeklyHours: settings.data.unit_weekly_hours ? hoursOrEmpty(settings.data.unit_weekly_hours) : null,
    basePostcode: settings.data.base_postcode,
    depositType: depositType === "percent" || depositType === "fixed" || depositType === "full" ? depositType : "none",
    stripe: tenant.data!.stripe_ready ? "connected" : tenant.data!.stripe_account_id ? "pending" : "none",
    sender: sender.data?.status === "verified" ? "verified" : sender.data ? "pending" : "none",
    enquiries: (bookings.count ?? 0) + (leads.count ?? 0),
  };

  const steps = setupSteps(input);
  return {
    steps,
    progress: setupProgress(steps),
    // Its verified custom domain, if any: where tenantUrl() points its booking pages.
    customDomain: domains.data?.find((d) => d.verified && d.is_primary && isCustomHostname(d.hostname))?.hostname ?? null,
    offersMobile: input.offersMobile,
    input,
  };
}

// What the setup wizard needs on top of the checklist: what's on the booking
// page so far, and which steps the owner has been through.
export const loadWizard = cache(async (tenantId: string) => {
  const supabase = await createClient();
  const [setup, area, tenant, progress] = await Promise.all([
    loadSetup(tenantId),
    supabase.from("booking_settings").select("service_area").eq("tenant_id", tenantId).maybeSingle(),
    supabase.from("tenants").select("branding").eq("id", tenantId).single(),
    // Read on its own so the wizard still works, as if nothing were seen,
    // before the migration that adds it has run.
    supabase.from("tenants").select("setup_progress").eq("id", tenantId).maybeSingle(),
  ]);
  if (area.error) throw area.error;
  if (tenant.error) throw tenant.error;
  if (progress.error) console.error("Couldn't read the setup progress", progress.error);
  if (!setup) return null;

  const branding = brandingSchema.parse(tenant.data.branding ?? {});
  const serviceArea = (area.data?.service_area ?? {}) as Record<string, unknown>;
  const input: WizardInput = {
    ...setup.input,
    areaKind:
      "territories" in serviceArea
        ? "territories"
        : "radius_miles" in serviceArea
          ? "radius"
          : "districts" in serviceArea
            ? "districts"
            : "anywhere",
    hasLogo: Boolean(branding.logo_url),
    hasAbout: Boolean(branding.about.name || branding.about.text || branding.about.facts.length),
    photos: branding.gallery.length,
    faqs: branding.faqs.length,
    seen: seenOf(progress.data?.setup_progress),
  };
  const steps = wizardSteps(input);
  // A business already taking bookings when the wizard arrived isn't sent
  // back to its welcome screen: Setup opens on the overview instead.
  const established = setup.progress.ready && input.enquiries > 0;
  return { setup, steps, input, resume: established ? null : resumeStep(steps) };
});
