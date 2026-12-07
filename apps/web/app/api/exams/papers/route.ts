import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { QUEUE, getQueue } from "../../../../lib/queue.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { assertEntitlement } from "../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../lib/billing/errors.js";
import {
  MAX_EXAM_PAPER_BYTES,
  examExtractJobId,
  examPaperStoragePath,
  parseExamPaperUpload,
} from "../../../../lib/exams/paper-input.js";

/**
 * Đề kiểm tra tham khảo giáo viên tải lên.
 *
 * Đọc và ghi hàng đều đi qua client RLS (cookie) nên giáo viên chỉ thấy đề của
 * chính mình — đúng như đã hứa. Chỉ việc ghi Storage dùng service role, vì
 * bucket private không mở cho vai `authenticated`.
 */

const BUCKET = "exam-papers";

/** getUser ném AuthSessionMissingError khi không có phiên; đó là 401, không phải 500. */
async function currentUser(supabase: Awaited<ReturnType<typeof createServerSupabase>>) {
  try {
    const { data } = await supabase.auth.getUser();
    return data.user ?? null;
  } catch {
    return null;
  }
}

export async function GET() {
  const supabase = await createServerSupabase();
  const user = await currentUser(supabase);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("exam_papers")
    .select(
      "id, filename, mime_type, size_bytes, status, page_count, extracted_question_count, skipped_duplicate_count, error_code, created_at, updated_at",
    )
    .order("updated_at", { ascending: false })
    .limit(100);
  if (error) {
    console.error("GET /api/exams/papers failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [], maxFileBytes: MAX_EXAM_PAPER_BYTES });
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const user = await currentUser(supabase);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // Bóc đề là một lượt gọi AI: cùng quyền "tạo đề kiểm tra" với các đường AI khác.
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "test.create" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "invalid_form" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "missing_file" }, { status: 400 });

  const parsed = parseExamPaperUpload(file);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error, maxBytes: MAX_EXAM_PAPER_BYTES }, { status: 400 });
  }

  const gradeId = Number.parseInt(String(form.get("gradeId") ?? ""), 10);
  const subjectId = String(form.get("subjectId") ?? "").trim();
  const paperId = randomUUID();
  const storagePath = examPaperStoragePath(user.id, paperId, parsed.value.filename);

  // Tải tệp lên TRƯỚC khi ghi hàng: hàng có storage_path nhưng không có tệp thì
  // job bóc đề hỏng một cách khó hiểu. Chiều ngược lại — tệp mồ côi khi bước ghi
  // hàng hỏng — được dọn ngay dưới đây.
  const service = createServiceSupabase();
  const { error: uploadError } = await service.storage
    .from(BUCKET)
    .upload(storagePath, new Uint8Array(await file.arrayBuffer()), {
      contentType: parsed.value.mimeType,
      upsert: false,
    });
  if (uploadError) {
    console.error("POST /api/exams/papers upload failed", uploadError);
    return NextResponse.json({ error: "storage_upload_failed" }, { status: 502 });
  }

  const { data: inserted, error: insertError } = await supabase
    .from("exam_papers")
    .insert({
      id: paperId,
      owner_user_id: user.id,
      filename: parsed.value.filename,
      mime_type: parsed.value.mimeType,
      size_bytes: parsed.value.sizeBytes,
      storage_path: storagePath,
      status: "pending",
      grade_id: Number.isFinite(gradeId) ? gradeId : null,
      subject_id: subjectId || null,
    })
    .select("id, filename, mime_type, size_bytes, status, created_at")
    .single();
  if (insertError || !inserted) {
    await service.storage.from(BUCKET).remove([storagePath]).catch(() => undefined);
    console.error("POST /api/exams/papers insert failed", insertError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  // Xếp hàng sau khi đã ghi xong, vì job đọc lại hàng từ DB. Xếp hàng hỏng thì
  // đề nằm ở trạng thái `pending` và giáo viên bấm "thử lại" được, chứ không
  // mất tệp — nên đây là 202 kèm cảnh báo, không phải 500.
  try {
    await getQueue(QUEUE.examExtract).add(
      QUEUE.examExtract,
      { examPaperId: paperId },
      {
        jobId: examExtractJobId(paperId),
        removeOnComplete: true,
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
      },
    );
  } catch (queueError) {
    console.error("POST /api/exams/papers enqueue failed", queueError);
    return NextResponse.json({ item: inserted, warning: "queue_unavailable" }, { status: 202 });
  }

  return NextResponse.json({ item: inserted }, { status: 201 });
}
