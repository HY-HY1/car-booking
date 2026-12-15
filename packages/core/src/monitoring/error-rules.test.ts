import { describe, expect, it } from "vitest";
import { cleanPath, errorFacts, fingerprintKey, isBrowserNoise, isControlFlow } from "./error-rules";

describe("errorFacts", () => {
  it("keeps the name, message, stack and digest", () => {
    const e = Object.assign(new TypeError("x is undefined"), { digest: "123" });
    const f = errorFacts(e);
    expect(f).toMatchObject({ name: "TypeError", message: "x is undefined", digest: "123" });
    expect(f.stack).toContain("TypeError");
  });

  it("takes email addresses out", () => {
    expect(errorFacts(new Error("duplicate key (email)=(sam@example.co.uk)")).message).toBe("duplicate key (email)=([email])");
  });

  it("copes with things that aren't errors", () => {
    expect(errorFacts("boom")).toMatchObject({ name: "string", message: "boom", stack: null, digest: null });
    expect(errorFacts({ code: "PGRST116" }).message).toBe('{"code":"PGRST116"}');
    expect(errorFacts({ name: "AuthError", message: "expired" })).toMatchObject({ name: "AuthError", message: "expired" });
  });

  it("trims long messages", () => {
    expect(errorFacts(new Error("x".repeat(5000))).message).toHaveLength(1000);
  });
});

describe("isControlFlow", () => {
  it("ignores Next's redirects, 404s and rendering switches", () => {
    expect(isControlFlow({ message: "NEXT_REDIRECT", digest: "NEXT_REDIRECT;replace;/app;307;" })).toBe(true);
    expect(isControlFlow({ message: "x", digest: "NEXT_HTTP_ERROR_FALLBACK;404" })).toBe(true);
    expect(isControlFlow({ message: "x", digest: "DYNAMIC_SERVER_USAGE" })).toBe(true);
    expect(isControlFlow({ message: "Cannot read properties of null", digest: "2961523547" })).toBe(false);
  });
});

describe("isBrowserNoise", () => {
  it("ignores other sites' scripts, extensions and old tabs after a deploy", () => {
    expect(isBrowserNoise("Script error.")).toBe(true);
    expect(isBrowserNoise("ResizeObserver loop completed with undelivered notifications.")).toBe(true);
    expect(isBrowserNoise("Loading chunk 482 failed.")).toBe(true);
    expect(isBrowserNoise("Failed to fetch dynamically imported module: https://x/_next/a.js")).toBe(true);
    expect(isBrowserNoise("Cannot read properties of undefined (reading 'price')")).toBe(false);
  });
});

describe("cleanPath", () => {
  it("drops the query and anything that looks like an id or token", () => {
    expect(cleanPath("/quote?service=full-valet")).toBe("/quote");
    expect(cleanPath("/manage/3f1c2a9e-1b2c-4d5e-8f90-123456789abc.k2J9xQ#top")).toBe("/manage/:id");
    expect(cleanPath("/confirmed/3f1c2a9e-1b2c-4d5e-8f90-123456789abc")).toBe("/confirmed/:id");
    expect(cleanPath("/app/ascnd/diary")).toBe("/app/ascnd/diary");
    expect(cleanPath("/services/full-valet-and-polish")).toBe("/services/full-valet-and-polish");
  });
});

describe("fingerprintKey", () => {
  const key = (message: string, location = "/quote") => fingerprintKey("booking", "server", { name: "Error", message }, location);

  it("groups the same failure for different bookings", () => {
    expect(key("No booking 3f1c2a9e-1b2c-4d5e-8f90-123456789abc")).toBe(key("No booking 9a9a9a9a-1b2c-4d5e-8f90-000000000000"));
    expect(key("Timed out after 5000ms")).toBe(key("Timed out after 3000ms"));
  });

  it("keeps different failures apart", () => {
    expect(key("Timed out")).not.toBe(key("Not found"));
    expect(key("Timed out", "/quote")).not.toBe(key("Timed out", "/manage/[token]"));
  });
});
