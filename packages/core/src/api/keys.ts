import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "../supabase/admin";
import { hasAccess } from "../billing/rules";
import { generateApiKey, hashApiKey } from "./key-format";
import { cleanScopes } from "./scopes";
import type { Scope } from "./types";

// Creating, listing, revoking and checking a business's API keys. Callers
// check the user is the business's owner first; these use the secret key.

const HOUR_MS = 60 * 60 * 1000;

export type ApiKeyRow = {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  scopes: Scope[];
};

// Takes the caller's client: the dashboard lists keys through the signed-in
// owner's session, so RLS checks it too and no secret-key client is made
// while a page renders.
export async function listApiKeys(db: SupabaseClient, tenantId: string): Promise<ApiKeyRow[]> {
  const { data, error } = await db
    .from("api_keys")
    .select("id, name, prefix, created_at, last_used_at, revoked_at, scopes")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data.map((k) => ({ ...k, scopes: cleanScopes(k.scopes ?? []) }));
}

// Returns the key itself. It isn't stored, so this is the only time it exists.
export async function createApiKey(tenantId: string, name: string, createdBy: string, scopes: Scope[]) {
  const { key, hash, prefix } = generateApiKey();
  const { error } = await createAdminClient()
    .from("api_keys")
    .insert({ tenant_id: tenantId, name, prefix, key_hash: hash, created_by: createdBy, scopes: cleanScopes(scopes) });
  if (error) throw error;
  return key;
}

export async function revokeApiKey(tenantId: string, id: string) {
  const { error } = await createAdminClient()
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .is("revoked_at", null);
  if (error) throw error;
}

// `active`: the business's subscription is current (billing/rules.ts
// hasAccess). A lapsed one's keys are refused, as its dashboard is locked.
export type KeyHolder = { keyId: string; keyName: string; tenantId: string; scopes: Scope[]; active: boolean };

// The business a key belongs to and what it may do, or null for an unknown
// or revoked key. Notes when it was last used, at most once an hour so
// polling doesn't mean a write on every request.
export async function holderOfApiKey(key: string): Promise<KeyHolder | null> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("api_keys")
    .select("id, name, tenant_id, last_used_at, scopes, tenant:tenants(subscription_status)")
    .eq("key_hash", hashApiKey(key))
    .is("revoked_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  if (!data.last_used_at || Date.now() - Date.parse(data.last_used_at) > HOUR_MS) {
    const { error: touchError } = await db
      .from("api_keys")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", data.id);
    if (touchError) console.error("Couldn't record API key use", touchError);
  }
  const tenant = (Array.isArray(data.tenant) ? data.tenant[0] : data.tenant) as { subscription_status: string | null } | null;
  return {
    keyId: data.id,
    keyName: data.name,
    tenantId: data.tenant_id,
    scopes: cleanScopes(data.scopes ?? []),
    active: Boolean(tenant) && hasAccess(tenant!.subscription_status),
  };
}
