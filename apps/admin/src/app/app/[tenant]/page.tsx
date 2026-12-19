import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { formatPence } from "@leadgen/core/booking/config";
import { CalendarPlus, Send } from "lucide-react";
import { getOverview, type IncomeState } from "@leadgen/core/stats/overview";
import { parseOffset, parsePeriod } from "@leadgen/core/stats/periods";
import { getToday } from "@leadgen/core/stats/today";
import { PageHeader } from "@/components/dashboard/page-header";
import { BarChart } from "@/components/dashboard/overview/bar-chart";
import { BlockTimeDialog } from "@/components/dashboard/overview/block-time-dialog";
import { Panel } from "@/components/dashboard/overview/panel";
import { PeriodControls } from "@/components/dashboard/overview/period-controls";
import { NeedsAttention, TodaysJobs } from "@/components/dashboard/overview/today-panels";
import { SetupNudge } from "@/components/dashboard/setup-nudge";
import { StatTile } from "@/components/dashboard/overview/stat-tile";
import { buttonVariants } from "@/components/ui/button";
import { getMyStaffId, requireTenant } from "@/lib/auth";
import { NotLinkedNote } from "@/components/dashboard/not-linked-note";
import { PAYMENT_SOURCE, PAYMENT_STATUS } from "@/lib/payment-labels";
import { createClient } from "@/lib/supabase/server";
import { appUrl } from "@/lib/urls";
import { cn } from "@/lib/utils";
import { formatDayTime } from "@leadgen/core/dates";
import { Badge } from "@/components/ui/badge";
import { addBlockedTime } from "./diary/actions";

export const metadata: Metadata = { title: "Overview" };

export default async function OverviewPage({
  params,
  searchParams,
}: PageProps<"/app/[tenant]">) {
  const { tenant: slug } = await params;
  const { tenant, user, can } = await requireTenant(slug);

  // Someone who sees only their own jobs gets just today's, not the
  // business's figures.
  if (!can("bookings.all")) {
    const staffId = await getMyStaffId(tenant.id, user.id);
    const mine = await getToday(tenant.id, { approvals: false, unpaid: false, leads: false }, { onlyStaff: staffId });
    return (
      <>
        <PageHeader title="Overview" />
        {!staffId && <NotLinkedNote />}
        <div className="mb-8 grid max-w-2xl gap-4">
          <TodaysJobs slug={slug} jobs={mine.jobs} timeZone={mine.timezone} />
        </div>
      </>
    );
  }

  const isOwner = can("money");
  const sp = await searchParams;
  const period = parsePeriod(sp.period);
  const offset = parseOffset(sp.n);

  const canManage = can("bookings.manage");
  const allowed = { approvals: canManage, unpaid: isOwner, leads: can("leads.view") };
  const supabase = await createClient();

  // Income is money: owners and managers, as on the Payments tab.
  const [o, today, resources] = await Promise.all([
    getOverview(tenant.id, period, offset, { includeIncome: isOwner }),
    getToday(tenant.id, allowed),
    canManage
      ? supabase.from("resources").select("id, name").eq("tenant_id", tenant.id).eq("active", true).order("sort_order").order("created_at")
      : null,
  ]);
  if (resources?.error) throw resources.error;
  const income = o.income;
  const ok = income.state === "ok" ? income : null;
  const pounds = (pence: number) => formatPence(pence);
  const seesAttention = allowed.approvals || allowed.unpaid || allowed.leads;

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <PageHeader title="Overview" />
        {(canManage || isOwner) && (
          <div className="flex flex-wrap gap-2">
            {canManage && (
              <Link href={appUrl(`/${slug}/bookings/new`)} className={buttonVariants({ size: "lg" })}>
                <CalendarPlus />
                New booking
              </Link>
            )}
            {canManage && (
              <BlockTimeDialog action={addBlockedTime.bind(null, slug)} defaultDate={today.date} resources={resources?.data ?? []} />
            )}
            {isOwner && (
              <Link href={appUrl(`/${slug}/payments/links`)} className={cn(buttonVariants({ variant: "outline", size: "lg" }))}>
                <Send />
                Send payment link
              </Link>
            )}
          </div>
        )}
      </div>
      {isOwner && (
        <Suspense>
          <SetupNudge tenantId={tenant.id} slug={slug} />
        </Suspense>
      )}

      <div className={`mb-8 grid grid-cols-1 items-start gap-4 ${seesAttention ? "lg:grid-cols-2" : ""}`}>
        <TodaysJobs slug={slug} jobs={today.jobs} timeZone={today.timezone} />
        {seesAttention && <NeedsAttention slug={slug} today={today} />}
      </div>

      <PeriodControls slug={slug} period={period} offset={offset} label={o.label} />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-3">
        {ok ? (
          <StatTile
            label="Income"
            value={pounds(ok.current.incomePence)}
            note={`${pounds(ok.current.takeHomePence)} after Stripe fees · ${ok.current.payments} ${ok.current.payments === 1 ? "payment" : "payments"}`}
            current={ok.current.incomePence}
            previous={ok.previous.incomePence}
            comparedWith={o.compareLabel}
          />
        ) : (
          <StatTile label="Income" value="—" note={incomeMessage(income, slug).text} />
        )}
        <StatTile
          label="Jobs"
          value={String(o.jobs.value)}
          note="Booked for this period"
          current={o.jobs.value}
          previous={o.jobs.previous}
          comparedWith={o.previousLabel}
        />
        <StatTile
          label="Booked value"
          value={pounds(o.bookedValue.value)}
          note="Price of those jobs"
          current={o.bookedValue.value}
          previous={o.bookedValue.previous}
          comparedWith={o.previousLabel}
        />
        <StatTile
          label="New bookings"
          value={String(o.newBookings.value)}
          note="Made in this period"
          current={o.newBookings.value}
          previous={o.newBookings.previous}
          comparedWith={o.compareLabel}
        />
        <StatTile
          label="Leads"
          value={String(o.leads.value)}
          note={o.conversion.value === null ? "No leads yet" : `${o.conversion.value}% went on to book`}
          current={o.leads.value}
          previous={o.leads.previous}
          comparedWith={o.compareLabel}
        />
        <StatTile
          label="New customers"
          value={String(o.customers.value)}
          current={o.customers.value}
          previous={o.customers.previous}
          comparedWith={o.compareLabel}
        />
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Panel>
          {income.state === "ok" ? (
            <>
              <BarChart
                title="Income"
                kind="money"
                data={o.buckets.map((b) => ({ label: b.label, fullLabel: b.fullLabel, value: b.incomePence ?? 0 }))}
                emptyText="No payments in this period."
              />
              {income.truncated && (
                <p className="mt-3 text-xs text-muted-foreground">
                  There are more payments than can be read at once, so these totals are a minimum. Narrow the period for exact figures.
                </p>
              )}
            </>
          ) : (
            <Empty title="Income" message={incomeMessage(income, slug)} />
          )}
        </Panel>
        <Panel>
          <BarChart
            title="Jobs"
            kind="count"
            data={o.buckets.map((b) => ({ label: b.label, fullLabel: b.fullLabel, value: b.jobs }))}
            emptyText="No jobs booked in this period."
          />
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel>
          <h2 className="mb-3 text-sm font-medium">Next up</h2>
          {o.upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">No confirmed jobs coming up.</p>
          ) : (
            <ul className="divide-y">
              {o.upcoming.map((u) => (
                <li key={u.id}>
                  <Link href={appUrl(`/${slug}/bookings/${u.id}`)} className="grid gap-0.5 py-2 text-sm hover:bg-muted/40">
                    <span className="font-medium">{formatDayTime(u.startsAt, o.timezone)}</span>
                    <span className="text-muted-foreground">{[u.service, u.customer].filter(Boolean).join(" · ")}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel>
          <h2 className="mb-3 text-sm font-medium">Top services</h2>
          {o.topServices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No jobs booked in this period.</p>
          ) : (
            <ul className="grid gap-2 text-sm">
              {o.topServices.map((s) => (
                <li key={s.name} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate">{s.name}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {s.jobs} {s.jobs === 1 ? "job" : "jobs"} · {pounds(s.valuePence)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel>
          <h2 className="mb-3 text-sm font-medium">{ok ? "Where income came from" : "Recent payments"}</h2>
          {ok ? (
            <>
              <ul className="grid gap-2 text-sm">
                {(["deposit", "payment_link", "other", "cash", "bank_transfer"] as const).map((src) => (
                  <li key={src} className="flex justify-between gap-3">
                    <span>{PAYMENT_SOURCE[src]}</span>
                    <span className="text-muted-foreground">{pounds(ok.bySource[src])}</span>
                  </li>
                ))}
              </ul>
              {ok.recent.length > 0 && (
                <ul className="mt-4 divide-y border-t">
                  {ok.recent.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0">
                        <span className="block truncate">{p.customerName ?? PAYMENT_SOURCE[p.source]}</span>
                        <span className="block text-xs text-muted-foreground">{formatDayTime(p.createdAt, o.timezone)}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {pounds(p.amountPence)}
                        {p.status !== "paid" && (
                          <Badge tone={PAYMENT_STATUS[p.status].tone}>{PAYMENT_STATUS[p.status].label}</Badge>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Link href={appUrl(`/${slug}/payments`)} className="mt-3 inline-block text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                All payments
              </Link>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{incomeMessage(income, slug).text}</p>
          )}
        </Panel>
      </div>
    </>
  );
}

function Empty({ title, message }: { title: string; message: { text: string; href?: string; cta?: string } }) {
  return (
    <div className="grid gap-2">
      <h2 className="text-sm font-medium">{title}</h2>
      <p className="text-sm text-muted-foreground">
        {message.text}
        {message.href && (
          <>
            {" "}
            <Link href={message.href} className="underline underline-offset-4">
              {message.cta}
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

function incomeMessage(income: IncomeState, slug: string): { text: string; href?: string; cta?: string } {
  if (income.state === "hidden") return { text: "Income is only visible to the business owner." };
  if (income.state === "not_connected") {
    return { text: "Connect Stripe to see income here.", href: appUrl(`/${slug}/settings/payments`), cta: "Open Settings" };
  }
  if (income.state === "error") return { text: "Couldn't load income from Stripe just now. Reload to try again." };
  return { text: "" };
}
