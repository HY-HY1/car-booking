import { z } from "zod";

// Access levels for the people who log in to a business. Every dashboard page
// and action asks can(role, permission); the database enforces the same
// lines where it can (supabase/migrations/20261219120000_access_levels.sql).
// No database access, so client components and tests can use it.
//
//   owner     the account holder, one per business: everything, and the only
//             one who can close the account, handle billing with ASCND, say
//             where payouts go, erase a customer, export all the business's
//             data, remove a login or make someone an admin
//   admin     everything else: settings, prices, money, API keys, adding
//             people as managers or employees
//   manager   runs the bookings: diary, bookings, customers, leads and
//             money; can see settings and prices but not change them
//   employee  their own jobs: the ones assigned to the staff entry linked to
//             their login, which they mark done and add notes and photos to

export const ROLES = {
  owner: {
    label: "Owner",
    detail: "The account holder. Everything, including billing, where payouts go, removing people and closing the account.",
  },
  admin: {
    label: "Admin",
    detail: "Everything else: settings, prices, payments, API keys and giving people access. Can't delete the big things or change where money is paid out.",
  },
  manager: {
    label: "Manager",
    detail: "Runs the bookings: the diary, bookings, customers, enquiries, payments and refunds. Can see settings and prices but not change them.",
  },
  employee: {
    label: "Employee",
    detail: "Sees only their own jobs, and marks them done with notes and photos. No customer list, money or settings.",
  },
} as const;

export type Role = keyof typeof ROLES;
export const ROLE_KEYS = Object.keys(ROLES) as Role[];
export const roleSchema = z.enum(ROLE_KEYS as [Role, ...Role[]], "Pick an access level.");

const ALL: Role[] = ["owner", "admin", "manager", "employee"];
const OFFICE: Role[] = ["owner", "admin", "manager"];
const ADMIN: Role[] = ["owner", "admin"];
const OWNER: Role[] = ["owner"];

export const PERMISSIONS = {
  // The diary and bookings (an employee's own jobs only), and marking jobs
  // done, with notes and photos.
  "diary.view": ALL,
  "jobs.update": ALL,
  // Every job, not just the ones assigned to you.
  "bookings.all": OFFICE,
  // Approving, declining, cancelling, editing and adding bookings.
  "bookings.manage": OFFICE,
  "customers.view": OFFICE,
  "leads.view": OFFICE,
  "pricing.view": OFFICE,
  "settings.view": OFFICE,
  // Income, the Payments pages, payment links and refunds.
  money: OFFICE,
  // The whole customer list in and out, one customer's data, merging two.
  "customers.bulk": ADMIN,
  "photos.delete": ADMIN,
  "pricing.edit": ADMIN,
  "settings.edit": ADMIN,
  "staff.edit": ADMIN,
  // Replying to Google reviews in public, as the business.
  "reviews.reply": ADMIN,
  // Who changed what, across the whole business.
  "activity.view": ADMIN,
  setup: ADMIN,
  api: ADMIN,
  // Giving people access, and moving them between Manager and Employee
  // (canAssignRole has the rest).
  "team.invite": ADMIN,
  // Taking a login off the business.
  "team.remove": OWNER,
  // Erasing a customer and everything about them, for good.
  "customers.erase": OWNER,
  billing: OWNER,
  // Where payouts go.
  "stripe.connect": OWNER,
  // The whole business's data in one file, and closing the account.
  "data.export": OWNER,
  "account.close": OWNER,
} as const satisfies Record<string, Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && value in ROLES;
}

export function can(role: Role | string | null | undefined, permission: Permission) {
  return isRole(role) && (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

// The levels `actor` may give someone who is now `current` (null: someone
// new). Owner is never given this way: the owner hands it over
// (canTransferOwnership). Nobody changes the owner's level, and admins work
// only below themselves.
export function assignableRoles(actor: Role | string | null | undefined, current: Role | null): Role[] {
  if (current === "owner") return [];
  if (actor === "owner") return ["admin", "manager", "employee"];
  if (actor === "admin" && current !== "admin") return ["manager", "employee"];
  return [];
}

export function canAssignRole(actor: Role | string | null | undefined, current: Role | null, next: Role) {
  return assignableRoles(actor, current).includes(next);
}

// Only the owner takes someone off, and never themselves: the business keeps
// its owner.
export function canRemoveMember(actor: Role | string | null | undefined, target: Role) {
  return actor === "owner" && target !== "owner";
}

// The owner hands the business to an admin, and becomes an admin.
export function canTransferOwnership(actor: Role | string | null | undefined, target: Role) {
  return actor === "owner" && target === "admin";
}

// What each level can do, for the Team page.
export const ROLE_SUMMARY: { label: string; permission: Permission }[] = [
  { label: "Their own jobs: mark done, notes and photos", permission: "jobs.update" },
  { label: "Every job in the diary", permission: "bookings.all" },
  { label: "Add, approve, change and cancel bookings", permission: "bookings.manage" },
  { label: "Customers and enquiries", permission: "customers.view" },
  { label: "Payments, income and refunds", permission: "money" },
  { label: "Change prices and settings", permission: "settings.edit" },
  { label: "Customer export and import", permission: "customers.bulk" },
  { label: "API keys and integrations", permission: "api" },
  { label: "Give people access", permission: "team.invite" },
  { label: "Remove people", permission: "team.remove" },
  { label: "Erase a customer for good", permission: "customers.erase" },
  { label: "Where payouts go", permission: "stripe.connect" },
  { label: "Billing and closing the account", permission: "billing" },
];
