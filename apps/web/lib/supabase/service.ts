import { createClient } from "@supabase/supabase-js";
import { createServerSupabaseFetch } from "./server-fetch.js";

/**
 * Service-role Supabase client. Bypasses Row Level Security.
 *
 * SECURITY: server/worker use only. Never import this module into a client
 * component or expose the service-role key to the browser.
 */
export function createServiceSupabase() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: createServerSupabaseFetch(process.env.NEXT_PUBLIC_SUPABASE_URL!) },
  });
}
