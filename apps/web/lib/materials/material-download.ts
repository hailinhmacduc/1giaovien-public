import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

export type MaterialDownloadResult =
  | { status: "not_found" }
  | { status: "processing" }
  | { status: "failed"; errorCode: string | null }
  | { status: "ready"; url: string };

const BUCKET = "materials";
const SIGNED_URL_TTL_SECONDS = 120;

export async function resolveMaterialDownload(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  materialId: string,
): Promise<MaterialDownloadResult> {
  const { data: material, error } = await sessionDb
    .from("source_documents")
    .select("status, storage_path, error_code")
    .eq("id", materialId)
    .maybeSingle();
  if (error) throw error;
  if (!material) return { status: "not_found" };
  if (material.status === "failed") return { status: "failed", errorCode: (material.error_code as string | null) ?? null };
  if (material.status !== "ready" || !material.storage_path) return { status: "processing" };

  const { data: signed, error: signError } = await serviceDb.storage
    .from(BUCKET)
    .createSignedUrl(material.storage_path as string, SIGNED_URL_TTL_SECONDS, { download: true });
  if (signError) throw signError;
  return { status: "ready", url: signed.signedUrl };
}

export function respondToMaterialDownload(result: MaterialDownloadResult, wantsDownload: boolean): NextResponse {
  if (result.status === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (wantsDownload) {
    if (result.status === "processing") return NextResponse.json({ error: "not_ready" }, { status: 409 });
    if (result.status === "failed") return NextResponse.json({ error: "failed", errorCode: result.errorCode }, { status: 422 });
    return NextResponse.redirect(result.url);
  }
  return NextResponse.json(result);
}
