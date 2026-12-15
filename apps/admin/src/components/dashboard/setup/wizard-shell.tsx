import Link from "next/link";
import { Check, X } from "lucide-react";
import { WIZARD_GROUPS, type WizardStep, type WizardStepKey } from "@leadgen/core/onboarding/wizard";
import { appUrl } from "@/lib/urls";
import { cn } from "@/lib/utils";

// The setup wizard's frame: a full-screen page over the dashboard, with the
// steps down the side (a bar across the top on a phone) and the step itself in
// the middle. Steps can be opened in any order from the side.

export const STEP_LABEL: Record<WizardStepKey, string> = {
  welcome: "Welcome",
  where: "Where you work",
  area: "Your area",
  hours: "Opening hours",
  services: "Services and prices",
  payments: "Deposits",
  rules: "Booking rules",
  look: "Look and feel",
  about: "About you",
  faqs: "Questions",
  email: "Your email address",
  live: "Go live",
};

export function WizardShell({
  slug,
  businessName,
  logoUrl,
  steps,
  current,
  number,
  total,
  title,
  intro,
  wide,
  children,
}: {
  slug: string;
  businessName: string;
  logoUrl?: string | null;
  steps: WizardStep[];
  current: WizardStepKey;
  number: number;
  total: number;
  title: string;
  intro?: React.ReactNode;
  // Room for a form with its own preview beside it.
  wide?: boolean;
  children: React.ReactNode;
}) {
  const href = (key: WizardStepKey) => appUrl(`/${slug}/setup/${key}`);
  const exit = appUrl(`/${slug}`);
  const group = WIZARD_GROUPS.find((g) => g.key === steps.find((s) => s.key === current)?.group);

  return (
    <div className="fixed inset-0 z-[45] flex bg-background [--bottom-nav:0px]">
      <aside className="hidden w-72 shrink-0 flex-col gap-8 overflow-y-auto border-r bg-sidebar p-6 text-sidebar-foreground lg:flex">
        <div className="min-w-0">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={businessName} className="h-8 w-auto max-w-full object-contain object-left" />
          ) : (
            <p className="truncate font-semibold">{businessName}</p>
          )}
          <p className="mt-1 text-sm text-muted-foreground">Setting up your booking page</p>
        </div>

        <nav aria-label="Setup steps" className="grid gap-6">
          {WIZARD_GROUPS.map((g) => {
            const inGroup = steps.filter((s) => s.group === g.key);
            if (!inGroup.length) return null;
            return (
              <div key={g.key} className="grid gap-1">
                <p className="px-2 pb-1 text-xs font-semibold tracking-wider text-sidebar-foreground/50 uppercase">{g.label}</p>
                <ol className="grid gap-0.5">
                  {inGroup.map((s) => (
                    <li key={s.key}>
                      <Link
                        href={href(s.key)}
                        aria-current={s.key === current ? "step" : undefined}
                        className={cn(
                          "flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-sidebar-accent",
                          s.key === current ? "bg-sidebar-accent font-medium" : "text-sidebar-foreground/80",
                        )}
                      >
                        <StepMark step={s} current={s.key === current} />
                        <span className="min-w-0 flex-1 truncate">{STEP_LABEL[s.key]}</span>
                        {!s.required && !s.done && s.key !== "live" && (
                          <span className="text-xs text-sidebar-foreground/50">Optional</span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ol>
              </div>
            );
          })}
        </nav>

        <div className="mt-auto border-t pt-4 text-sm">
          <Link href={exit} className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            Save and exit
          </Link>
          <p className="mt-1 text-xs text-muted-foreground">Your progress is kept. Pick up from Setup in the menu.</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto" id="setup-scroll">
        {/* On a phone: the business, a way out and how far along they are. */}
        <header className="sticky top-0 z-20 border-b bg-background/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 truncate text-sm font-semibold">{businessName}</p>
            <Link href={exit} className="flex items-center gap-1 text-sm text-muted-foreground">
              <X className="size-4" /> Exit
            </Link>
          </div>
          {current !== "welcome" && (
            <div className="mt-2 flex items-center gap-3">
              <div
                role="progressbar"
                aria-label="Setup progress"
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={number}
                className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
              >
                <div className="h-full rounded-full bg-primary" style={{ width: `${(number / total) * 100}%` }} />
              </div>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {number} of {total}
              </span>
            </div>
          )}
        </header>

        <main className={cn("@container mx-auto w-full flex-1 px-4 pt-8 sm:px-8 lg:pt-14", wide ? "max-w-6xl" : "max-w-3xl")}>
          <div className="mb-8 grid gap-2">
            {group && current !== "welcome" && (
              <p className="text-sm font-medium text-primary">
                {group.label}
                <span className="hidden text-muted-foreground lg:inline">
                  {" "}
                  · Step {number} of {total}
                </span>
              </p>
            )}
            <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">{title}</h1>
            {intro && <div className="max-w-prose text-muted-foreground">{intro}</div>}
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}

function StepMark({ step, current }: { step: WizardStep; current: boolean }) {
  if (step.attention) {
    return (
      <span
        className="flex size-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-[0.65rem] font-bold text-white"
        title="Still needs finishing"
      >
        !<span className="sr-only"> (still needs finishing)</span>
      </span>
    );
  }
  if (step.done) {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Check className="size-3" />
        <span className="sr-only"> (done)</span>
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn("size-5 shrink-0 rounded-full border-2", current ? "border-primary" : "border-sidebar-foreground/25")}
    />
  );
}
