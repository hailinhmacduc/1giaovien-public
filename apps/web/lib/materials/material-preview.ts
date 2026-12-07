import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

const BUCKET = "materials";

export type MaterialPreviewResult =
  | { status: "not_found" }
  | { status: "ready"; body: Blob; filename: string; mimeType: string };

/**
 * Reads the object through the service client only after the session client
 * has established that the caller can see this organization-scoped row. The
 * preview reads only the original uploaded object; the library never depends
 * on text extraction or indexing.
 */
export async function resolveMaterialPreview(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  materialId: string,
): Promise<MaterialPreviewResult> {
  const { data: material, error } = await sessionDb
    .from("source_documents")
    .select("storage_path, filename, mime_type")
    .eq("id", materialId)
    .maybeSingle();
  if (error) throw error;
  if (!material?.storage_path) return { status: "not_found" };

  const { data: blob, error: downloadError } = await serviceDb
    .storage
    .from(BUCKET)
    .download(material.storage_path as string);
  if (downloadError) throw downloadError;
  if (!blob) return { status: "not_found" };
  return {
    status: "ready",
    body: blob,
    filename: String(material.filename ?? "hoc-lieu"),
    mimeType: String(material.mime_type ?? blob.type ?? "application/octet-stream"),
  };
}

export function respondToMaterialPreview(result: MaterialPreviewResult): NextResponse {
  if (result.status === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  const asciiFilename = result.filename
    .replace(/[\r\n"\\]/g, "_")
    .replace(/[^\x20-\x7e]/g, "_");
  const encodedFilename = encodeURIComponent(result.filename).replace(/'/g, "%27");
  return new NextResponse(result.body, {
    status: 200,
    headers: {
      "Content-Type": result.mimeType,
      "Content-Disposition": `inline; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`,
      "Cache-Control": "private, no-store",
    },
  });
}
