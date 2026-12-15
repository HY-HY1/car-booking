import type { Instrumentation } from "next";

// Next calls these for this app (customers' booking pages, payment webhooks and the scheduled jobs). Every page, server action and
// route that throws is recorded in the platform's error log
// (packages/core/src/monitoring/errors.ts), which emails the first of each.

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { setAppName } = await import("@leadgen/core/monitoring/errors");
  setAppName("booking");
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportError } = await import("@leadgen/core/monitoring/errors");
  // The business, from the header the proxy set (src/proxy.ts).
  const slug = request.headers["x-tenant-slug"];
  const tenantSlug = typeof slug === "string" ? slug : null;
  await reportError(error, {
    source: "server",
    // The route's pattern (/app/[tenant]/diary), never the address: a query
    // string can hold a token.
    location: `${context.routeType} ${context.routePath}`,
    tenantSlug,
    method: request.method,
  });
};
