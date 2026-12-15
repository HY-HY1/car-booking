import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { isWizardStep, neighbours, WIZARD_STEP_KEYS, type WizardStepKey } from "@leadgen/core/onboarding/wizard";
import { STEP_LABEL, WizardShell } from "@/components/dashboard/setup/wizard-shell";
import { WizardStep } from "@/components/dashboard/setup/wizard-forms";
import { EmptyState } from "@/components/ui/empty-state";
import { requireAccess } from "@/lib/auth";
import { getBranding } from "@/lib/branding";
import { loadWizard } from "@/lib/setup";
import { appUrl } from "@/lib/urls";
import {
  AboutStep,
  AreaStep,
  EmailStep,
  FaqsStep,
  HoursStep,
  LiveStep,
  LookStep,
  PaymentsStep,
  RulesStep,
  ServicesStep,
  WelcomeStep,
  WhereStep,
} from "./steps";

export async function generateMetadata({ params }: PageProps<"/app/[tenant]/setup/[step]">): Promise<Metadata> {
  const { step } = await params;
  return { title: isWizardStep(step) ? `Setup: ${STEP_LABEL[step]}` : "Setup" };
}

// What each step says at the top. Functions where it depends on the business.
const COPY: Record<WizardStepKey, { title: string; intro?: string; continueLabel?: string }> = {
  welcome: {
    // The title names the business, below.
    title: "Welcome",
    intro: "A few short steps to set up how you work, what you charge and how your booking page looks.",
    continueLabel: "Let's start",
  },
  where: {
    title: "Where do you work?",
    intro: "At the customer's address, at your own unit, or both. This decides who can book you and where.",
  },
  area: {
    title: "Check your area on the map",
    intro:
      "Customers outside it can't book a mobile job. Drag the circle to move it, or the handle on its edge to change its size. Cover separate patches by adding another.",
  },
  hours: {
    title: "When can customers book?",
    intro: "They're only offered times inside these hours. Days off and holidays can be blocked out from the diary any time.",
  },
  services: {
    title: "What do you offer?",
    intro: "Change these to your own services and prices. Customers see them on your booking page and pick one to get a quote.",
  },
  payments: {
    title: "Do you take a deposit?",
    intro: "A deposit cuts no-shows. Customers pay it by card when they book, straight into your own Stripe account.",
  },
  rules: {
    title: "Your booking rules",
    intro: "Notice, how far ahead customers can book, and your cancellation policy. The defaults suit most detailers, so change only what you need.",
  },
  look: {
    title: "Make it look like yours",
    intro: "Your logo, colours and a cover photo. The preview shows your booking page as you go.",
  },
  about: {
    title: "Tell customers about you",
    intro: "People book people. A few words about you and photos of your work make the page feel like yours, not a template.",
  },
  faqs: {
    title: "Answer the questions customers ask",
    intro: "Shown on your home page. Fewer messages asking the same things.",
  },
  email: {
    title: "Send emails from your own address",
    intro:
      "Booking confirmations and reminders come from your address, like hello@yourbusiness.co.uk, so customers know who they're from and their replies come to you.",
  },
  live: {
    title: "Share your booking page",
    continueLabel: "Go to your dashboard",
  },
};

export default async function SetupStepPage({ params, searchParams }: PageProps<"/app/[tenant]/setup/[step]">) {
  // Per signed-in user, and some forms make row ids as they first draw.
  await connection();
  const { tenant: slug, step } = await params;
  if (!isWizardStep(step)) notFound();
  const { tenant, can } = await requireAccess(slug, "setup");
  const [wizard, branding] = await Promise.all([loadWizard(tenant.id), getBranding(tenant.id)]);

  if (!wizard) {
    return <EmptyState>Booking isn&apos;t set up for this business yet.</EmptyState>;
  }
  const { steps, setup } = wizard;

  // A step that doesn't apply to this business (the map, for a shop): on to
  // the next one that does.
  if (!steps.some((s) => s.key === step)) {
    const after = WIZARD_STEP_KEYS.slice(WIZARD_STEP_KEYS.indexOf(step) + 1).find((k) => steps.some((s) => s.key === k));
    redirect(appUrl(`/${slug}/setup/${after ?? "live"}`));
  }

  const { prev, next, number, total } = neighbours(steps, step);
  const current = steps.find((s) => s.key === step)!;
  const readOnly = !can("settings.edit");
  const props = { slug, tenantId: tenant.id, readOnly };
  const returnedFromStripe = (await searchParams).stripe === "return";

  const content: Record<WizardStepKey, () => React.ReactNode> = {
    welcome: () => <WelcomeStep />,
    where: () => <WhereStep {...props} />,
    area: () => <AreaStep {...props} />,
    hours: () => <HoursStep {...props} />,
    services: () => <ServicesStep {...props} />,
    payments: () => <PaymentsStep {...props} isOwner={can("stripe.connect")} returnedFromStripe={returnedFromStripe} />,
    rules: () => <RulesStep {...props} />,
    look: () => <LookStep {...props} />,
    about: () => <AboutStep {...props} />,
    faqs: () => <FaqsStep {...props} />,
    email: () => <EmailStep {...props} />,
    live: () => <LiveStep slug={slug} steps={steps} customDomain={setup.customDomain} businessName={tenant.name} />,
  };

  const copy = COPY[step];
  return (
    <WizardShell
      slug={slug}
      businessName={tenant.name}
      logoUrl={branding.logo_url}
      steps={steps}
      current={step}
      number={number}
      total={total}
      title={step === "welcome" ? `Let's get ${tenant.name} ready for bookings` : copy.title}
      intro={copy.intro}
      wide={step === "look"}
    >
      <WizardStep
        slug={slug}
        step={step}
        nextHref={appUrl(next ? `/${slug}/setup/${next}` : `/${slug}`)}
        backHref={prev ? appUrl(`/${slug}/setup/${prev}`) : null}
        optional={!current.required && step !== "welcome" && step !== "live"}
        continueLabel={copy.continueLabel}
      >
        {content[step]()}
      </WizardStep>
    </WizardShell>
  );
}
