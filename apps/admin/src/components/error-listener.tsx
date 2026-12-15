"use client";

import { useEffect } from "react";
import { listenForBrowserErrors } from "@leadgen/core/monitoring/browser-errors";
import { reportBrowserError } from "@/lib/browser-errors";

// In the root layout: errors no error page catches (a button whose handler
// threw, a promise nobody waited on) go to the platform's error log too.
export function ErrorListener() {
  useEffect(() => listenForBrowserErrors(reportBrowserError), []);
  return null;
}
