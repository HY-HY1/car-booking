import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CircleAlert, CircleCheck, CircleMinus } from "lucide-react";
import { formatDateTime } from "@leadgen/core/dates";
import { listErrors, type ErrorEvent } from "@leadgen/core/monitoring/errors";
import { envChecks, migrationChecks, recentFailures, stripeMode, type Failure } from "@leadgen/core/platform/system";
import { businessSubdomain } from "@leadgen/core/settings/domains-server";
import { routingConfig } from "@leadgen/core/urls";
import { ActionButton } from "@/components/platform/action-button";
import { Panel } from "@/components/dashboard/overview/panel";
import { PageHeader } from "@/components/dashboard/page-header";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { requirePlatformAdmin } from "@/lib/platform";
import { ago } from "@/lib/platform-format";
import { adminUrl } from "@/lib/urls";
import { connectAllSubdomainsAction, markErrorFixedAction } from "./actions";

export const metadata: Metadata = { title: "System" };

export default function SystemPage() {
  return (
    <>
      <PageHeader title="System" description="Settings, database migrations, and what's been failing in the last week." />
      <Suspense fallback={<p className="text-sm text-muted-foreground">Checking…</p>}>
        <System />
      </Suspense>
    </>
  );
}

async function System() {
  await requirePlatformAdmin(adminUrl("/system"));
  const [migrations, failures, errors] = await Promise.all([migrationChecks(), recentFailures(), listErrors()]);
  const openErrors = errors?.filter((e) => !e.resolvedAt) ?? [];
  const env = envChecks();
  const missingRequired = env.flatMap((g) => g.checks).filter((c) => c.required && !c.set);
  const unapplied = migrations.filter((m) => !m.applied);
  const mode = stripeMode();
  const routing = routingConfig();
  const subdomainExample = businessSubdomain("your-business");

  return (
    <div className="grid gap-6">
      <section aria-label="Summary" className="flex flex-wrap gap-2">
        <Badge tone={mode === "live" ? "success" : mode === "test" ? "warning" : "danger"}>
          Stripe: {mode === "live" ? "live mode" : mode === "test" ? "test mode" : "not set up"}
        </Badge>
        <Badge>Addresses: {routing.mode} mode</Badge>
        <Badge tone={unapplied.length ? "danger" : "success"}>
          {unapplied.length ? `${unapplied.length} ${unapplied.length === 1 ? "migration" : "migrations"} not run` : "Database up to date"}
        </Badge>
        <Badge tone={missingRequired.length ? "danger" : "success"}>
          {missingRequired.length ? `${missingRequired.length} required ${missingRequired.length === 1 ? "setting" : "settings"} missing` : "Required settings in place"}
        </Badge>
        <Badge tone={errors === null ? "warning" : openErrors.length ? "danger" : "success"}>
          {errors === null ? "Error log not set up" : openErrors.length ? `${openErrors.length} open ${openErrors.length === 1 ? "error" : "errors"}` : "No open errors"}
        </Badge>
        <Badge tone={failures.lastStripeEventAt ? "neutral" : "warning"}>
          Last Stripe webhook: {failures.lastStripeEventAt ? ago(failures.lastStripeEventAt) : "none received"}
        </Badge>
      </section>

      <ErrorList errors={errors} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <h2 className="mb-1 font-medium">Database migrations</h2>
          <p className="mb-3 text-sm text-muted-foreground">
            The recent ones, checked by looking for something each adds. Run a missing one in the Supabase SQL editor, oldest first, from
            supabase/migrations.
          </p>
          <ul className="grid gap-1.5 text-sm">
            {migrations.map((m) => (
              <li key={m.file} className="flex items-center gap-2">
                {m.applied ? <CircleCheck className="size-4 shrink-0 text-emerald-600" /> : <CircleAlert className="size-4 shrink-0 text-destructive" />}
                <span className={`font-mono text-xs ${m.applied ? "text-muted-foreground" : "font-medium"}`}>{m.file}.sql</span>
                {!m.applied && <Badge tone="danger">Not run</Badge>}
              </li>
            ))}
          </ul>
        </Panel>

        <Panel>
          <h2 className="mb-1 font-medium">Problems this week</h2>
          <ul className="mt-3 grid gap-1.5 text-sm">
            <Count n={failures.emails.length} label="emails failed, bounced or reported as spam" cap={25} />
            <Count n={failures.stuckEmails} label="emails stuck sending for over an hour" />
            <Count n={failures.deliveries.length} label="webhook deliveries given up on" cap={25} />
            <Count n={failures.calendars.length} label="Google Calendars needing reconnecting" />
          </ul>
        </Panel>
      </div>

      {subdomainExample && (
        <Panel>
          <h2 className="mb-1 font-medium">Business addresses</h2>
          <p className="mb-3 max-w-3xl text-sm text-muted-foreground">
            Each business&apos;s booking pages live at its own subdomain, like <span className="font-mono text-xs">{subdomainExample}</span>. New
            businesses are given to Vercel as they&apos;re made, which needs VERCEL_API_TOKEN and VERCEL_PROJECT_ID, and a{" "}
            <span className="font-mono text-xs">*</span> CNAME record to <span className="font-mono text-xs">cname.vercel-dns.com</span> where the
            domain&apos;s DNS is kept. For businesses made before that, or if one doesn&apos;t open, connect them all again; it&apos;s safe to repeat.
          </p>
          <ActionButton action={connectAllSubdomainsAction} pendingLabel="Connecting…">
            Connect every business
          </ActionButton>
        </Panel>
      )}

      <Panel>
        <h2 className="mb-1 font-medium">Settings</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Environment variables this app can see (the booking app has its own copy on Vercel). Values are never shown.
        </p>
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {env.map((g) => (
            <div key={g.title}>
              <h3 className="mb-1.5 text-sm font-medium">{g.title}</h3>
              <ul className="grid gap-1 text-sm">
                {g.checks.map((c) => (
                  <li key={c.name} className="flex items-start gap-2">
                    {c.set ? (
                      <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                    ) : c.required ? (
                      <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
                    ) : (
                      <CircleMinus className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0">
                      <span className="block font-mono text-xs break-all">{c.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {c.does}
                        {!c.set && (c.required ? " · missing" : " · optional, not set")}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Panel>

      <FailureList title="Emails that didn't arrive" rows={failures.emails} empty="No failed emails this week." />
      <FailureList title="Webhook deliveries given up on" rows={failures.deliveries} empty="No failed webhook deliveries this week." />
      {failures.calendars.length > 0 && <FailureList title="Google Calendars needing reconnecting" rows={failures.calendars} empty="" />}
    </div>
  );
}

const SOURCE_LABEL = { server: "Server", browser: "Browser", background: "Background" } as const;

// What's gone wrong in either app (monitoring/errors.ts): open ones first,
// each once with how often it's happened. The first of each was emailed to
// PLATFORM_ALERT_EMAIL.
function ErrorList({ errors }: { errors: ErrorEvent[] | null }) {
  return (
    <Panel>
      <h2 className="mb-1 font-medium">Errors</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        Anything that went wrong in either app, in visitors&apos; browsers or in background work, grouped so a repeat counts up. The first of each is
        emailed to PLATFORM_ALERT_EMAIL. Mark one fixed once it is; it reopens if it happens again. Kept for 30 days after it was last seen.
      </p>
      {errors === null ? (
        <EmptyState compact>Run migration 20261207120000_error_tracking.sql to start keeping errors.</EmptyState>
      ) : errors.length === 0 ? (
        <EmptyState compact>No errors recorded.</EmptyState>
      ) : (
        <ul className="divide-y">
          {errors.map((e) => (
            <li key={e.id} className={`grid gap-1 py-3 text-sm first:pt-0 last:pb-0 ${e.resolvedAt ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="min-w-0 font-medium break-words">{e.message}</span>
                <ActionButton
                  action={markErrorFixedAction.bind(null, e.id, !e.resolvedAt)}
                  variant="ghost"
                  pendingLabel="Saving…"
                  success={e.resolvedAt ? "Reopened" : "Marked fixed"}
                >
                  {e.resolvedAt ? "Reopen" : "Mark fixed"}
                </ActionButton>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <Badge tone={e.resolvedAt ? "success" : "danger"}>{e.resolvedAt ? "Fixed" : `${e.count}×`}</Badge>
                <span>
                  {e.app} · {SOURCE_LABEL[e.source]} · {e.name}
                </span>
                {e.location && <span className="font-mono break-all">{e.location}</span>}
                {e.tenantSlug && (
                  <Link href={adminUrl(`/businesses/${e.tenantSlug}`)} className="underline-offset-4 hover:underline">
                    {e.tenantSlug}
                  </Link>
                )}
                <span>
                  last {ago(e.lastSeenAt)}, first {ago(e.firstSeenAt)}
                </span>
              </div>
              {(e.stack || e.digest) && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground">Details</summary>
                  {e.digest && <p className="mt-1 text-muted-foreground">Digest {e.digest}: search for it in the Vercel logs.</p>}
                  {e.stack && <pre className="mt-1 max-h-64 overflow-auto rounded bg-muted p-2 font-mono whitespace-pre-wrap">{e.stack}</pre>}
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Count({ n, label, cap }: { n: number; label: string; cap?: number }) {
  return (
    <li className="flex items-center gap-2">
      {n === 0 ? <CircleCheck className="size-4 shrink-0 text-emerald-600" /> : <CircleAlert className="size-4 shrink-0 text-amber-600" />}
      <span>
        <span className="font-medium tabular-nums">{cap && n >= cap ? `${cap}+` : n}</span> {label}
      </span>
    </li>
  );
}

function FailureList({ title, rows, empty }: { title: string; rows: Failure[]; empty: string }) {
  return (
    <Panel>
      <h2 className="mb-3 font-medium">{title}</h2>
      {rows.length === 0 ? (
        <EmptyState compact>{empty}</EmptyState>
      ) : (
        <ul className="divide-y">
          {rows.map((f) => (
            <li key={f.id} className="grid gap-0.5 py-2 text-sm first:pt-0 last:pb-0">
              <span className="first-letter:uppercase">{f.what}</span>
              {f.detail && <span className="text-xs break-words text-muted-foreground">{f.detail}</span>}
              <span className="text-xs text-muted-foreground">
                {formatDateTime(f.at)}
                {f.tenant && (
                  <>
                    {" · "}
                    <Link href={adminUrl(`/businesses/${f.tenant.slug}`)} className="underline-offset-4 hover:underline">
                      {f.tenant.name}
                    </Link>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
