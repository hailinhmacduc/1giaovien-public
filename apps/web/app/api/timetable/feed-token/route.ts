import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { getActiveFeedToken, reissueFeedToken, type TimetableFeedToken } from "../../../../lib/timetable/feed-token.js";
import { errorResponse, isResponse, requireUser } from "../../../../lib/timetable/http.js";

export const dynamic = "force-dynamic";

/** The public subscribe URL a calendar app polls — no session, auth is the token itself. */
function feedUrl(request: Request, token: string): string {
  return new URL(`/api/timetable/feed/${token}/lich-day.ics`, new URL(request.url).origin).toString();
}

function toResponse(request: Request, feedToken: TimetableFeedToken) {
  return NextResponse.json({
    token: feedToken.token,
    url: feedUrl(request, feedToken.token),
    createdAt: feedToken.createdAt,
    lastFetchedAt: feedToken.lastFetchedAt,
  });
}

/** No active token: shaped like `toResponse` so the client's `data.token` check works either way. */
const NO_TOKEN_RESPONSE = { token: null, url: null, createdAt: null, lastFetchedAt: null };

/**
 * The teacher's active feed URL, or a null-shaped body if they have none —
 * read-only, never mints. `getActiveFeedToken` is the only function this
 * calls; see its own doc comment for why a GET must never write.
 */
export async function GET(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  try {
    const feedToken = await getActiveFeedToken(db, auth.userId);
    return feedToken ? toResponse(request, feedToken) : NextResponse.json(NO_TOKEN_RESPONSE);
  } catch (error) {
    return errorResponse(error, "GET /api/timetable/feed-token");
  }
}

/** Revokes the current token, if any, and issues a fresh one — the old URL stops working immediately. */
export async function POST(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  try {
    return toResponse(request, await reissueFeedToken(db, auth.userId));
  } catch (error) {
    return errorResponse(error, "POST /api/timetable/feed-token");
  }
}
