import { describe, expect, it } from "vitest";
import {
  assignableRoles,
  can,
  canAssignRole,
  canRemoveMember,
  canTransferOwnership,
  isRole,
  PERMISSIONS,
  ROLE_KEYS,
  type Permission,
  type Role,
} from "./access";

const allowed = (role: Role) => (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p)).sort();

describe("access levels", () => {
  it("gives the owner everything", () => {
    for (const p of Object.keys(PERMISSIONS) as Permission[]) expect(can("owner", p)).toBe(true);
  });

  it("keeps the account holder's things for the owner", () => {
    const ownerOnly = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => !can("admin", p)).sort();
    expect(ownerOnly).toEqual(
      ["account.close", "billing", "customers.erase", "data.export", "stripe.connect", "team.remove"].sort(),
    );
  });

  it("lets admins run everything else", () => {
    for (const p of ["settings.edit", "pricing.edit", "staff.edit", "money", "api", "team.invite", "customers.bulk", "photos.delete", "setup", "activity.view", "reviews.reply"] as const) {
      expect(can("admin", p)).toBe(true);
    }
  });

  it("lets managers run the bookings, money included, but not change settings", () => {
    expect(allowed("manager")).toEqual(
      ["bookings.all", "bookings.manage", "customers.view", "diary.view", "jobs.update", "leads.view", "money", "pricing.view", "settings.view"].sort(),
    );
  });

  it("limits employees to their own jobs", () => {
    expect(allowed("employee")).toEqual(["diary.view", "jobs.update"]);
    expect(can("employee", "bookings.all")).toBe(false);
  });

  it("refuses unknown and old roles", () => {
    for (const old of ["staff", "technician", "superuser"]) expect(can(old, "diary.view")).toBe(false);
    expect(can(null, "diary.view")).toBe(false);
    expect(isRole("employee")).toBe(true);
    expect(ROLE_KEYS).toEqual(["owner", "admin", "manager", "employee"]);
  });
});

describe("changing levels", () => {
  it("lets the owner give any level but owner", () => {
    expect(assignableRoles("owner", null)).toEqual(["admin", "manager", "employee"]);
    expect(canAssignRole("owner", "employee", "admin")).toBe(true);
    expect(canAssignRole("owner", "admin", "manager")).toBe(true);
    expect(canAssignRole("owner", "manager", "owner")).toBe(false);
  });

  it("keeps admins below themselves", () => {
    expect(assignableRoles("admin", null)).toEqual(["manager", "employee"]);
    expect(canAssignRole("admin", "employee", "manager")).toBe(true);
    expect(canAssignRole("admin", "manager", "admin")).toBe(false);
    expect(canAssignRole("admin", "admin", "manager")).toBe(false);
    expect(canAssignRole("admin", null, "admin")).toBe(false);
  });

  it("never changes the owner's level", () => {
    expect(assignableRoles("owner", "owner")).toEqual([]);
    expect(assignableRoles("admin", "owner")).toEqual([]);
  });

  it("gives managers and employees no say", () => {
    expect(assignableRoles("manager", null)).toEqual([]);
    expect(assignableRoles("employee", "employee")).toEqual([]);
  });

  it("lets only the owner remove people, never themselves", () => {
    expect(canRemoveMember("owner", "admin")).toBe(true);
    expect(canRemoveMember("owner", "employee")).toBe(true);
    expect(canRemoveMember("owner", "owner")).toBe(false);
    expect(canRemoveMember("admin", "employee")).toBe(false);
  });

  it("hands ownership only from the owner to an admin", () => {
    expect(canTransferOwnership("owner", "admin")).toBe(true);
    expect(canTransferOwnership("owner", "manager")).toBe(false);
    expect(canTransferOwnership("admin", "admin")).toBe(false);
  });
});
