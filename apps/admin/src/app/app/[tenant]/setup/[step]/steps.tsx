import Link from "next/link";
import { ArrowRight, CalendarCheck, Clock, CreditCard, Mail, MapPin, Palette, Sparkles } from "lucide-react";
import { bookingSettingsSchema, type BookingSettings, type Territory } from "@leadgen/core/booking/config";
import { coordsFor, lookupPostcodes } from "@leadgen/core/booking/geo";
import { senderRecords, type SenderStatus } from "@leadgen/core/email/senders";
import type { WizardStep } from "@leadgen/core/onboarding/wizard";
import { policyOf, storedPolicyOf } from "@leadgen/core/settings/policy";
import { syncAccountStatus } from "@leadgen/core/stripe/accounts";
import { brandingSchema } from "@leadgen/core/tenants";
import { HoursForm, LocationsForm, BookingRulesForm } from "@/components/dashboard/booking-settings-forms";
import { CoverageMap } from "@/components/dashboard/coverage-map";
import { AboutForm, GalleryForm } from "@/components/dashboard/settings/about-forms";
import { PolicyForm } from "@/components/dashboard/settings/booking-forms";
import { FaqForm } from "@/components/dashboard/settings/faq-form";
import { BrandingForm } from "@/components/dashboard/settings/general-forms";
import { DepositForm } from "@/components/dashboard/settings/payment-forms";
import { SenderCard } from "@/components/dashboard/settings/sender-card";
import { SetupServicesForm } from "@/components/dashboard/setup/services-form";
import { STEP_LABEL } from "@/components/dashboard/setup/wizard-shell";
import { SaveFirstButton } from "@/components/dashboard/setup/wizard-forms";
import { CopyText } from "@/components/platform/copy-text";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { serviceImageUrl } from "@/lib/pricing-fields";
import { createClient } from "@/lib/supabase/server";
import { appUrl, tenantUrl } from "@/lib/urls";
import { cn } from "@/lib/utils";
import { saveCoverage } from "../../coverage/actions";
import { saveAboutAction, saveBrandingAction, saveFaqsAction, saveGalleryAction } from "../../settings/actions";
import { saveBookingRules, saveHours, saveLocations, savePolicy } from "../../settings/booking/actions";
import { saveSenderAction } from "../../settings/notifications/actions";
import { saveDepositAction } from "../../settings/payments/actions";
import { connectStripeFromSetupAction, saveSetupServicesAction } from "../actions";

// What each step of the setup wizard shows: the dashboard's own forms, read
// and saved exactly as Settings does, inside the wizard's frame.

export type StepProps = { slug: string; tenantId: string; readOnly: boolean };

// A card around one form, with an optional heading when a step has two.
export function Panel({
  title,
  description,
  badge,
  children,
}: {
  title?: string;
  description?: React.ReactNode;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="grid gap-3">
      {title && (
        <div className="grid gap-1">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold tracking-tight">
            {title}
            {badge}
          </h2>
          {description && <div className="max-w-prose text-sm text-muted-foreground">{description}</div>}
        </div>
      )}
      <div className="@container min-w-0 rounded-xl bg-card p-4 text-sm ring-1 ring-foreground/10 sm:p-6">{children}</div>
    </section>
  );
}

async function settingsFor(tenantId: string): Promise<BookingSettings> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("booking_settings").select("*").eq("tenant_id", tenantId).single();
  if (error) throw error;
  return bookingSettingsSchema.parse(data);
}

async function brandingFor(tenantId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("tenants").select("name, branding").eq("id", tenantId).single();
  if (error) throw error;
  return { name: data.name as string, branding: brandingSchema.parse(data.branding ?? {}) };
}

// ------------------------------------------------------------------ welcome

const ROADMAP = [
  { icon: MapPin, title: "Your business", text: "Where you work, how far you go and your opening hours." },
  { icon: CreditCard, title: "Prices and payments", text: "Your services and prices, deposits and booking rules." },
  { icon: Palette, title: "Your booking page", text: "Your logo, colours, photos of your work and a few words about you." },
  { icon: Mail, title: "Go live", text: "Your own email address for confirmations, then share your link." },
];

export function WelcomeStep() {
  return (
    <div className="grid gap-6">
      <ol className="grid gap-3 @lg:grid-cols-2">
        {ROADMAP.map(({ icon: Icon, title, text }, i) => (
          <li key={title} className="flex gap-4 rounded-xl bg-card p-5 ring-1 ring-foreground/10">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Icon className="size-5" aria-hidden />
            </span>
            <div className="grid gap-1">
              <p className="font-medium">
                <span className="sr-only">Part {i + 1}: </span>
                {title}
              </p>
              <p className="text-sm text-muted-foreground">{text}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <Clock className="size-4" aria-hidden /> About 10 minutes
        </span>
        <span className="inline-flex items-center gap-2">
          <CalendarCheck className="size-4" aria-hidden /> Saved as you go: leave any time and pick up where you left off
        </span>
        <span className="inline-flex items-center gap-2">
          <Sparkles className="size-4" aria-hidden /> Skip anything optional and come back to it later
        </span>
      </div>
    </div>
  );
}

// -------------------------------------------------------------- your business

export async function WhereStep({ slug, tenantId, readOnly }: StepProps) {
  const settings = await settingsFor(tenantId);
  return (
    <Panel>
      <LocationsForm settings={settings} action={saveLocations.bind(null, slug)} readOnly={readOnly} />
    </Panel>
  );
}

export async function AreaStep({ slug, tenantId, readOnly }: StepProps) {
  const settings = await settingsFor(tenantId);
  const postcode = settings.base_postcode ?? settings.unit_postcode;
  const coords = coordsFor(await lookupPostcodes(postcode ? [postcode] : []), postcode);
  if (!postcode || !coords) {
    return (
      <Panel>
        <p>
          {postcode
            ? `We couldn't find ${postcode} on the map. Go back a step and check the postcode your vans start from.`
            : "Go back a step and add the postcode your vans start from, so we can show your area."}
        </p>
      </Panel>
    );
  }
  const area = settings.service_area;
  const territories: Territory[] =
    "territories" in area
      ? area.territories
      : [
          {
            id: "default",
            name: "Your area",
            lat: coords.lat,
            lng: coords.lng,
            radius_miles: "radius_miles" in area ? area.radius_miles : 15,
          },
        ];
  return <CoverageMap initial={territories} postcode={postcode} readOnly={readOnly} action={saveCoverage.bind(null, slug)} />;
}

export async function HoursStep({ slug, tenantId, readOnly }: StepProps) {
  const settings = await settingsFor(tenantId);
  return (
    <Panel>
      <HoursForm settings={settings} action={saveHours.bind(null, slug)} readOnly={readOnly} />
    </Panel>
  );
}

// ------------------------------------------------------- prices and payments

export async function ServicesStep({ slug, tenantId, readOnly }: StepProps) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("services")
    .select("id, name, description, base_price_pence, duration_mins")
    .eq("tenant_id", tenantId)
    .eq("active", true)
    .order("sort_order")
    .order("name");
  if (error) throw error;
  return (
    <div className="grid gap-4">
      <SetupServicesForm services={data} action={saveSetupServicesAction.bind(null, slug)} readOnly={readOnly} />
      <p className="text-sm text-muted-foreground">
        Prices are &ldquo;from&rdquo; prices. Extra for bigger cars, add-ons like pet hair removal, and a page with photos for
        each service are under{" "}
        <Link href={appUrl(`/${slug}/pricing`)} className="underline underline-offset-4 hover:text-foreground">
          Pricing
        </Link>{" "}
        whenever you want them.
      </p>
    </div>
  );
}

export async function PaymentsStep({
  slug,
  tenantId,
  readOnly,
  isOwner,
  returnedFromStripe,
}: StepProps & { isOwner: boolean; returnedFromStripe: boolean }) {
  const supabase = await createClient();
  const [settings, tenant] = await Promise.all([
    settingsFor(tenantId),
    supabase.from("tenants").select("stripe_account_id, stripe_ready").eq("id", tenantId).single(),
  ]);
  if (tenant.error) throw tenant.error;

  // Back from Stripe, or still waiting on it: ask Stripe rather than wait for
  // the webhook, falling back to what's stored if Stripe can't be reached.
  let ready = tenant.data.stripe_ready as boolean;
  const accountId = tenant.data.stripe_account_id as string | null;
  if (accountId && (returnedFromStripe || !ready)) {
    try {
      ready = (await syncAccountStatus(accountId)).ready;
    } catch (error) {
      console.error("Couldn't check the Stripe account", error);
    }
  }

  return (
    <div className="grid gap-8">
      <Panel>
        <DepositForm deposit={settings.deposit} stripeReady={ready} action={saveDepositAction.bind(null, slug)} readOnly={readOnly} />
      </Panel>
      <Panel
        title="Take card payments with Stripe"
        badge={
          <Badge tone={ready ? "success" : accountId ? "warning" : "neutral"}>
            {ready ? "Connected" : accountId ? "Not finished" : "Not connected"}
          </Badge>
        }
        description="Stripe takes the card payment and pays it into your bank. It's free to set up; Stripe charges a small fee on each payment. You'll need your bank details and photo ID."
      >
        {ready ? (
          <p>Connected. Deposits go straight into your Stripe account.</p>
        ) : isOwner ? (
          <form action={connectStripeFromSetupAction.bind(null, slug)} className="grid gap-3">
            <p className="text-muted-foreground">
              {accountId
                ? "Stripe still needs a few details from you. Carry on where you left off; you'll come back here after."
                : "You'll go to Stripe to set it up, then come back here. Until it's done, customers book without paying online."}
            </p>
            <SaveFirstButton size="lg" className="justify-self-start">
              {accountId ? "Continue Stripe setup" : "Connect Stripe"}
            </SaveFirstButton>
          </form>
        ) : (
          <p className="text-muted-foreground">Only the business owner can connect Stripe. You can carry on without it.</p>
        )}
      </Panel>
    </div>
  );
}

export async function RulesStep({ slug, tenantId, readOnly }: StepProps) {
  const settings = await settingsFor(tenantId);
  return (
    <div className="grid gap-8">
      <Panel title="When customers can book" description="How much notice you need, how far ahead they can book, and the gaps kept between jobs.">
        <BookingRulesForm settings={settings} action={saveBookingRules.bind(null, slug)} readOnly={readOnly} />
      </Panel>
      <Panel title="Cancellations and changes" description="How late customers can cancel or move a booking themselves.">
        <PolicyForm
          policy={policyOf(settings.cancellation_policy)}
          stored={storedPolicyOf(settings.cancellation_policy)}
          action={savePolicy.bind(null, slug)}
          readOnly={readOnly}
        />
      </Panel>
    </div>
  );
}

// --------------------------------------------------------- your booking page

export async function LookStep({ slug, tenantId, readOnly }: StepProps) {
  const supabase = await createClient();
  const [{ name, branding }, services] = await Promise.all([
    brandingFor(tenantId),
    supabase
      .from("services")
      .select("id, name, base_price_pence, tagline, image_path")
      .eq("tenant_id", tenantId)
      .eq("active", true)
      .order("sort_order")
      .order("name")
      .limit(3),
  ]);
  if (services.error) throw services.error;
  return (
    <Panel>
      <BrandingForm
        simple
        branding={branding}
        businessName={name}
        contact={{ email: branding.page_email ?? null, phone: branding.page_phone ?? null }}
        services={services.data.map((s) => ({
          id: s.id,
          name: s.name,
          basePricePence: s.base_price_pence,
          tagline: s.tagline,
          imageUrl: serviceImageUrl(s.image_path),
        }))}
        facts={branding.about.facts}
        showPhone={branding.home.show_phone}
        action={saveBrandingAction.bind(null, slug)}
        readOnly={readOnly}
      />
    </Panel>
  );
}

export async function AboutStep({ slug, tenantId, readOnly }: StepProps) {
  const { name, branding } = await brandingFor(tenantId);
  return (
    <div className="grid gap-8">
      <Panel title="About you" description="Why customers choose you, and who they'll be dealing with.">
        <AboutForm about={branding.about} businessName={name} action={saveAboutAction.bind(null, slug)} readOnly={readOnly} />
      </Panel>
      <Panel
        title="Photos of your work"
        description="Your best before-and-afters and finished cars. The first three show on your home page."
      >
        <GalleryForm
          key={branding.gallery.map((p) => p.url).join("|")}
          photos={branding.gallery}
          action={saveGalleryAction.bind(null, slug)}
          readOnly={readOnly}
        />
      </Panel>
    </div>
  );
}

export async function FaqsStep({ slug, tenantId, readOnly }: StepProps) {
  const { branding } = await brandingFor(tenantId);
  return (
    <div className="grid gap-4">
      {branding.faqs.length === 0 && (
        <div className="rounded-xl border border-dashed p-4 text-sm">
          <p className="font-medium">Not sure what to put? Customers often ask:</p>
          <ul className="mt-2 grid list-disc gap-1 pl-5 text-muted-foreground @lg:grid-cols-2">
            <li>Do you need water or electricity from me?</li>
            <li>Do I need to be home while you work?</li>
            <li>What happens if it rains?</li>
            <li>How do I pay on the day?</li>
          </ul>
        </div>
      )}
      <Panel>
        <FaqForm key={JSON.stringify(branding.faqs)} faqs={branding.faqs} action={saveFaqsAction.bind(null, slug)} readOnly={readOnly} />
      </Panel>
    </div>
  );
}

// -------------------------------------------------------------------- go live

export async function EmailStep({ slug, tenantId, readOnly }: StepProps) {
  const supabase = await createClient();
  const { data: s, error } = await supabase
    .from("email_senders")
    .select("address, domain, status, check_error, records")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw error;
  const verified = s?.status === "verified";
  return (
    <Panel
      title="Your email address"
      badge={<Badge tone={verified ? "success" : s ? "warning" : "neutral"}>{verified ? "Verified" : s ? "Waiting for DNS" : "Not set up"}</Badge>}
      description={
        verified
          ? "All set. Customers' emails come from this address."
          : "Customers aren't sent any emails until it's verified. Checking DNS can take a while, so carry on and it'll tick itself off."
      }
    >
      <SenderCard
        key={s?.address ?? "none"}
        slug={slug}
        sender={
          s
            ? {
                address: s.address,
                domain: s.domain,
                status: s.status as SenderStatus,
                checkError: s.check_error,
                records: senderRecords(s.domain, s.records),
              }
            : null
        }
        action={saveSenderAction.bind(null, slug)}
        readOnly={readOnly}
      />
    </Panel>
  );
}

export function LiveStep({
  slug,
  steps,
  customDomain,
  businessName,
}: {
  slug: string;
  steps: WizardStep[];
  customDomain: string | null;
  businessName: string;
}) {
  const bookingLink = tenantUrl(slug, "/", { absolute: true, customDomain });
  const unfinished = steps.filter((s) => s.required && !s.done);
  const ready = unfinished.length === 0;

  return (
    <div className="grid gap-8">
      {ready ? (
        <div className="rounded-xl bg-primary/10 p-5 ring-1 ring-primary/20">
          <p className="font-medium">You&apos;re ready to take bookings.</p>
          <p className="text-sm text-muted-foreground">Customers can book you now at the link below.</p>
        </div>
      ) : (
        <Panel
          title={`${unfinished.length} thing${unfinished.length === 1 ? "" : "s"} still to finish`}
          description="Your booking page works already, but these are needed before you take real bookings."
        >
          <ul className="grid gap-2">
            {unfinished.map((s) => (
              <li key={s.key}>
                <Link
                  href={appUrl(`/${slug}/setup/${s.key}`)}
                  className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 hover:bg-muted/50"
                >
                  <span className="flex items-center gap-2 font-medium">
                    <span aria-hidden className="size-2 rounded-full bg-amber-500" />
                    {STEP_LABEL[s.key]}
                  </span>
                  <ArrowRight className="size-4 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel title="Your booking link" description="Put it in your Instagram bio, Google Business Profile, Facebook page and WhatsApp replies.">
        <div className="grid gap-3">
          <CopyText value={bookingLink} label="booking page link" />
          <div className="flex flex-wrap gap-2">
            <a href={bookingLink} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
              Open your booking page
            </a>
          </div>
          <p className="text-muted-foreground">
            Try it yourself: make a test booking or enquiry and see it arrive under Bookings and Leads.
          </p>
        </div>
      </Panel>

      <Panel
        title="Add a quote button to your website"
        description="Optional. One line of code puts an Instant quote button on every page of your own website."
      >
        <div className="grid gap-3">
          <CopyText value={`<script src="${tenantUrl(slug, "/embed.js", { absolute: true, customDomain })}" async></script>`} label="website code" />
          <p className="text-muted-foreground">Paste it just before &lt;/body&gt;. If someone else looks after your website, send it to them.</p>
        </div>
      </Panel>

      <section className="grid gap-3">
        <h2 className="text-base font-semibold tracking-tight">Your booking page</h2>
        <iframe
          src={bookingLink}
          title={`Preview of ${businessName} booking page`}
          loading="lazy"
          className={cn("h-160 w-full rounded-xl border bg-background")}
        />
      </section>
    </div>
  );
}
