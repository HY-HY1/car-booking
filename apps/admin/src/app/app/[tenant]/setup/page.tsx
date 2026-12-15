import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Check } from "lucide-react";
import { WIZARD_GROUPS } from "@leadgen/core/onboarding/wizard";
import { PageHeader } from "@/components/dashboard/page-header";
import { STEP_LABEL } from "@/components/dashboard/setup/wizard-shell";
import { EmptyState } from "@/components/ui/empty-state";
import { requireAccess } from "@/lib/auth";
import { loadWizard } from "@/lib/setup";
import { appUrl } from "@/lib/urls";
import { cn } from "@/lib/utils";
import { LiveStep } from "./[step]/steps";

export const metadata: Metadata = { title: "Setup" };

// Setup in the menu. Until the wizard's been through to the end, this picks it
// up where the owner left off (a new business lands here from signup). After
// that it's an overview: every step, ticked or not, to open again, and the
// booking link and website code.
export default async function SetupPage({ params }: PageProps<"/app/[tenant]/setup">) {
  await connection();
  const { tenant: slug } = await params;
  const { tenant } = await requireAccess(slug, "setup");
  const wizard = await loadWizard(tenant.id);

  if (!wizard) {
    return (
      <>
        <PageHeader title="Setup" />
        <EmptyState>Booking isn&apos;t set up for this business yet.</EmptyState>
      </>
    );
  }
  if (wizard.resume) redirect(appUrl(`/${slug}/setup/${wizard.resume}`));

  const { steps, setup } = wizard;
  return (
    <>
      <PageHeader title="Setup" description="Everything you set up when you started. Open any step to change it." />
      <div className="grid max-w-3xl gap-10">
        <div className="grid gap-6 sm:grid-cols-2">
          {WIZARD_GROUPS.map((g) => (
            <section key={g.key} aria-labelledby={`group-${g.key}`} className="grid content-start gap-2">
              <h2 id={`group-${g.key}`} className="text-sm font-semibold">
                {g.label}
              </h2>
              <ul className="grid gap-1">
                {steps
                  .filter((s) => s.group === g.key && s.key !== "live")
                  .map((s) => (
                    <li key={s.key}>
                      <Link
                        href={appUrl(`/${slug}/setup/${s.key}`)}
                        className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm ring-1 ring-foreground/10 hover:bg-muted/50"
                      >
                        <span
                          className={cn(
                            "flex size-5 shrink-0 items-center justify-center rounded-full",
                            s.done ? "bg-primary text-primary-foreground" : s.required ? "bg-amber-500 text-white" : "border-2 border-muted-foreground/30",
                          )}
                        >
                          {s.done ? <Check className="size-3" /> : s.required ? <span className="text-[0.65rem] font-bold">!</span> : null}
                        </span>
                        <span className="flex-1">{STEP_LABEL[s.key]}</span>
                        <span className="text-xs text-muted-foreground">
                          {s.done ? "Change" : s.required ? "Needs finishing" : "Not done"}
                        </span>
                      </Link>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
        <LiveStep slug={slug} steps={steps} customDomain={setup.customDomain} businessName={tenant.name} />
      </div>
    </>
  );
}
