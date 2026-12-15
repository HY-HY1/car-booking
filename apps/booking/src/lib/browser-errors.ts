import { browserReporter } from "@leadgen/core/monitoring/browser-errors";
import { reportBrowserErrorAction } from "./report-error";

// Sends a crash in the browser to the platform's error log. Used by the error
// pages and components/error-listener.tsx.
export const reportBrowserError = browserReporter(reportBrowserErrorAction);
