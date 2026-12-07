import type { PublicTenant } from "@leadgen/core/tenants";
import { ContactLinks } from "./contact-links";
import { SiteFrame } from "./site";

// Shown instead of a page that would take a new booking or enquiry, when the
// business can't take them online: it hasn't set up a service and a van or
// bay yet, or its subscription has lapsed (tenant.paused). Either way the
// customer is pointed at the business directly, and never told why.
export function BookingClosed({
  tenant,
  embedded = false,
  heading = "Online booking is closed for now",
}: {
  tenant: Pick<PublicTenant, "id" | "name" | "slug" | "customDomain" | "branding" | "contact" | "paused">;
  embedded?: boolean;
  heading?: string;
}) {
  return (
    <SiteFrame tenant={tenant} embedded={embedded} bookButton={false}>
      <main className="flex flex-1 items-center justify-center px-4 py-16 text-center">
        <div className="grid max-w-sm justify-items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{heading}</h1>
          <p className="text-sm text-neutral-600">Please get in touch with {tenant.name} directly and they&apos;ll book you in.</p>
          <ContactLinks phone={tenant.contact.phone} email={tenant.contact.email} />
        </div>
      </main>
    </SiteFrame>
  );
}
