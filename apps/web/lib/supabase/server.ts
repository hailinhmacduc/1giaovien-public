import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";
import { createServerSupabaseFetch } from "./server-fetch.js";
import { sharedAuthCookieOptions } from "../auth/cookie-options.js";

/**
 * RLS-bound Supabase client for Server Components / Route Handlers,
 * reading and writing auth cookies from the current request.
 */
export async function createServerSupabase() {
  const cookieStore = await cookies();

  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { fetch: createServerSupabaseFetch(process.env.NEXT_PUBLIC_SUPABASE_URL!) },
    cookieOptions: sharedAuthCookieOptions(),
    cookies: {
      get(name: string) {
        return cookieStore.get(name)?.value;
      },
      set(name: string, value: string, options: CookieOptions) {
        try {
          cookieStore.set({ name, value, ...options });
        } catch {
          // Called from a Server Component with no response to write to;
          // session refresh is handled by middleware instead.
        }
      },
      remove(name: string, options: CookieOptions) {
        try {
          cookieStore.set({ name, value: "", ...options });
        } catch {
          // Called from a Server Component with no response to write to;
          // session refresh is handled by middleware instead.
        }
      },
    },
  });
}
