import "server-only";
import { createAdminClient } from "../supabase/admin";

// For an outside uptime monitor (each app's /api/health route): is this app
// running, and can it reach the database? One tiny read, given 5 seconds.
// Says nothing more than up or down, as anyone can ask.
export async function healthCheck(app: "admin" | "booking"): Promise<Response> {
  const started = Date.now();
  let database = false;
  try {
    const { error } = await createAdminClient().from("tenants").select("id").limit(1).abortSignal(AbortSignal.timeout(5000));
    database = !error;
    if (error) console.error("[health] database check failed", error.message);
  } catch (error) {
    console.error("[health] database check failed", error);
  }
  return Response.json(
    { ok: database, app, database: database ? "up" : "down", ms: Date.now() - started },
    { status: database ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
