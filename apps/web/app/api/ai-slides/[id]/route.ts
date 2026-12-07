import { NextResponse } from "next/server";

import { aiSlideErrorResponse, deleteAiSlideDeck, getAiSlideDeck, parseDeckId, recoverStaleAiSlideDecks } from "../../../../lib/ai-slides/ai-slide-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = parseDeckId((await context.params).id);
  if (!id) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    await recoverStaleAiSlideDecks({ userId: user.id }).catch(() => undefined);
    return NextResponse.json(await getAiSlideDeck(sessionDb, id), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return aiSlideErrorResponse(error);
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = parseDeckId((await context.params).id);
  if (!id) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    await deleteAiSlideDeck(sessionDb, id);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return aiSlideErrorResponse(error);
  }
}
