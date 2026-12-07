import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isSafeDerivativeStoragePath } from "@soanday/domain";

export type DerivativeDownloadResult =
  | { status: "not_found" }
  | { status: "queued" | "processing" }
  | { status: "failed"; errorCode: string | null }
  | { status: "not_ready"; errorCode: "ready_metadata_incomplete" }
  | { status: "ready"; kind: "slide" | "quiz" | "worksheet"; content: unknown; answerKey: unknown; url: string };

const BUCKET = "derivatives";
const SIGNED_URL_TTL_SECONDS = 120;

export async function resolveDerivativeDownload(sessionDb: SupabaseClient, serviceDb: SupabaseClient, derivativeId: string): Promise<DerivativeDownloadResult> {
  const { data: output, error } = await sessionDb
    .from("derivative_outputs")
    .select("id, organization_id, status, kind, content, answer_key, storage_path, error_code")
    .eq("id", derivativeId)
    .maybeSingle();
  if (error) throw error;
  if (!output) return { status: "not_found" };
  if (output.status === "failed") return { status: "failed", errorCode: (output.error_code as string | null) ?? null };
  if (output.status !== "ready") return { status: output.status === "processing" ? "processing" : "queued" };

  const kind = output.kind as "slide" | "quiz" | "worksheet";
  // "slide" rows are the retired slide system's stored decks (removed
  // 2026-09-25); their already-rendered file is still served as-is.
  const storagePath = output.storage_path as string | null;

  if (!isSafeDerivativeStoragePath(storagePath, output.organization_id as string, output.id as string, kind) || output.content == null) {
    return { status: "not_ready", errorCode: "ready_metadata_incomplete" };
  }
  const { data: signed, error: signError } = await serviceDb.storage.from(BUCKET).createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS, { download: true });
  if (signError) throw signError;
  return { status: "ready", kind, content: output.content, answerKey: output.answer_key, url: signed.signedUrl };
}

export function respondToDerivativeDownload(result: DerivativeDownloadResult, wantsDownload: boolean): NextResponse {
  if (result.status === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (result.status === "ready" && wantsDownload) return NextResponse.redirect(result.url);
  if (result.status === "ready") return NextResponse.json({ status: result.status, kind: result.kind, content: result.content, answerKey: result.answerKey });
  if (result.status === "not_ready" || wantsDownload) {
    return NextResponse.json({ error: "file_not_ready", ...(result.status === "failed" || result.status === "not_ready" ? { errorCode: result.errorCode } : {}) }, { status: 409 });
  }
  return NextResponse.json(result);
}
