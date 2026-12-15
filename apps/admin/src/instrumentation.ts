import type { Instrumentation } from "next";

// Next calls these for this app (the dashboard, sign-up, super-admin and the public API). Every page, server action and
// route that throws is recorded in the platform's error log
// (packages/core/src/monitoring/errors.ts), which emails the first of each.

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { setAppName } = await import("@leadgen/core/monitoring/errors");
  setAppName("admin");
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportError } = await import("@leadgen/core/monitoring/errors");
  await reportError(error, {
    source: "server",
    // The route's pattern (/app/[tenant]/diary), never the address: a query
    // string can hold a token.
    location: `${context.routeType} ${context.routePath}`,
    tenantSlug: tenantFromPath(context.routePath, request.path),
    method: request.method,
  });
};

// The business a dashboard route was for: /app/<slug>/… (the slug is in the
// address, not personal data). Null anywhere else.
function tenantFromPath(routePath: string, path: string) {
  if (!routePath.startsWith("/app/[tenant]")) return null;
  const slug = path.split("?")[0].split("/")[2];
  return slug && /^[a-z0-9-]{1,60}$/.test(slug) ? slug : null;
}
