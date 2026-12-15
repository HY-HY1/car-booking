import { connection } from "next/server";
import { healthCheck } from "@leadgen/core/monitoring/health";

// GET /api/health/booking, on any host (routing/rules.mjs sends it here): the
// booking pages' app is up and can reach the database. For an uptime
// monitor; 503 if not. The admin app answers /api/health.
export async function GET() {
  // Checked on every request, never built ahead or cached.
  await connection();
  return healthCheck("booking");
}
