"use server";

import { headers } from "next/headers";
import { recordBrowserError } from "@leadgen/core/monitoring/errors";

// A page that crashed in someone's browser, for the platform's error log
// (lib/browser-errors.ts sends it). Never tells the browser anything back.
// On Vercel, x-forwarded-for is set by Vercel itself, so it can be trusted.
export async function reportBrowserErrorAction(report: unknown) {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  await recordBrowserError(report, ip, null);
}
