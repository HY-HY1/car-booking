// Which app answers which request: the one routing table for the project.
// routing/write-vercel-json.mjs writes it into vercel.json (Vercel's config),
// and routing/dev-router.mjs applies it on localhost:3000, so production and
// local development can't drift apart (info/routing.md).
//
// Two Next.js apps share the project, and every request goes to one of them:
//   - the API by path, on any host: the booking app's webhooks and jobs, the admin app's the rest
//   - /booking/… → booking: path mode's booking pages, and old links in
//     subdomain mode (which it redirects to the subdomain)
//   - path mode: everything else → admin (marketing, docs, /app, /admin)
//   - subdomain mode: domain.com, www., app. and admin. → admin; any other
//     host (<slug>.domain.com, a business's own domain) → booking
// Each app then maps the URL onto its own folders in its src/proxy.ts.

/** @typedef {"admin" | "booking"} Service */
/** @typedef {{ source: string, has?: { type: "host", value: string | { suf: string } }[], destination: { service: Service } }} Rewrite */

// The booking app's API routes. Everything else under /api is the admin app's.
const BOOKING_API = ["/api/webhooks/stripe", "/api/webhooks/stripe-accounts", "/api/jobs/(.*)", "/api/health/booking"];

/** @param {Record<string, string | undefined>} env */
export function routingMode(env) {
  // Read as the apps' next.config.ts reads them: spaces and capitals don't
  // matter, blank is "path", anything else is a mistake (a typo must not
  // quietly write a path-mode vercel.json).
  const read = (name) => {
    const value = (env[name] ?? "").trim().toLowerCase() || "path";
    if (value !== "path" && value !== "subdomain") {
      throw new Error(`${name} is ${JSON.stringify(env[name])}: use "path" or "subdomain".`);
    }
    return value;
  };
  const mode = read("ROUTING_MODE");
  const browser = read("NEXT_PUBLIC_ROUTING_MODE");
  if (mode !== browser) {
    throw new Error(
      `ROUTING_MODE and NEXT_PUBLIC_ROUTING_MODE must have the same value, but they're ${JSON.stringify(env.ROUTING_MODE ?? null)} and ${JSON.stringify(env.NEXT_PUBLIC_ROUTING_MODE ?? null)}.`,
    );
  }
  if (mode === "subdomain" && !env.NEXT_PUBLIC_ROOT_DOMAIN) {
    throw new Error("Subdomain routing needs NEXT_PUBLIC_ROOT_DOMAIN (the domain the subdomains hang off).");
  }
  return mode;
}

/** @param {Record<string, string | undefined>} env @returns {Rewrite[]} */
export function rewrites(env) {
  /** @param {Service} service */
  const to = (service) => ({ service });
  const shared = [
    ...BOOKING_API.map((source) => ({ source, destination: to("booking") })),
    { source: "/api/(.*)", destination: to("admin") },
    { source: "/booking/(.*)", destination: to("booking") },
  ];
  /** @param {string | { suf: string }} value */
  const onHost = (value, service) => ({ source: "/(.*)", has: [{ type: /** @type {const} */ ("host"), value }], destination: to(service) });

  if (routingMode(env) === "path") {
    // The platform's own address (the site, any *.vercel.app preview, this
    // machine) → admin. Any other host is a business's own domain → booking.
    const site = new URL(env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").hostname.toLowerCase();
    const platform = [...new Set([site, "localhost", "127.0.0.1"])];
    return [
      ...shared,
      ...platform.map((value) => onHost(value, "admin")),
      onHost({ suf: ".vercel.app" }, "admin"),
      { source: "/(.*)", destination: to("booking") },
    ];
  }

  // Exact hostnames, no port: domain.com, www.domain.com, app.domain.com, admin.domain.com.
  const root = (env.NEXT_PUBLIC_ROOT_DOMAIN ?? "").trim().toLowerCase().replace(/:\d+$/, "");
  const adminHosts = [root, `www.${root}`, `app.${root}`, `admin.${root}`];
  return [...shared, ...adminHosts.map((value) => onHost(value, "admin")), { source: "/(.*)", destination: to("booking") }];
}

// The mode a vercel.json was written for: subdomain mode has an app.<root> host rule.
/** @param {{ rewrites?: Rewrite[] }} vercelJson */
export function modeOf(vercelJson) {
  const appHost = (vercelJson.rewrites ?? []).some((r) =>
    r.has?.some((h) => typeof h.value === "string" && h.value.startsWith("app.")),
  );
  return appHost ? "subdomain" : "path";
}

/** @param {Record<string, string | undefined>} env */
export function vercelConfig(env) {
  return {
    $schema: "https://openapi.vercel.sh/vercel.json",
    // Functions run in Dublin, next to the database (Supabase eu-west-1).
    // Vercel's default, Washington DC, put an Atlantic round trip on every
    // query.
    regions: ["dub1"],
    services: {
      admin: { root: "apps/admin", framework: "nextjs" },
      booking: { root: "apps/booking", framework: "nextjs" },
    },
    rewrites: rewrites(env),
    // Vercel calls these on the deployment's own URL, which reaches the booking
    // app by the API rules. Hobby plans allow daily jobs only, hence emails at
    // 07:00 (every 15 minutes on Pro).
    crons: [
      { path: "/api/jobs/cleanup-photos", schedule: "0 3 * * *" },
      { path: "/api/jobs/retention", schedule: "0 4 * * 1" },
      { path: "/api/jobs/emails", schedule: "0 7 * * *" },
      { path: "/api/jobs/calendar", schedule: "30 5 * * *" },
      { path: "/api/jobs/integrations", schedule: "0 6 * * *" },
    ],
  };
}
