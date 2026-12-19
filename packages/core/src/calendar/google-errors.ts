// Reading the error bodies Google's OAuth and REST APIs send back. No
// network or secrets here, so it can be tested on its own.

type ErrorBody = {
  error?:
    | string
    | {
        message?: string;
        errors?: { reason?: string }[];
        details?: { reason?: string; metadata?: Record<string, string> }[];
      };
  error_description?: string;
} | null;

export type GoogleErrorParts = {
  message: string;
  // Google's own code, e.g. "invalid_grant" when access has been removed.
  reason: string | null;
  // The quota that was hit, from the error's details: "0" means the project
  // has no allowance at all (the Business Profile APIs until Google approves
  // the project), not that it's been busy.
  quotaLimit: string | null;
};

export function parseGoogleError(body: unknown, statusText: string): GoogleErrorParts {
  const err = (body as ErrorBody)?.error;
  if (typeof err === "string") {
    return { message: (body as Exclude<ErrorBody, null>).error_description ?? err, reason: err, quotaLimit: null };
  }
  const quota = err?.details?.find((d) => d.metadata && "quota_limit_value" in d.metadata);
  return {
    message: err?.message ?? statusText,
    reason: err?.errors?.[0]?.reason ?? null,
    quotaLimit: quota?.metadata?.quota_limit_value ?? null,
  };
}
