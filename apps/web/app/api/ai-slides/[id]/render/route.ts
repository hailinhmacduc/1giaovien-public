import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import { aiSlideRenderCsp, parseDeckId, resolveAiSlideDeckHtml } from "../../../../../lib/ai-slides/ai-slide-service.js";
import { prepareDeckHtmlForExport, prepareDeckHtmlForView } from "../../../../../lib/derivatives/derivative-render.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

// Storage downloads + the service-role client need Node APIs.
export const runtime = "nodejs";

/**
 * Serves an AI Slide Canvas deck as one self-contained HTML page. The HTML
 * was written by a model, so it is only ever served with the strict
 * sandbox CSP (`aiSlideRenderCsp`, per-request script nonce) — never
 * remove it, add `allow-same-origin`, or put `'unsafe-inline'` back in
 * `script-src`.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = parseDeckId((await context.params).id);
  if (!id) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const mode = new URL(request.url).searchParams.get("mode") === "export" ? "export" : "view";
  try {
    const nonce = randomBytes(16).toString("base64");
    const result = await resolveAiSlideDeckHtml(sessionDb, createServiceSupabase(), id, { nonce });
    if (result.status === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (result.status === "not_ready") return NextResponse.json({ error: "file_not_ready" }, { status: 409 });
    const html = mode === "export" ? prepareDeckHtmlForExport(result.html, { nonce }) : prepareDeckHtmlForView(result.html, { nonce });
    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": aiSlideRenderCsp(nonce),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("GET /api/ai-slides/[id]/render failed", { name: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
