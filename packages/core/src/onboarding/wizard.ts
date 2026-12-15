import { setupProgress, setupSteps, type SetupInput } from "./steps";

// The setup wizard a new business is taken through after signing up: one
// screen per step, in this order. Whether a step is done is worked out from
// what the business has set up (as the checklist in ./steps is); the only
// thing stored is which steps the owner has been through (tenants.setup_progress),
// so they pick up where they left off, on any device, and skipped optional
// steps don't keep coming back.

export const WIZARD_GROUPS = [
  { key: "business", label: "Your business" },
  { key: "prices", label: "Prices and payments" },
  { key: "page", label: "Your booking page" },
  { key: "live", label: "Go live" },
] as const;

export type WizardGroupKey = (typeof WIZARD_GROUPS)[number]["key"];

export const WIZARD_STEP_KEYS = [
  "welcome",
  "where",
  "area",
  "hours",
  "services",
  "payments",
  "rules",
  "look",
  "about",
  "faqs",
  "email",
  "live",
] as const;

export type WizardStepKey = (typeof WIZARD_STEP_KEYS)[number];

export function isWizardStep(value: string): value is WizardStepKey {
  return (WIZARD_STEP_KEYS as readonly string[]).includes(value);
}

// The welcome screen sits before the first group.
const GROUP_OF: Record<WizardStepKey, WizardGroupKey | null> = {
  welcome: null,
  where: "business",
  area: "business",
  hours: "business",
  services: "prices",
  payments: "prices",
  rules: "prices",
  look: "page",
  about: "page",
  faqs: "page",
  email: "live",
  live: "live",
};

export type AreaKind = "anywhere" | "radius" | "districts" | "territories";

export type WizardInput = SetupInput & {
  // How the mobile service area is stored (booking_settings.service_area).
  areaKind: AreaKind;
  hasLogo: boolean;
  // Any words in About you: the owner's name, their story or a fact.
  hasAbout: boolean;
  photos: number;
  faqs: number;
  // Steps the owner has been through, from tenants.setup_progress.
  seen: readonly string[];
};

export type WizardStep = {
  key: WizardStepKey;
  group: WizardGroupKey | null;
  // Needed before real bookings (as in the checklist). The rest can be skipped.
  required: boolean;
  // Set up, judged from the business's data where it can be.
  done: boolean;
  // The owner has been through it (continued or skipped).
  seen: boolean;
  // Been through, but something it needs still isn't there: a required step
  // left unfinished, like an email address still waiting on DNS.
  attention: boolean;
};

export function wizardSteps(input: WizardInput): WizardStep[] {
  const checklist = setupSteps(input);
  const listed = (key: string) => checklist.find((s) => s.key === key)!;
  const seen = new Set(input.seen);
  const payments = listed("payments");

  const facts: Record<WizardStepKey, { done: boolean; required: boolean; applies?: boolean }> = {
    welcome: { done: seen.has("welcome"), required: false },
    where: { done: listed("area").done, required: true },
    // The map only shows a distance, so it's offered when the area is one.
    area: {
      done: input.areaKind === "territories" || seen.has("area"),
      required: false,
      applies: input.offersMobile && (input.areaKind === "radius" || input.areaKind === "territories"),
    },
    hours: { done: listed("hours").done, required: true },
    services: { done: listed("services").done, required: true },
    // With no deposit there's nothing to connect; choosing that is the step.
    payments: {
      done: payments.required ? payments.done : seen.has("payments"),
      required: payments.required,
    },
    rules: { done: seen.has("rules"), required: false },
    look: { done: input.hasLogo || seen.has("look"), required: false },
    about: { done: input.hasAbout || input.photos > 0 || seen.has("about"), required: false },
    faqs: { done: input.faqs > 0 || seen.has("faqs"), required: false },
    email: { done: listed("email").done, required: true },
    live: { done: seen.has("live"), required: false },
  };

  return WIZARD_STEP_KEYS.filter((key) => facts[key].applies !== false).map((key) => {
    const { done, required } = facts[key];
    return {
      key,
      group: GROUP_OF[key],
      required,
      done,
      seen: seen.has(key),
      attention: required && seen.has(key) && !done,
    };
  });
}

// Where to pick up: the first step not yet been through. Null once they've
// reached the end.
export function resumeStep(steps: WizardStep[]): WizardStepKey | null {
  if (steps.some((s) => s.key === "live" && s.seen)) return null;
  return steps.find((s) => !s.seen)?.key ?? "live";
}

export function neighbours(steps: WizardStep[], key: WizardStepKey) {
  const i = steps.findIndex((s) => s.key === key);
  return {
    prev: i > 0 ? steps[i - 1].key : null,
    next: i >= 0 && i < steps.length - 1 ? steps[i + 1].key : null,
    // Counted without the welcome screen, which isn't a step to do.
    number: steps.slice(0, i + 1).filter((s) => s.key !== "welcome").length,
    total: steps.filter((s) => s.key !== "welcome").length,
  };
}

// Ready for real bookings: every required step done (the checklist's rule).
export function wizardReady(input: SetupInput) {
  return setupProgress(setupSteps(input)).ready;
}

// tenants.setup_progress as stored: { seen: string[] }. Anything else reads as
// nothing seen yet.
export function seenOf(value: unknown): string[] {
  const seen = (value as { seen?: unknown } | null)?.seen;
  return Array.isArray(seen) ? seen.filter((k): k is string => typeof k === "string" && isWizardStep(k)) : [];
}
