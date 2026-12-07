import { NextResponse } from "next/server";
import { isSafeDerivativeStoragePath } from "@soanday/domain";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const result = await supabase.from("derivative_outputs")
      .select("status, kind, content, answer_key, error_code, config, config_hash")
      .eq("id", id)
      .maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const generation = { config: result.data.config, configHash: result.data.config_hash };
    if (result.data.status === "ready") return NextResponse.json({ status: "ready", kind: result.data.kind, content: result.data.content, answerKey: result.data.answer_key, ...generation });
    if (result.data.status === "failed") return NextResponse.json({ status: "failed", errorCode: result.data.error_code, ...generation });
    return NextResponse.json({ status: result.data.status, ...generation });
  } catch (error) {
    console.error("GET /api/derivatives/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const { data: output, error: outputError } = await sessionDb
      .from("derivative_outputs")
      .select("id, organization_id, created_by_user_id, kind, storage_path")
      .eq("id", id)
      .maybeSingle();
    if (outputError) throw outputError;
    if (!output) return NextResponse.json({ error: "not_found" }, { status: 404 });

    const { data: membership, error: membershipError } = await sessionDb
      .from("organization_members")
      .select("role")
      .eq("organization_id", output.organization_id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (membershipError) throw membershipError;
    const canDelete = output.created_by_user_id === user.id || membership?.role === "owner" || membership?.role === "admin";
    if (!canDelete) return NextResponse.json({ error: "not_found" }, { status: 404 });

    const kind = output.kind as "slide" | "quiz" | "worksheet";
    const storagePath = output.storage_path as string | null;
    if (storagePath && !isSafeDerivativeStoragePath(storagePath, output.organization_id as string, output.id as string, kind)) {
      return NextResponse.json({ error: "invalid_storage_path" }, { status: 409 });
    }

    const serviceDb = createServiceSupabase();
    const { data: deleted, error: deleteError } = await serviceDb
      .from("derivative_outputs")
      .delete()
      .eq("id", output.id)
      .eq("organization_id", output.organization_id)
      .select("id")
      .maybeSingle();
    if (deleteError) throw deleteError;
    if (!deleted) return NextResponse.json({ error: "not_found" }, { status: 404 });

    if (storagePath) {
      const { error: storageError } = await serviceDb.storage.from("derivatives").remove([storagePath]);
      if (storageError) console.error("DELETE /api/derivatives storage cleanup failed", storageError);
    }
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error("DELETE /api/derivatives/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
