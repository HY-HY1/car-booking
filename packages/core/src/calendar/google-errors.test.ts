import { describe, expect, it } from "vitest";
import { parseGoogleError } from "./google-errors";

describe("parseGoogleError", () => {
  it("reads an OAuth error", () => {
    expect(parseGoogleError({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, "Bad Request")).toEqual({
      message: "Token has been expired or revoked.",
      reason: "invalid_grant",
      quotaLimit: null,
    });
  });

  it("reads an API error and its reason", () => {
    expect(parseGoogleError({ error: { message: "Not found", errors: [{ reason: "notFound" }] } }, "Not Found")).toEqual({
      message: "Not found",
      reason: "notFound",
      quotaLimit: null,
    });
  });

  it("picks out a zero quota from the details", () => {
    const body = {
      error: {
        message: "Quota exceeded for quota metric 'Requests' and limit 'Requests per minute'",
        details: [
          { "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "RATE_LIMIT_EXCEEDED", metadata: { quota_limit_value: "0", service: "mybusinessaccountmanagement.googleapis.com" } },
        ],
      },
    };
    expect(parseGoogleError(body, "Too Many Requests").quotaLimit).toBe("0");
  });

  it("copes with no body", () => {
    expect(parseGoogleError(null, "Service Unavailable")).toEqual({ message: "Service Unavailable", reason: null, quotaLimit: null });
  });
});
