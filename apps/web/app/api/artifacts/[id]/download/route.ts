import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { resolveArtifactDownload } from "../../../../../lib/artifacts/resolve-download.js";
import { respondToArtifactDownload } from "../../../../../lib/artifacts/download-response.js";

/**
 * Polled by the editor after `POST /api/lesson-plans/[id]/exports` while a
 * render job is in flight. Returns `{ status: "pending" }` while the worker
 * is still rendering, `{ status: "failed" }` if the render job errored, or
 * `{ status: "ready", url }` once the `.docx` is uploaded. When called with
 * `?download=1`, the same access check redirects to a freshly signed URL so a
 * page left open cannot retain an expired token.
 *
 * Auth is checked here; the actual access-check (`art_read` RLS) + signing
 * logic lives in `resolveArtifactDownload` (`lib/artifacts/resolve-download.js`)
 * so it's directly testable with a signed-in teacher's session client — see
 * `apps/web/test/artifact-access.int.test.ts` for the cross-org denial proof.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: artifactId } = await params;
  const wantsDownload = new URL(request.url).searchParams.get("download") === "1";

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const result = await resolveArtifactDownload(supabase, createServiceSupabase(), artifactId);
    // For download requests this redirects to a freshly signed URL. The UI
    // deliberately links here instead of retaining the URL returned by the
    // polling response, so a lesson page left open cannot later download an
    // expired token.
    return respondToArtifactDownload(result, wantsDownload);
  } catch (error) {
    console.error("GET /api/artifacts/[id]/download failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
