import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";

/**
 * Link tải bộ hồ sơ đề (.zip chứa đề, hướng dẫn chấm, ma trận, bản đặc tả).
 *
 * Quyền đọc kiểm bằng client RLS: hàng của người khác đơn giản là không tồn tại
 * với phiên này, nên rỗng = 404. Chỉ khi đã qua cửa đó mới dùng service role để
 * ký URL, vì bucket `exam-outputs` là private và không mở cho `authenticated`.
 */

const BUCKET = "exam-outputs";
const SIGNED_URL_SECONDS = 300;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createServerSupabase();
  try {
    const { data } = await supabase.auth.getUser();
    if (!data.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  } catch {
    // getUser ném AuthSessionMissingError khi không có phiên — đó là 401.
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const { data: output, error } = await supabase
    .from("exam_outputs")
    .select("id, status, storage_path")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("GET /api/exams/outputs/[id]/download failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!output) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (output.status !== "ready" || !output.storage_path) {
    return NextResponse.json({ error: "not_ready", status: output.status }, { status: 409 });
  }

  const { data: signed, error: signError } = await createServiceSupabase()
    .storage
    .from(BUCKET)
    .createSignedUrl(output.storage_path as string, SIGNED_URL_SECONDS);
  if (signError || !signed?.signedUrl) {
    console.error("GET /api/exams/outputs/[id]/download sign failed", signError);
    return NextResponse.json({ error: "cannot_sign_url" }, { status: 502 });
  }

  return NextResponse.json({ url: signed.signedUrl, expiresInSeconds: SIGNED_URL_SECONDS });
}
