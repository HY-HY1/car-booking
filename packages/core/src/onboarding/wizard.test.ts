import { describe, expect, it } from "vitest";
import { STARTER_SERVICES, weeklyHoursFor } from "../platform/rules";
import { neighbours, resumeStep, seenOf, wizardSteps, type WizardInput, type WizardStepKey } from "./wizard";

const starter = STARTER_SERVICES.map((s) => ({
  name: s.name,
  duration_mins: s.duration_mins,
  base_price_pence: s.base_price_pence,
  active: true,
}));

// A business just signed up: mobile, with a postcode and a radius.
const fresh: WizardInput = {
  services: starter,
  offersMobile: true,
  offersUnit: false,
  weeklyHours: weeklyHoursFor("weekdays"),
  unitWeeklyHours: null,
  basePostcode: "BS1 4DJ",
  depositType: "none",
  stripe: "none",
  sender: "none",
  enquiries: 0,
  areaKind: "radius",
  hasLogo: false,
  hasAbout: false,
  photos: 0,
  faqs: 0,
  seen: [],
};

const keys = (input: WizardInput) => wizardSteps(input).map((s) => s.key);
const step = (input: WizardInput, key: WizardStepKey) => wizardSteps(input).find((s) => s.key === key)!;

describe("wizardSteps", () => {
  it("runs every step in order for a mobile business with a distance", () => {
    expect(keys(fresh)).toEqual([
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
    ]);
  });

  it("leaves out the map for a shop, or an area that isn't a distance", () => {
    expect(keys({ ...fresh, offersMobile: false, offersUnit: true })).not.toContain("area");
    expect(keys({ ...fresh, areaKind: "districts" })).not.toContain("area");
    expect(keys({ ...fresh, areaKind: "anywhere" })).not.toContain("area");
    expect(keys({ ...fresh, areaKind: "territories" })).toContain("area");
  });

  it("only requires Stripe when there's a deposit to take", () => {
    expect(step(fresh, "payments").required).toBe(false);
    expect(step({ ...fresh, depositType: "percent" }, "payments").required).toBe(true);
    expect(step({ ...fresh, depositType: "percent", stripe: "connected" }, "payments").done).toBe(true);
  });

  it("counts a no-deposit choice as done once they've been through it", () => {
    expect(step(fresh, "payments").done).toBe(false);
    expect(step({ ...fresh, seen: ["payments"] }, "payments").done).toBe(true);
  });

  it("ticks booking page steps off from what's there, seen or not", () => {
    expect(step({ ...fresh, hasLogo: true }, "look").done).toBe(true);
    expect(step({ ...fresh, photos: 2 }, "about").done).toBe(true);
    expect(step({ ...fresh, faqs: 1 }, "faqs").done).toBe(true);
    expect(step({ ...fresh, areaKind: "territories" }, "area").done).toBe(true);
  });

  it("flags a required step that was gone through but isn't finished", () => {
    expect(step(fresh, "email").attention).toBe(false);
    expect(step({ ...fresh, seen: ["email"] }, "email").attention).toBe(true);
    expect(step({ ...fresh, seen: ["email"], sender: "verified" }, "email").attention).toBe(false);
    // Optional steps are never flagged.
    expect(step({ ...fresh, seen: ["faqs"] }, "faqs").attention).toBe(false);
  });
});

describe("resumeStep", () => {
  it("starts at the welcome, then picks up at the first step not been through", () => {
    expect(resumeStep(wizardSteps(fresh))).toBe("welcome");
    expect(resumeStep(wizardSteps({ ...fresh, seen: ["welcome", "where", "area"] }))).toBe("hours");
  });

  it("goes back to a step skipped over by jumping ahead", () => {
    expect(resumeStep(wizardSteps({ ...fresh, seen: ["welcome", "where", "look"] }))).toBe("area");
  });

  it("is finished once they've reached the end", () => {
    expect(resumeStep(wizardSteps({ ...fresh, seen: ["live"] }))).toBeNull();
  });
});

describe("neighbours", () => {
  it("numbers steps without the welcome screen", () => {
    const steps = wizardSteps(fresh);
    expect(neighbours(steps, "welcome")).toMatchObject({ prev: null, next: "where", number: 0, total: 11 });
    expect(neighbours(steps, "where")).toMatchObject({ prev: "welcome", next: "area", number: 1 });
    expect(neighbours(steps, "live")).toMatchObject({ prev: "email", next: null, number: 11 });
  });

  it("skips steps that don't apply", () => {
    const steps = wizardSteps({ ...fresh, areaKind: "districts" });
    expect(neighbours(steps, "where").next).toBe("hours");
    expect(neighbours(steps, "hours").prev).toBe("where");
  });
});

describe("seenOf", () => {
  it("reads only known step names", () => {
    expect(seenOf({ seen: ["welcome", "nope", 3, "email"] })).toEqual(["welcome", "email"]);
    expect(seenOf(null)).toEqual([]);
    expect(seenOf({})).toEqual([]);
    expect(seenOf({ seen: "welcome" })).toEqual([]);
  });
});
