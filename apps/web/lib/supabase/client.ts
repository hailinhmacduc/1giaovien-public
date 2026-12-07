"use client";

import { createBrowserClient } from "@supabase/ssr";
import { sharedAuthCookieOptions } from "../auth/cookie-options.js";

/**
 * Browser-side Supabase client. Uses the anon key only — never the
 * service-role key — so it is safe to call from client components.
 */
export function createBrowserSupabase() {
  return createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: {
      experimental: {
        appendPkceFlowIdToRedirects: true,
      },
    },
    cookieOptions: sharedAuthCookieOptions(),
  });
}
