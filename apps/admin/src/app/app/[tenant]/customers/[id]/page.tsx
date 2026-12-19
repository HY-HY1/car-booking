import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { CalendarPlus, Download } from "lucide-react";
import { notFound } from "next/navigation";
import { CustomerForm } from "@/components/dashboard/customer-form";
import { DeleteCustomerButton } from "@/components/dashboard/delete-customer-button";
import { PhotoGallery } from "@/components/dashboard/photo-gallery";
import { BackLink, PageHeader } from "@/components/dashboard/page-header";
import { buttonVariants } from "@/components/ui/button";
import { requireAccess } from "@/lib/auth";
import {
  CUSTOMER_SOURCES,
  MARKETING_BASES,
} from "@leadgen/core/customer-fields";
import { formatDate } from "@leadgen/core/dates";
import { formatPence } from "@leadgen/core/booking/config";
import { vehicleHistory, type HistoryJob } from "@leadgen/core/vehicles/history";
import { MergeCustomerButton } from "@/components/dashboard/merge-customer";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { BOOKING_STATUS, BOOKING_STATUS_TONE } from "@/lib/booking-display";
import { createClient } from "@/lib/supabase/server";
import { getCustomer, listCustomers } from "@/lib/customers";
import { listCustomerPhotos } from "@/lib/photos";
import { deleteCustomer, deletePhoto, mergeCustomerAction, updateCustomer } from "../actions";
import { appUrl } from "@/lib/urls";
import { EmptyState } from "@/components/ui/empty-state";

export const metadata: Metadata = { title: "Customer" };

export default async function CustomerPage({
  params,
  searchParams,
}: PageProps<"/app/[tenant]/customers/[id]">) {
  const { tenant: slug, id } = await params;
  const { tenant, can } = await requireAccess(slug, "customers.view");
  const customer = await getCustomer(tenant.id, id);
  if (!customer) notFound();
  const photos = await listCustomerPhotos(tenant.id, customer.id);

  const supabase = await createClient();
  const history = await supabase
    .from("bookings")
    .select("id, starts_at, status, price_pence, service:services(name), vehicle:vehicles(make, model, registration), extras:booking_vehicles(make, model, registration)")
    .eq("tenant_id", tenant.id)
    .eq("customer_id", customer.id)
    .order("starts_at", { ascending: false })
    .limit(300);
  if (history.error) throw history.error;
  type Row = Omit<HistoryJob, "serviceName"> & { service: { name: string } | null };
  const cars = vehicleHistory((history.data as unknown as Row[]).map((b) => ({ ...b, serviceName: b.service?.name ?? null })));

  // Looking for a duplicate to fold in.
  const mergeTerm = typeof (await searchParams).merge === "string" ? ((await searchParams).merge as string).trim() : "";
  const canMerge = can("customers.bulk") && !customer.anonymised_at;
  const matches = canMerge && mergeTerm ? (await listCustomers(tenant.id, { q: mergeTerm, page: 1 })).customers.filter((c) => c.id !== customer.id).slice(0, 10) : [];

  const source =
    CUSTOMER_SOURCES[customer.source as keyof typeof CUSTOMER_SOURCES] ??
    customer.source;

  return (
    <>
      <BackLink href={appUrl(`/${slug}/customers`)}>Customers</BackLink>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <PageHeader
          title={customer.name}
          description={`Added ${formatDate(customer.created_at)} · ${source}`}
        />
        {can("bookings.manage") && !customer.anonymised_at && (
          <Link
            href={appUrl(`/${slug}/bookings/new?customer=${customer.id}`)}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            <CalendarPlus />
            Book again
          </Link>
        )}
      </div>
      {customer.anonymised_at && (
        <p className="mb-6 rounded-lg border bg-muted/50 p-3 text-sm">
          This customer&apos;s details were erased on {formatDate(customer.anonymised_at)}. Their past
          bookings remain in your records without their personal details.
        </p>
      )}

      <div className="grid gap-10">
        <section aria-labelledby="details-heading">
          <h2 id="details-heading" className="mb-4 font-medium">
            Details
          </h2>
          <CustomerForm
            action={updateCustomer.bind(null, slug, customer.id)}
            customer={customer}
            submitLabel="Save changes"
          />
          {customer.marketing_updated_at && (
            <p className="mt-3 text-xs text-muted-foreground">
              Marketing preferences last changed{" "}
              {formatDate(customer.marketing_updated_at)}
              {customer.marketing_basis &&
                ` (${MARKETING_BASES[customer.marketing_basis]})`}
              .
            </p>
          )}
        </section>

        <section id="photos" aria-labelledby="photos-heading">
          <h2 id="photos-heading" className="mb-1 font-medium">
            Photos
          </h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Taken by the customer when booking.
          </p>
          {photos.length ? (
            <PhotoGallery
              photos={photos}
              canDelete={can("photos.delete")}
              deleteAction={deletePhoto.bind(null, slug)}
            />
          ) : (
            <p className="text-sm text-muted-foreground">No photos.</p>
          )}
        </section>

        <section aria-labelledby="history-heading">
          <h2 id="history-heading" className="mb-4 font-medium">
            Vehicles and bookings
          </h2>
          {cars.length === 0 ? (
            <EmptyState>Their vehicles and past jobs will show here.</EmptyState>
          ) : (
            <div className="grid gap-4">
              {cars.map((car) => (
                <div key={car.key} className="rounded-xl border">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-2">
                    <span className="font-medium">{car.label}</span>
                    {car.registration && <span className="font-mono text-sm text-muted-foreground">{car.registration}</span>}
                  </div>
                  <ul className="divide-y">
                    {car.jobs.map((j) => (
                      <li key={j.id}>
                        <Link href={appUrl(`/${slug}/bookings/${j.id}`)} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-sm hover:bg-muted/40">
                          <span>
                            {formatDate(j.starts_at)}
                            {j.serviceName && <span className="text-muted-foreground"> · {j.serviceName}</span>}
                          </span>
                          <span className="flex items-center gap-2">
                            <span className="text-muted-foreground">{formatPence(j.price_pence)}</span>
                            <Badge tone={BOOKING_STATUS_TONE[j.status]}>{BOOKING_STATUS[j.status] ?? j.status}</Badge>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>

        {canMerge && (
          <section aria-labelledby="merge-heading">
            <h2 id="merge-heading" className="mb-1 font-medium">
              Duplicate customer?
            </h2>
            <p className="mb-3 text-sm text-muted-foreground">Find the other record to fold into this one.</p>
            <Form action={appUrl(`/${slug}/customers/${customer.id}`)} className="mb-3 max-w-sm">
              <Input name="merge" type="search" defaultValue={mergeTerm} placeholder="Name, email, phone or postcode" aria-label="Find a duplicate" className="h-9" />
            </Form>
            {mergeTerm &&
              (matches.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nobody else matches that.</p>
              ) : (
                <ul className="divide-y rounded-xl border">
                  {matches.map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{m.name}</span>
                        <span className="block truncate text-muted-foreground">{[m.email, m.phone, m.postcode].filter(Boolean).join(" · ")}</span>
                      </span>
                      <MergeCustomerButton keepName={customer.name} removeName={m.name} action={mergeCustomerAction.bind(null, slug, customer.id, m.id)} />
                    </li>
                  ))}
                </ul>
              ))}
          </section>
        )}

        {can("customers.bulk") && !customer.anonymised_at && (
          <section aria-labelledby="privacy-heading" className="border-t pt-6">
            <h2 id="privacy-heading" className="mb-1 font-medium">
              Their data (GDPR)
            </h2>
            <p className="mb-4 text-sm text-muted-foreground">
              If they ask for a copy of what you hold, download it here and send it once you&apos;re
              sure who is asking. If they ask to be erased, erasing removes their name, contact details,
              address, notes, vehicles and photos. Past jobs stay in your records without their details,
              for your accounts. Log the request under Settings, Privacy.
              {!can("customers.erase") && " Only the owner can erase a customer."}
            </p>
            <div className="flex flex-wrap items-start gap-3">
              <a
                href={appUrl(`/${slug}/customers/${customer.id}/export`)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium hover:bg-muted"
              >
                <Download className="size-4" />
                Download their data
              </a>
              {can("customers.erase") && (
                <DeleteCustomerButton
                  name={customer.name}
                  action={deleteCustomer.bind(null, slug, customer.id)}
                />
              )}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
