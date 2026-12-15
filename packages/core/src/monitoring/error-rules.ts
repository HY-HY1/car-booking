// Turning a thrown error into what the error log keeps (monitoring/errors.ts):
// its name, message and stack, tidied and trimmed; whether it's worth keeping
// at all; and which earlier errors it's the same as. Pure, so it can be tested.

export type AppName = "admin" | "booking" | "core";
export type ErrorSource = "server" | "browser" | "background";

export type ErrorFacts = { name: string; message: string; stack: string | null; digest: string | null };

const MAX_MESSAGE = 1000;
const MAX_STACK = 4000;
const STACK_LINES = 20;

// Email addresses typed by customers can end up in a message ("duplicate key
// … (email)=(sam@…)"); the log doesn't need them.
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const scrub = (s: string) => s.replace(EMAIL, "[email]");

export function errorFacts(error: unknown): ErrorFacts {
  const e = (typeof error === "object" && error !== null ? error : {}) as { name?: unknown; message?: unknown; stack?: unknown; digest?: unknown };
  const name = typeof e.name === "string" && e.name ? e.name : error instanceof Error ? "Error" : typeof error;
  const message =
    typeof e.message === "string" ? e.message : typeof error === "string" ? error : (JSON.stringify(error) ?? String(error));
  const stack = typeof e.stack === "string" ? e.stack.split("\n").slice(0, STACK_LINES).join("\n") : null;
  return {
    name: name.slice(0, 100),
    message: scrub(message.trim() || "(no message)").slice(0, MAX_MESSAGE),
    stack: stack ? scrub(stack).slice(0, MAX_STACK) : null,
    digest: typeof e.digest === "string" ? e.digest.slice(0, 200) : null,
  };
}

// What Next throws on purpose to redirect, show a 404 or switch rendering
// mode. Not failures.
export function isControlFlow({ message, digest }: Pick<ErrorFacts, "message" | "digest">) {
  const d = digest ?? "";
  return (
    d.startsWith("NEXT_REDIRECT") ||
    d.startsWith("NEXT_HTTP_ERROR_FALLBACK") ||
    d === "NEXT_NOT_FOUND" ||
    d === "DYNAMIC_SERVER_USAGE" ||
    d === "BAILOUT_TO_CLIENT_SIDE_RENDERING" ||
    message === "NEXT_REDIRECT" ||
    message === "NEXT_NOT_FOUND"
  );
}

// Browser errors that aren't ours to fix: another site's script, browser
// extensions, and an old tab asking for files a new deploy replaced.
export function isBrowserNoise(message: string) {
  return (
    message === "Script error." ||
    /ResizeObserver loop/i.test(message) ||
    /Loading (CSS )?chunk [\w-]+ failed|ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed/i.test(message) ||
    /extension:\/\//i.test(message)
  );
}

// A page address from the browser, safe to keep: no query or #, and any part
// that looks like an id or a token (a manage link carries one) replaced.
export function cleanPath(path: string) {
  const bare = path.split(/[?#]/)[0] || "/";
  return bare
    .split("/")
    .map((part) => (part.length > 30 || (part.length >= 8 && /\d/.test(part)) ? ":id" : part))
    .join("/")
    .slice(0, 200);
}

// Errors that are the same problem share a key: the same app, kind, place and
// message once ids and numbers are taken out, so a failure for each booking
// counts up on one row instead of making a row per booking.
export function fingerprintKey(app: AppName, source: ErrorSource, facts: Pick<ErrorFacts, "name" | "message">, location: string | null) {
  const message = facts.message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\d+/g, "#")
    .slice(0, 300);
  return [app, source, facts.name, location ?? "", message].join("|");
}
