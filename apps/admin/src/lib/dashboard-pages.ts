import { can, type Permission, type Role } from "@leadgen/core/team/access";

// Every page the dashboard search can jump to. Client-safe (no server imports)
// because the search box filters these in the browser as you type. Pages an
// access level can't open aren't offered to it.

export type DashboardPage = {
  label: string;
  // Appended to /dashboard/[tenant].
  href: string;
  // Extra words that should find it.
  keywords?: string;
  permission?: Permission;
};

export const DASHBOARD_PAGES: DashboardPage[] = [
  { label: "Overview", href: "", keywords: "dashboard home stats income" },
  { label: "Diary", href: "/diary", keywords: "calendar schedule jobs time off" },
  { label: "Bookings", href: "/bookings", keywords: "jobs deposits", permission: "diary.view" },
  { label: "Leads", href: "/leads", keywords: "quotes enquiries", permission: "leads.view" },
  { label: "Pricing", href: "/pricing", keywords: "services prices packages extras", permission: "pricing.view" },
  { label: "Coverage area", href: "/coverage", keywords: "postcode travel radius", permission: "settings.view" },
  { label: "Team", href: "/team", keywords: "staff technicians employees", permission: "settings.view" },
  { label: "Customers", href: "/customers", keywords: "clients", permission: "customers.view" },
  { label: "Reviews", href: "/reviews", keywords: "google reviews rating stars reply", permission: "customers.view" },
  { label: "Add customer", href: "/customers/new", keywords: "new customer", permission: "customers.view" },
  { label: "Import customers", href: "/customers/import", keywords: "csv spreadsheet upload", permission: "customers.bulk" },
  { label: "Campaigns", href: "/customers/campaigns", keywords: "marketing email newsletter send", permission: "settings.edit" },
  { label: "Discount codes", href: "/pricing/promos", keywords: "promo voucher discount offer", permission: "pricing.view" },
  { label: "Payments", href: "/payments", keywords: "income stripe refunds", permission: "money" },
  { label: "Payment links", href: "/payments/links", keywords: "pay link invoice", permission: "money" },
  { label: "Your account", href: "/settings/account", keywords: "profile name email password sign out devices two factor 2fa authenticator security" },
  { label: "Business details", href: "/settings", keywords: "settings general business name contact phone vat time zone trade", permission: "settings.view" },
  { label: "Booking page", href: "/booking-page", keywords: "branding logo colour cover domain embed website button about photos gallery videos faq questions seo search sharing favicon icon testimonials", permission: "settings.view" },
  { label: "Hours & rules", href: "/settings/booking", keywords: "booking settings hours availability van unit approval photos questions cancellation policy", permission: "settings.view" },
  { label: "AI assistant (coming soon)", href: "/settings/assistant", keywords: "ai agent follow up hand off tone", permission: "settings.view" },
  { label: "Payment settings", href: "/settings/payments", keywords: "stripe deposit refund payouts", permission: "settings.view" },
  { label: "Notifications", href: "/settings/notifications", keywords: "email sms reminder confirmation review alerts templates", permission: "settings.view" },
  { label: "Privacy & data", href: "/settings/privacy", keywords: "gdpr data export erase retention consent delete account", permission: "settings.view" },
  { label: "Activity log", href: "/settings/activity", keywords: "audit history who changed what", permission: "activity.view" },
  { label: "Billing", href: "/settings/billing", keywords: "subscription plan invoices card", permission: "billing" },
  { label: "Logins & access", href: "/team/access", keywords: "team staff users access levels roles invite permissions", permission: "settings.view" },
  { label: "Integrations", href: "/settings/integrations", keywords: "api key integration website sync developer catalog google calendar business reviews facebook instagram meta lead forms ads webhooks zapier", permission: "settings.edit" },
  { label: "Setup", href: "/setup", keywords: "get set up checklist embed website code booking link", permission: "setup" },
];

export function matchPages(q: string, role: Role) {
  const term = q.trim().toLowerCase();
  if (!term) return [];
  return DASHBOARD_PAGES.filter(
    (p) => (!p.permission || can(role, p.permission)) && `${p.label} ${p.keywords ?? ""}`.toLowerCase().includes(term),
  ).slice(0, 5);
}
