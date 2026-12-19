import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { connection } from "next/server";

// Supabase client for Server Components, Server Actions and Route Handlers.
// Create a new one per request; don't share it across requests. Cookies are
// set without a Domain, like the proxy's (lib/supabase/proxy.ts), so a
// session stays on the host that made it.
//
// Anything read through it is per request. Saying so first (connection())
// stops Next prerendering past this point: Supabase reads the clock as it
// loads the session, which Next refuses during a prerender and logged as an
// error on every dashboard page.
export async function createClient() {
  await connection();
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, { ...options, domain: undefined }),
            );
          } catch {
            // Called from a Server Component, where cookies are read-only.
            // Safe to ignore: the proxy refreshes the session instead.
          }
        },
      },
    },
  );
}
