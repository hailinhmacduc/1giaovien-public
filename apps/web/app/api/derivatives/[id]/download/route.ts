import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { resolveDerivativeDownload, respondToDerivativeDownload } from "../../../../../lib/derivatives/derivative-download.js";

// Signs Storage URLs with the service-role client (Node APIs).
export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const wantsDownload = new URL(request.url).searchParams.get("download") === "1";
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return respondToDerivativeDownload(await resolveDerivativeDownload(supabase, createServiceSupabase(), id), wantsDownload);
  } catch (error) {
    console.error("GET /api/derivatives/[id]/download failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
