import { NextResponse } from "next/server";

import { aiSlideErrorResponse, createAiSlideDeck, listAiSlideDecks, recoverStaleAiSlideDecks } from "../../../lib/ai-slides/ai-slide-service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await recoverStaleAiSlideDecks({ userId: user.id }).catch(() => undefined);
    return NextResponse.json({ decks: await listAiSlideDecks(sessionDb) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return aiSlideErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  try {
    const created = await createAiSlideDeck({ sessionDb, userId: user.id, body });
    return NextResponse.json(created, { status: 202, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return aiSlideErrorResponse(error);
  }
}
