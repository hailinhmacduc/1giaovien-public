import type { SupabaseClient } from "@supabase/supabase-js";

/** Signed URL lifetime in seconds — just long enough for the browser to start the download after the client fetches it. */
const SIGNED_URL_TTL_SECONDS = 120;

/**
 * Turns a lesson title into a safe ASCII `.docx` filename for the download's
 * Content-Disposition. Vietnamese diacritics are stripped (đ→d) so the raw
 * `filename=` parameter Supabase emits stays ASCII-clean; the readable name is
 * what makes the browser save a real `*.docx` (see `resolveArtifactDownload`).
 */
export function toDocxFilename(title: string | null | undefined): string {
  const base = (title ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 80);
  return `${base || "giao-an"}.docx`;
}

export type ArtifactDownloadResult =
  | { status: "not_found" }
  | { status: "pending" }
  | { status: "failed" }
  | { status: "ready"; url: string };

/**
 * Core access-check + signing logic for `GET /api/artifacts/[id]/download`,
 * extracted into an injectable-client function (same pattern as
 * `resolveExportVersionId`/`saveWorkingContent`/`createLessonDraft`) so it
 * can be exercised directly in an integration test with a real signed-in
 * teacher's session client, without going through cookies/`NextResponse`.
 *
 * `sessionDb` MUST be the caller's session-bound (RLS) client: whether the
 * `artifacts` row is visible AT ALL is entirely governed by the `art_read`
 * policy (`is_org_member(organization_id)`) on this read — an artifact
 * belonging to another organization is invisible, so this returns
 * `{ status: "not_found" }` rather than distinguishing "doesn't exist" from
 * "not your org" (same pattern as the lesson-plan routes).
 *
 * `serviceDb` is used ONLY after that RLS check has already established the
 * caller's visibility, to generate the signed URL for the private
 * `artifacts` storage bucket (which has no anon/public access) — visibility
 * was already proven via `sessionDb` above, so a caller who can't see the
 * row can never reach the signing step.
 */
export async function resolveArtifactDownload(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  artifactId: string
): Promise<ArtifactDownloadResult> {
  const { data: artifact, error } = await sessionDb
    .from("artifacts")
    .select("id, status, storage_path, lesson_plan_version_id")
    .eq("id", artifactId)
    .maybeSingle();
  if (error) throw error;
  if (!artifact) {
    return { status: "not_found" };
  }

  if (artifact.status === "failed") {
    return { status: "failed" };
  }
  if (artifact.status !== "ready" || !artifact.storage_path) {
    return { status: "pending" };
  }

  // A named `.docx` download filename. `{ download: true }` (a boolean) makes
  // Supabase emit `Content-Disposition: attachment` with NO filename, so the
  // browser — following our first-party `/download` redirect — saves the file
  // as "download" with no extension, and Word then rejects it as the wrong
  // format. Passing the name emits `filename="...docx"; filename*=UTF-8''...`
  // so the browser always writes a real `*.docx`. Visibility was already
  // proven via the RLS read above, so the serviceDb title lookup is safe.
  const filename = await resolveDownloadFilename(serviceDb, artifact.lesson_plan_version_id as string | null);

  const { data: signed, error: signError } = await serviceDb.storage
    .from("artifacts")
    .createSignedUrl(artifact.storage_path as string, SIGNED_URL_TTL_SECONDS, { download: filename });
  if (signError) throw signError;

  return { status: "ready", url: signed.signedUrl };
}

/**
 * Best-effort friendly `.docx` filename from the exported version's lesson
 * title (via `serviceDb`, after RLS visibility is already established). Any
 * missing row or lookup error falls back to the generic `giao-an.docx` — the
 * filename is cosmetic, so it must never fail the download.
 */
async function resolveDownloadFilename(
  serviceDb: SupabaseClient,
  versionId: string | null
): Promise<string> {
  if (!versionId) return toDocxFilename(null);
  const { data: version } = await serviceDb
    .from("lesson_plan_versions")
    .select("lesson_plan_id")
    .eq("id", versionId)
    .maybeSingle();
  const lessonPlanId = version?.lesson_plan_id as string | undefined;
  if (!lessonPlanId) return toDocxFilename(null);
  const { data: lesson } = await serviceDb
    .from("lesson_plans")
    .select("title")
    .eq("id", lessonPlanId)
    .maybeSingle();
  return toDocxFilename((lesson?.title as string | null) ?? null);
}
