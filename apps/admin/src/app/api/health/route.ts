import { connection } from "next/server";
import { healthCheck } from "@leadgen/core/monitoring/health";

// GET /api/health on app.<root> (or the site in path mode): the dashboard
// app is up and can reach the database. For an uptime monitor; 503 if not.
export async function GET() {
  // Checked on every request, never built ahead or cached.
  await connection();
  return healthCheck("admin");
}
