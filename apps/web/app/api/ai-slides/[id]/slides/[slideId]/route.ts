import { NextResponse } from "next/server";

import { aiSlideErrorResponse, editAiSlide, parseDeckId } from "../../../../../../lib/ai-slides/ai-slide-service.js";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";

export const runtime = "nodejs";

const MAX_PATCH_BYTES = 64 * 1024;
const SLIDE_ID = /^s[0-9]{1,4}$/u;

export async function PATCH(request: Request, context: { params: Promise<{ id: string; slideId: string }> }): Promise<Response> {
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const params = await context.params;
  const deckId = parseDeckId(params.id);
  if (!deckId || !SLIDE_ID.test(params.slideId)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  let body: unknown;
  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > MAX_PATCH_BYTES) throw new Error("too_large");
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  try {
    const result = await editAiSlide({ userId: user.id, deckId, slideId: params.slideId, body });
    return NextResponse.json(result, { status: result.status === "updating" ? 202 : 200, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return aiSlideErrorResponse(error);
  }
}
