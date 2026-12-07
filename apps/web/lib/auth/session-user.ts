import { isAuthRetryableFetchError, type SupabaseClient, type User } from "@supabase/supabase-js";

const RETRY_DELAYS_MS = [400, 1200, 2800] as const;

/**
 * The signed-in user for a Server Component, or null when there is no valid
 * session.
 *
 * A transient Auth outage (network error, 502/503/504) is not "signed out":
 * treating it as such bounced teachers to /login mid-session. The read is
 * retried with backoff before giving up; a still-failing Auth falls back to
 * the stored access token when it has not expired — Supabase does not revoke
 * access tokens mid-flight and RLS gates every query — while a real session
 * error (or an expired token) yields null. getUser() is a read, so retrying
 * it replays nothing.
 */
export async function getSessionUser(client: SupabaseClient, retryDelaysMs: readonly number[] = RETRY_DELAYS_MS): Promise<User | null> {
  for (let attempt = 0; ; attempt++) {
    const { data, error } = await client.auth.getUser();
    if (!error) return data.user;
    if (!isAuthRetryableFetchError(error)) return null;
    if (attempt >= retryDelaysMs.length) break;
    await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
  }
  return await getLocallyValidUser(client);
}

/**
 * Stored-session fallback for when remote Auth stays unreachable across every
 * retry: trust an unexpired access token rather than bouncing a signed-in
 * teacher to /login. An expired token falls through to null — trusting it
 * would let a stale cookie skip re-login entirely. getSession() reads local
 * storage and only touches the network to refresh an expired session; that
 * path fails alongside Auth and is handled as signed out.
 */
async function getLocallyValidUser(client: SupabaseClient): Promise<User | null> {
  try {
    const { data: { session } } = await client.auth.getSession();
    const expiresAt = session?.expires_at;
    if (session?.user && typeof expiresAt === "number" && expiresAt * 1000 > Date.now()) {
      return session.user;
    }
  } catch {
    // Session storage unavailable or the refresh failed alongside Auth.
  }
  return null;
}
