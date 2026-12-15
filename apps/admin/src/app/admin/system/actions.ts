"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { markErrorFixed } from "@leadgen/core/monitoring/errors";
import { connectAllBusinessSubdomains } from "@leadgen/core/settings/domains-server";
import { requirePlatformAdmin } from "@/lib/platform";
import { adminUrl } from "@/lib/urls";

type Result = { ok?: true; error?: string; message?: string };

// "Connect every business": gives Vercel each business's <slug>.<root>
// address, for ones made before that was automatic or while Vercel couldn't
// be reached. Safe to press again.
export async function connectAllSubdomainsAction(): Promise<Result> {
  await requirePlatformAdmin(adminUrl("/system"));
  try {
    const result = await connectAllBusinessSubdomains();
    if (!result.ok) return { error: result.message };
    if (result.failed.length) {
      return { error: `Connected ${result.connected}; Vercel refused ${result.failed.join(", ")}. The server log says why.` };
    }
    return { ok: true, message: `All ${result.connected} businesses' addresses are connected.` };
  } catch (error) {
    console.error("Connecting business subdomains failed", error);
    return { error: "Couldn't list the businesses. Try again." };
  }
}

// "Mark fixed" (or "Reopen") on an error in the System page's list.
export async function markErrorFixedAction(id: string, fixed: boolean): Promise<Result> {
  await requirePlatformAdmin(adminUrl("/system"));
  if (!z.uuid().safeParse(id).success) return { error: "No such error." };
  try {
    await markErrorFixed(id, fixed);
    refresh();
    return { ok: true };
  } catch (error) {
    console.error("Marking an error failed", error);
    return { error: "Couldn't save that. Try again." };
  }
}
