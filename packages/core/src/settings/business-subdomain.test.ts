import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { businessSubdomain } = await import("./domains-server");

// Which address is given to Vercel for a business's booking pages.
describe("businessSubdomain", () => {
  afterEach(() => vi.unstubAllEnvs());

  const mode = (mode: string, root: string) => {
    vi.stubEnv("NEXT_PUBLIC_ROUTING_MODE", mode);
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", root);
  };

  it("is <slug>.<root> in subdomain mode on a real domain", () => {
    mode("subdomain", "ascnddetailing.co.uk");
    expect(businessSubdomain("adams-detailing")).toBe("adams-detailing.ascnddetailing.co.uk");
  });

  it("leaves out a port", () => {
    mode("subdomain", "example.co.uk:443");
    expect(businessSubdomain("shine")).toBe("shine.example.co.uk");
  });

  it("is nothing locally or in path mode", () => {
    mode("subdomain", "localhost:3000");
    expect(businessSubdomain("shine")).toBeNull();
    mode("path", "car-booking.vercel.app");
    expect(businessSubdomain("shine")).toBeNull();
  });
});
