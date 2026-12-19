import "server-only";
import { randomBytes } from "node:crypto";
import { createAdminClient } from "../supabase/admin";
import type { Role } from "./access";
import { TEMPORARY_PASSWORD } from "../account/password-change";

// The logins that can open a business (Team → Logins & access). Written
// with the secret key: callers check what the signed-in user may do for
// `tenantId` first (canAssignRole, canRemoveMember, canTransferOwnership). A login is a person's own account, so removing them
// from one business never deletes the account or touches other businesses.

export type TeamMember = {
  userId: string;
  email: string;
  name: string | null;
  role: Role;
  joinedAt: string;
  lastSignInAt: string | null;
  // The staff entry they work as: their jobs are the ones assigned to it.
  staffId: string | null;
};

export async function listTeam(tenantId: string): Promise<TeamMember[]> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("tenant_members")
    .select("user_id, role, created_at")
    .eq("tenant_id", tenantId)
    .order("created_at");
  if (error) throw error;
  const links = await db.from("staff").select("id, user_id").eq("tenant_id", tenantId).not("user_id", "is", null);
  if (links.error) throw links.error;
  const staffOf = new Map(links.data.map((s) => [s.user_id as string, s.id as string]));

  return Promise.all(
    data.map(async (m) => {
      const { data: found } = await db.auth.admin.getUserById(m.user_id);
      const user = found?.user;
      const meta = (user?.user_metadata ?? {}) as { full_name?: string };
      return {
        userId: m.user_id,
        email: user?.email ?? "(deleted account)",
        name: meta.full_name ?? null,
        role: m.role as Role,
        joinedAt: m.created_at,
        lastSignInAt: user?.last_sign_in_at ?? null,
        staffId: staffOf.get(m.user_id) ?? null,
      };
    }),
  );
}

async function findUserIdByEmail(email: string) {
  const db = createAdminClient();
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit.id;
    if (data.users.length < 1000) return null;
  }
}

export type AddResult =
  | { ok: true; email: string; tempPassword: string | null }
  | { ok: false; message: string };

// Someone who already has an account (for this or another business) keeps
// their password and just gets access. Anyone else gets a new account with a
// temporary password, shown once to the owner to pass on.
export async function addTeamMember(
  tenantId: string,
  invitedBy: string,
  input: { email: string; name: string | null; role: Role },
): Promise<AddResult> {
  const db = createAdminClient();
  let userId = await findUserIdByEmail(input.email);
  let tempPassword: string | null = null;

  if (userId) {
    const existing = await db
      .from("tenant_members")
      .select("role")
      .eq("tenant_id", tenantId)
      .eq("user_id", userId)
      .maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) return { ok: false, message: "They already have access. Change their level in the list instead." };
  } else {
    tempPassword = randomBytes(12).toString("base64url");
    const { data, error } = await db.auth.admin.createUser({
      email: input.email,
      password: tempPassword,
      email_confirm: true,
      app_metadata: TEMPORARY_PASSWORD,
      user_metadata: input.name ? { full_name: input.name } : {},
    });
    if (error) throw error;
    userId = data.user.id;
  }

  const { error } = await db
    .from("tenant_members")
    .insert({ tenant_id: tenantId, user_id: userId, role: input.role, invited_by: invitedBy });
  if (error) {
    // Don't leave a brand-new account with no business behind.
    if (tempPassword) await db.auth.admin.deleteUser(userId);
    throw error;
  }
  return { ok: true, email: input.email, tempPassword };
}

export async function memberRole(tenantId: string, userId: string): Promise<Role | null> {
  const { data, error } = await createAdminClient()
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data?.role as Role | undefined) ?? null;
}

// The caller has checked canAssignRole: never "owner" (see transferOwnership).
export async function changeTeamRole(tenantId: string, userId: string, role: Exclude<Role, "owner">) {
  const { data, error } = await createAdminClient()
    .from("tenant_members")
    .update({ role })
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .neq("role", "owner")
    .select("user_id");
  if (error) throw error;
  if (!data.length) return { ok: false as const, message: "They don't have access any more." };
  return { ok: true as const };
}

// The caller has checked canRemoveMember: never the owner.
export async function removeTeamMember(tenantId: string, userId: string) {
  const db = createAdminClient();
  const { error } = await db
    .from("tenant_members")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .neq("role", "owner");
  if (error) throw error;
  // Their staff entry stays, for the records, but no longer opens anything.
  const unlinked = await db.from("staff").update({ user_id: null }).eq("tenant_id", tenantId).eq("user_id", userId);
  if (unlinked.error) throw unlinked.error;
  // Signed-in sessions stop working on their next page load: every page
  // checks membership.
  return { ok: true as const };
}

// Hands the business to someone already on it; the old owner becomes an
// admin. One database statement, so it always has exactly one owner.
export async function transferOwnership(tenantId: string, userId: string) {
  const { data, error } = await createAdminClient().rpc("transfer_tenant_ownership", {
    p_tenant: tenantId,
    p_new_owner: userId,
  });
  if (error) throw error;
  if (!data) return { ok: false as const, message: "They don't have access any more." };
  return { ok: true as const };
}

// Which staff entry a login works as (null: none). One login per entry and
// one entry per login, both within this business.
export async function linkStaff(tenantId: string, userId: string, staffId: string | null) {
  const db = createAdminClient();
  if (staffId) {
    const target = await db.from("staff").select("id, user_id").eq("tenant_id", tenantId).eq("id", staffId).maybeSingle();
    if (target.error) throw target.error;
    if (!target.data) return { ok: false as const, message: "That staff entry wasn't found." };
    if (target.data.user_id && target.data.user_id !== userId) {
      return { ok: false as const, message: "Someone else's login is already linked to that staff entry." };
    }
  }
  const cleared = await db.from("staff").update({ user_id: null }).eq("tenant_id", tenantId).eq("user_id", userId);
  if (cleared.error) throw cleared.error;
  if (staffId) {
    const set = await db.from("staff").update({ user_id: userId }).eq("tenant_id", tenantId).eq("id", staffId);
    if (set.error) throw set.error;
  }
  return { ok: true as const };
}
