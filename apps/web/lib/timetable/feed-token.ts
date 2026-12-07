import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Postgres error code for a unique-constraint conflict. */
const UNIQUE_VIOLATION = "23505";

export interface TimetableFeedToken {
  token: string;
  createdAt: string;
  lastFetchedAt: string | null;
}

/**
 * Unguessable, URL-safe, no padding — safe to paste straight into a calendar
 * app's "subscribe by URL" field. 32 random bytes, base64url-encoded.
 */
function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

function toFeedToken(row: Record<string, unknown>): TimetableFeedToken {
  return {
    token: String(row.token),
    createdAt: String(row.created_at),
    lastFetchedAt: typeof row.last_fetched_at === "string" ? row.last_fetched_at : null,
  };
}

/**
 * The teacher's currently active feed token, or null if they have none.
 * Read-only — this is the ONLY function `GET /api/timetable/feed-token` may
 * call. A GET that mints a token as a side effect is wrong on its own terms:
 * merely opening (and closing) the sync dialog, or a browser's speculative
 * prefetch of the page, would leave a live, unauthenticated feed URL in
 * existence that nobody asked for. `reissueFeedToken` below is the only
 * function that ever writes a token — name/call-site pairing is deliberate
 * so the two are never confused for each other.
 */
export async function getActiveFeedToken(db: SupabaseClient, userId: string): Promise<TimetableFeedToken | null> {
  const result = await db
    .from("timetable_feed_tokens").select("token, created_at, last_fetched_at")
    .eq("owner_user_id", userId).is("revoked_at", null).maybeSingle();
  if (result.error) throw result.error;
  return result.data ? toFeedToken(result.data) : null;
}

/**
 * Whether the teacher has an active feed token — existence only, never the
 * token value itself. Used server-side to seed the "Đã kết nối" pill on
 * first paint without putting a secret URL into the page's HTML on every
 * render (the dialog fetches the real token lazily, only once opened).
 */
export async function hasActiveFeedToken(db: SupabaseClient, userId: string): Promise<boolean> {
  const result = await db
    .from("timetable_feed_tokens").select("token", { count: "exact", head: true })
    .eq("owner_user_id", userId).is("revoked_at", null);
  if (result.error) throw result.error;
  return (result.count ?? 0) > 0;
}

/**
 * Revokes the current active token, if any, and mints a fresh one. The only
 * function that ever writes a token — `POST /api/timetable/feed-token` is
 * the only caller, for both the first-ever creation and every regeneration.
 * The old URL stops resolving immediately (the feed route only ever looks
 * up rows where `revoked_at is null`) — a teacher who suspects a link
 * leaked can cut it off without waiting for anything to expire.
 */
export async function reissueFeedToken(db: SupabaseClient, userId: string): Promise<TimetableFeedToken> {
  const revoke = await db
    .from("timetable_feed_tokens").update({ revoked_at: new Date().toISOString() })
    .eq("owner_user_id", userId).is("revoked_at", null);
  if (revoke.error) throw revoke.error;
  return insertToken(db, userId);
}

async function insertToken(db: SupabaseClient, userId: string): Promise<TimetableFeedToken> {
  const result = await db
    .from("timetable_feed_tokens").insert({ owner_user_id: userId, token: generateToken() })
    .select("token, created_at, last_fetched_at").single();
  if (result.error) {
    // Another request for the same teacher (a second tab, a double-click on
    // "regenerate") won the race and already holds the active-token slot —
    // migration 0139's partial unique index rejects this insert with 23505.
    // That is a harmless race, not a failure: read back the row the winner
    // just created instead of surfacing a 500 for it.
    if (result.error.code !== UNIQUE_VIOLATION) throw result.error;
    const existing = await getActiveFeedToken(db, userId);
    if (existing) return existing;
    throw result.error;
  }
  return toFeedToken(result.data);
}
