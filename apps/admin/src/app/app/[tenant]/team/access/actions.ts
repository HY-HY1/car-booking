"use server";

import { refresh } from "next/cache";
import { loginEmail, logActivity } from "@/lib/activity";
import { z } from "zod";
import {
  canAssignRole,
  canRemoveMember,
  canTransferOwnership,
  ROLES,
  roleSchema,
} from "@leadgen/core/team/access";
import {
  addTeamMember,
  changeTeamRole,
  linkStaff,
  memberRole,
  removeTeamMember,
  transferOwnership,
} from "@leadgen/core/team/members";
import { requireTenant } from "@/lib/auth";

// Team → Logins & access: who can log in to this business and at what level.
// The owner and admins give access (admins only as manager or employee);
// only the owner removes people or hands over the business. The business is
// always the one from the URL's membership check; user ids from the form are
// only ever matched within it.

export type AddMemberState = {
  errors?: Record<string, string | undefined>;
  message?: string;
  added?: { email: string; tempPassword: string | null };
};

const addSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter their email address.")),
  name: z.string().trim().max(100, "Keep the name under 100 characters."),
  role: roleSchema,
});

export async function addMemberAction(slug: string, _prev: AddMemberState, formData: FormData): Promise<AddMemberState> {
  const { tenant, can, user, role: myRole } = await requireTenant(slug);
  if (!can("team.invite")) return { message: "Your access level doesn't include adding logins." };

  const parsed = addSchema.safeParse({
    email: formData.get("email") ?? "",
    name: formData.get("name") ?? "",
    role: formData.get("role") ?? "",
  });
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
    return { errors };
  }
  if (!canAssignRole(myRole, null, parsed.data.role)) return { errors: { role: "You can't give that level." } };

  try {
    const result = await addTeamMember(tenant.id, user.id, { ...parsed.data, name: parsed.data.name || null });
    if (!result.ok) return { errors: { email: result.message } };
    await logActivity(tenant.id, "team.login_added", `Added a login for ${result.email} as ${ROLES[parsed.data.role].label}`);
    refresh();
    return { added: { email: result.email, tempPassword: result.tempPassword } };
  } catch (error) {
    console.error("Adding a team login failed", error);
    return { message: "Couldn't add them. Try again." };
  }
}

export async function changeRoleAction(slug: string, userId: string, role: string): Promise<{ message?: string }> {
  const { tenant, role: myRole } = await requireTenant(slug);
  const parsedRole = roleSchema.safeParse(role);
  if (!parsedRole.success || !z.uuid().safeParse(userId).success) return { message: "That isn't a change we can make." };
  const next = parsedRole.data;
  try {
    const current = await memberRole(tenant.id, userId);
    if (!current) return { message: "They don't have access any more." };
    if (next === "owner" || !canAssignRole(myRole, current, next)) {
      return { message: "Your access level doesn't include that change." };
    }
    const result = await changeTeamRole(tenant.id, userId, next);
    if (!result.ok) return { message: result.message };
  } catch (error) {
    console.error("Changing a team role failed", error);
    return { message: "Couldn't change it. Try again." };
  }
  await logActivity(tenant.id, "team.login_changed", `Changed ${await loginEmail(userId)} to ${ROLES[next].label}`);
  refresh();
  return {};
}

export async function removeMemberAction(slug: string, userId: string): Promise<{ message?: string }> {
  const { tenant, role: myRole } = await requireTenant(slug);
  if (!z.uuid().safeParse(userId).success) return {};
  // Looked up first: the login may not exist afterwards.
  const who = await loginEmail(userId);
  try {
    const current = await memberRole(tenant.id, userId);
    if (!current) return {};
    if (!canRemoveMember(myRole, current)) {
      return { message: current === "owner" ? "The owner can't be removed. Hand over the business first." : "Only the owner can remove people." };
    }
    const result = await removeTeamMember(tenant.id, userId);
    if (!result.ok) return { message: "Couldn't remove them. Try again." };
  } catch (error) {
    console.error("Removing a team login failed", error);
    return { message: "Couldn't remove them. Try again." };
  }
  await logActivity(tenant.id, "team.login_removed", `Removed the login for ${who}`);
  refresh();
  return {};
}

// The owner hands the business to an admin and becomes an admin.
export async function transferOwnershipAction(slug: string, userId: string): Promise<{ message?: string }> {
  const { tenant, role: myRole } = await requireTenant(slug);
  if (!z.uuid().safeParse(userId).success) return { message: "That isn't a change we can make." };
  try {
    const current = await memberRole(tenant.id, userId);
    if (!current) return { message: "They don't have access any more." };
    if (!canTransferOwnership(myRole, current)) return { message: "Only the owner can hand over the business, and only to an admin." };
    const result = await transferOwnership(tenant.id, userId);
    if (!result.ok) return { message: result.message };
  } catch (error) {
    console.error("Handing over ownership failed", error);
    return { message: "Couldn't hand it over. Try again." };
  }
  await logActivity(tenant.id, "team.owner_changed", `Made ${await loginEmail(userId)} the owner`);
  refresh();
  return {};
}

// Which staff entry a login works as: an employee sees the jobs assigned to it.
export async function linkStaffAction(slug: string, userId: string, staffId: string): Promise<{ message?: string }> {
  const { tenant, can } = await requireTenant(slug);
  if (!can("team.invite")) return { message: "Your access level doesn't include this." };
  if (!z.uuid().safeParse(userId).success || (staffId && !z.uuid().safeParse(staffId).success)) {
    return { message: "That isn't a change we can make." };
  }
  try {
    if (!(await memberRole(tenant.id, userId))) return { message: "They don't have access any more." };
    const result = await linkStaff(tenant.id, userId, staffId || null);
    if (!result.ok) return { message: result.message };
  } catch (error) {
    console.error("Linking a login to staff failed", error);
    return { message: "Couldn't save it. Try again." };
  }
  await logActivity(tenant.id, "team.login_changed", `Changed which staff entry ${await loginEmail(userId)} works as`);
  refresh();
  return {};
}
