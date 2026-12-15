"use server";

import { headers } from "next/headers";
import { recordBrowserError } from "@leadgen/core/monitoring/errors";
import { visitorIp } from "./limits";
import { TENANT_HEADER } from "./tenant-header";

// A page that crashed in a customer's browser, for the platform's error log
// (lib/browser-errors.ts sends it). Never tells the browser anything back.
export async function reportBrowserErrorAction(report: unknown) {
  const slug = (await headers()).get(TENANT_HEADER);
  await recordBrowserError(report, await visitorIp(), slug);
}
