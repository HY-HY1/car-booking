// The browser half of the error log (monitoring/errors.ts): what a page sends
// when it crashes in a visitor's browser. Safe to load in the browser: the
// app passes in its own server action to send with.

export type BrowserErrorReport = { name: string; message: string; stack?: string; path: string };

// A page that's badly broken could throw on every frame; a handful is enough.
const MAX_PER_PAGE = 5;

export function browserReporter(send: (report: BrowserErrorReport) => Promise<unknown>) {
  const seen = new Set<string>();
  return function report(error: unknown) {
    try {
      const e = (typeof error === "object" && error !== null ? error : {}) as { name?: unknown; message?: unknown; stack?: unknown; digest?: unknown };
      // Thrown on the server: it's already recorded there, with the real
      // message (the browser only gets a generic one and this digest).
      if (typeof e.digest === "string") return;
      const message = typeof e.message === "string" ? e.message : typeof error === "string" ? error : "";
      if (!message) return;
      const name = typeof e.name === "string" && e.name ? e.name : "Error";
      const key = `${name}:${message}`;
      if (seen.has(key) || seen.size >= MAX_PER_PAGE) return;
      seen.add(key);
      void send({
        name: name.slice(0, 100),
        message: message.slice(0, 2000),
        stack: typeof e.stack === "string" ? e.stack.slice(0, 8000) : undefined,
        path: window.location.pathname,
      }).catch(() => {});
    } catch {
      // Reporting must never be what breaks the page.
    }
  };
}

// Errors nothing else caught: a click handler that threw, a promise nobody
// waited on. Only from this site's own scripts; another site's script (the
// business's own website around an embedded page, an extension) shows up
// with no error object, and is left alone. Returns a function that stops.
export function listenForBrowserErrors(report: (error: unknown) => void) {
  const onError = (event: ErrorEvent) => {
    if (!event.error) return;
    if (event.filename && !event.filename.startsWith(window.location.origin)) return;
    report(event.error);
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    if (event.reason instanceof Error) report(event.reason);
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
