import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { emailCheckPending } from "@leadgen/core/account/email-check";
import { awaitingSecondFactor } from "@leadgen/core/account/rules";
import { hasAccess } from "@leadgen/core/billing/rules";
import { can, type Permission, type Role } from "@leadgen/core/team/access";
import { createClient } from "@/lib/supabase/server";
import { appUrl, loginUrl, secondFactorUrl } from "@/lib/urls";

// Data access layer for the owner dashboard. Every dashboard page goes
// through these helpers; RLS enforces the same rules again in the database.

export type TenantRole = Role;
export type Tenant = { id: string; name: string; slug: string; subscription_status: string | null };
export type Membership = { role: TenantRole; tenant: Tenant };
// emailUnchecked: signed up but hasn't pressed the link in our email yet
// (account/email-check.ts). From the session, so it can be out of date until
// the session refreshes; /verify-email reads it fresh.
export type CurrentUser = { id: string; email: string | null; emailUnchecked: boolean };

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) return null;
  return {
    id: data.claims.sub,
    email: typeof data.claims.email === "string" ? data.claims.email : null,
    emailUnchecked: emailCheckPending(data.claims.app_metadata),
  };
});

export async function requireUser(next = appUrl()) {
  const user = await getCurrentUser();
  if (!user) redirect(loginUrl(next));
  if (await needsSecondFactor()) redirect(secondFactorUrl(next));
  return user;
}

// Password entered, code not yet. Read from the session cookie, so it's quick
// but only good for sending people to the right page: what actually stops them
// is the database, which refuses their reads (20261110120000_account_security.sql).
export const needsSecondFactor = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return awaitingSecondFactor(data);
});

// The same question asked of Supabase itself, for the few places that go on to
// use the secret key without the database checking anything first.
export const secondFactorConfirmed = cache(async () => {
  const state = await twoFactorState();
  return state !== null && (!state.enrolled || state.confirmed);
});

// Whether the signed-in login has an authenticator set up, and whether this
// session has used it. Read fresh from Supabase. Null when not signed in.
export const twoFactorState = cache(async () => {
  const supabase = await createClient();
  const [{ data: claims }, { data: fresh }] = await Promise.all([supabase.auth.getClaims(), supabase.auth.getUser()]);
  if (!claims?.claims || !fresh.user) return null;
  return {
    enrolled: fresh.user.factors?.some((f) => f.status === "verified") ?? false,
    confirmed: claims.claims.aal === "aal2",
  };
});

// The tenants the signed-in user belongs to, oldest membership first.
export const getMemberships = cache(async (): Promise<Membership[]> => {
  const user = await getCurrentUser();
  if (!user) return [];

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tenant_members")
    .select("role, tenant:tenants(id, name, slug, subscription_status)")
    .eq("user_id", user.id)
    .order("created_at");

  if (error) throw error;
  return data as unknown as Membership[];
});

// Resolves the tenant for a dashboard URL. Signed-out users go to login;
// users who aren't members get a 404, so tenant slugs aren't confirmed. A
// business that signed up but hasn't started its trial, or whose subscription
// has ended, is sent to the billing page instead. Businesses that aren't
// billed through the app (no status) are never sent.
export async function requireTenant(slug: string) {
  const user = await requireUser(appUrl(`/${slug}`));
  const membership = (await getMemberships()).find(
    (m) => m.tenant.slug === slug,
  );
  if (!membership) notFound();
  if (!hasAccess(membership.tenant.subscription_status)) {
    redirect(appUrl(`/signup/billing?tenant=${encodeURIComponent(slug)}`));
  }
  // Card added, email not yet confirmed: the dashboard waits for that.
  if (user.emailUnchecked) redirect(appUrl(`/verify-email?next=${encodeURIComponent(appUrl(`/${slug}`))}`));
  const role = membership.role;
  // What this person's access level allows (team/access.ts).
  return { user, ...membership, can: (permission: Permission) => can(role, permission) };
}

// For pages and actions an access level may not include: anyone without the
// permission is sent to a page that says so.
export async function requireAccess(slug: string, permission: Permission) {
  const result = await requireTenant(slug);
  if (!result.can(permission)) redirect(appUrl(`/${encodeURIComponent(slug)}/no-access`));
  return result;
}

// The staff entry the signed-in person works as in this business, if any:
// for someone who sees only their own jobs (no "bookings.all"), those are the
// jobs assigned to it.
export const getMyStaffId = cache(async (tenantId: string, userId: string): Promise<string | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("staff")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
});
