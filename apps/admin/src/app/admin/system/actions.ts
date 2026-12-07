"use server";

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
