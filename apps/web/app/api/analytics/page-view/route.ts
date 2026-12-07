import { NextResponse } from "next/server";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

function classifySource(request: Request): "direct" | "search" | "social" | "referral" | "internal" {
  const referrer = request.headers.get("referer");
  if (!referrer) return "direct";
  try {
    const referrerUrl = new URL(referrer);
    const currentUrl = new URL(request.url);
    if (referrerUrl.host === currentUrl.host) return "internal";
    if (/google\.|bing\.|search\.yahoo\.|coccoc\./i.test(referrerUrl.hostname)) return "search";
    if (/facebook\.|instagram\.|tiktok\.|youtube\.|zalo\./i.test(referrerUrl.hostname)) return "social";
  } catch {
    return "referral";
  }
  return "referral";
}

function classifyDevice(userAgent: string | null): "desktop" | "mobile" | "tablet" {
  if (!userAgent) return "desktop";
  if (/ipad|tablet|android(?!.*mobile)/i.test(userAgent)) return "tablet";
  if (/android|iphone|ipod|mobile/i.test(userAgent)) return "mobile";
  return "desktop";
}

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new NextResponse(null, { status: 204 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return new NextResponse(null, { status: 204 });
  const source = body as Record<string, unknown>;
  const path = typeof source.path === "string" ? source.path.trim() : "";
  const sessionId = typeof source.sessionId === "string" ? source.sessionId.trim() : "";
  if (!path || path.length > 256 || !path.startsWith("/") || !sessionId || sessionId.length < 8 || sessionId.length > 128) return new NextResponse(null, { status: 204 });

  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  const service = createServiceSupabase();
  const { error } = await service.from("admin_traffic_events").insert({
    session_id: sessionId,
    user_id: user?.id ?? null,
    path,
    source: classifySource(request),
    device: classifyDevice(request.headers.get("user-agent")),
  });
  if (error) console.error("POST /api/analytics/page-view failed", error.message);
  return new NextResponse(null, { status: 204 });
}
