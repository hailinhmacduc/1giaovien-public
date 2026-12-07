import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { resolveMaterialDownload, respondToMaterialDownload } from "../../../../../lib/materials/material-download.js";
import { parseMaterialId } from "../../../../../lib/materials/material-input.js";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const parsedId = parseMaterialId((await params).id);
  if (!parsedId.ok) return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  const id = parsedId.value;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const wantsDownload = new URL(request.url).searchParams.get("download") === "1";
    return respondToMaterialDownload(await resolveMaterialDownload(supabase, createServiceSupabase(), id), wantsDownload);
  } catch (error) {
    console.error("GET /api/materials/[id]/download failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
