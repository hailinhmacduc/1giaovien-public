import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import {
  parseMaterialId,
  parseMaterialPatch,
} from "../../../../lib/materials/material-input.js";
import {
  deleteMaterial,
  updateMaterialMetadata,
} from "../../../../lib/materials/material-lifecycle.js";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const parsedId = parseMaterialId((await params).id);
  if (!parsedId.ok) return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  const id = parsedId.value;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = parseMaterialPatch(body);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_input", issues: parsed.issues }, { status: 400 });

  try {
    const service = createServiceSupabase();
    if (parsed.value.action === "retry") {
      return NextResponse.json({ error: "action_not_supported", message: "Kho học liệu chỉ lưu trữ và xem tài liệu gốc." }, { status: 409 });
    }

    const result = await updateMaterialMetadata(supabase, service, id, parsed.value);
    if (result.status === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (result.status === "filename_mismatch") return NextResponse.json({ error: "filename_mismatch" }, { status: 400 });
    if (result.status === "invalid_scope") return NextResponse.json({ error: "invalid_scope" }, { status: 400 });
    return NextResponse.json(result.item);
  } catch (error) {
    console.error("PATCH /api/materials/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const parsedId = parseMaterialId((await params).id);
  if (!parsedId.ok) return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  const id = parsedId.value;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const result = await deleteMaterial(supabase, createServiceSupabase(), id);
    if (result.status === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (result.status === "forbidden") return NextResponse.json({ error: "forbidden" }, { status: 403 });
    if (result.status === "storage_failed") return NextResponse.json({ error: "storage_cleanup_failed" }, { status: 502 });
    if (result.status === "database_failed") return NextResponse.json({ error: "database_cleanup_failed" }, { status: 502 });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error("DELETE /api/materials/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
