import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// Both apps share the .env.local at the repo root. Not @next/env's
// loadEnvConfig: Next has already called it for this folder, and it returns
// that cached result on any later call, so the root file was never read (dev
// only worked thanks to its fallbacks). loadEnvFile only fills in what isn't
// set, so this folder's own .env.local and the host's variables still win.
try {
  process.loadEnvFile(path.resolve(__dirname, "../../.env.local"));
} catch (error) {
  // No root file on a deployed host: its variables come from the platform.
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

// The browser only sees NEXT_PUBLIC_ROUTING_MODE, so the two must agree or
// server and client would build different URLs (packages/core/src/urls.ts).
// Read as packages/core/src/urls.ts reads them: spaces and capitals don't
// matter, blank is "path", anything else is a mistake. The error shows what
// was found, so a value saved for the wrong Vercel environment is easy to spot.
const modeOf = (name: string) => {
  const raw = process.env[name];
  const value = (raw ?? "").trim().toLowerCase() || "path";
  if (value !== "path" && value !== "subdomain") {
    throw new Error(`${name} is ${JSON.stringify(raw)}: use "path" or "subdomain".`);
  }
  return value;
};
const routingMode = modeOf("ROUTING_MODE");
if (routingMode !== modeOf("NEXT_PUBLIC_ROUTING_MODE")) {
  throw new Error(
    `ROUTING_MODE and NEXT_PUBLIC_ROUTING_MODE must have the same value, but ROUTING_MODE is ${JSON.stringify(process.env.ROUTING_MODE ?? null)} and NEXT_PUBLIC_ROUTING_MODE is ${JSON.stringify(process.env.NEXT_PUBLIC_ROUTING_MODE ?? null)}. Set both for this environment (${process.env.VERCEL_ENV ?? "local"}).`,
  );
}

// vercel.json is written for one mode (npm run routing:vercel). Deploying
// for the other would send requests to the wrong app, so stop instead. Only
// on Vercel: locally the dev router builds its rules from the env itself.
const vercelJson = path.resolve(__dirname, "../../vercel.json");
if (process.env.VERCEL && existsSync(vercelJson)) {
  // Subdomain mode routes app.<root> by host (routing/rules.mjs, modeOf).
  const rules: { has?: { value?: unknown }[] }[] = JSON.parse(readFileSync(vercelJson, "utf8")).rewrites ?? [];
  const appHost = rules.some((r) => r.has?.some((h) => typeof h.value === "string" && h.value.startsWith("app.")));
  const written = appHost ? "subdomain" : "path";
  if (written !== routingMode) {
    throw new Error(`vercel.json is written for ${written} mode but ROUTING_MODE is ${routingMode}: run npm run routing:vercel and commit it.`);
  }
}

// Sent with every page and file. No frame rules: businesses embed the booking
// page on their own websites (the dashboard's preview frames it too).
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
];

const nextConfig: NextConfig = {
  transpilePackages: ["@leadgen/core"],
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  // In path mode this app shares one origin with the admin app, which owns
  // /_next. This app's own files are served under /booking/_next instead, and
  // /booking/* is routed here (routing/rules.mjs → vercel.json). Kept in
  // subdomain mode too, so the build doesn't depend on the mode.
  assetPrefix: "/booking",
  // Requests arrive on localhost:3000 through the dev router, or on
  // *.localhost:3000 in subdomain mode.
  allowedDevOrigins: ["localhost", "*.localhost"],
  experimental: {
    // Customer photos go through server actions. They're shrunk in the
    // browser first (usually under 1 MB); this leaves room for the rest.
    serverActions: { bodySizeLimit: "6mb" },
  },
  turbopack: {
    root: path.resolve(__dirname, "../.."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
