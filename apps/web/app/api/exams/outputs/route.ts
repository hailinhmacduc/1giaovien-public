import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { QUEUE, getQueue } from "../../../../lib/queue.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { examGenerateJobId, parseExamOutputRequest } from "../../../../lib/exams/blueprint-input.js";

/**
 * Sinh đề từ một ma trận đã lưu, và liệt kê các lượt đã sinh.
 *
 * Mỗi lần bấm là MỘT hàng mới với seed mới — đó chính là "bốc lại đề khác". Giữ
 * lại các lượt cũ để giáo viên in lại đúng đề đã phát cho lớp, thay vì sinh đè
 * lên và mất bản đã dùng.
 */

async function currentUserId(supabase: Awaited<ReturnType<typeof createServerSupabase>>) {
  try {
    const { data } = await supabase.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    // getUser ném AuthSessionMissingError khi không có phiên — đó là 401.
    return null;
  }
}

export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  if (!(await currentUserId(supabase))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const blueprintId = new URL(request.url).searchParams.get("blueprintId");
  let query = supabase
    .from("exam_outputs")
    .select("id, blueprint_id, status, generation_mode, variant_count, error_code, content, storage_path, created_at")
    .order("created_at", { ascending: false })
    .limit(20);
  if (blueprintId) query = query.eq("blueprint_id", blueprintId);

  const { data, error } = await query;
  if (error) {
    console.error("GET /api/exams/outputs failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [] });
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const userId = await currentUserId(supabase);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = parseExamOutputRequest(payload);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_request", issues: parsed.errors }, { status: 400 });

  const { data: inserted, error: insertError } = await supabase
    .from("exam_outputs")
    .insert({
      owner_user_id: userId,
      blueprint_id: parsed.value.blueprintId,
      status: "queued",
      generation_mode: parsed.value.generationMode,
      variant_count: parsed.value.variantCount,
      // Seed do máy chủ đặt. Trigger exam_outputs_before_write cũng chặn việc
      // trỏ sang ma trận của người khác, nên hàng lạ không bao giờ tạo được.
      seed: randomUUID(),
      shuffle_questions: parsed.value.shuffleQuestions,
      shuffle_choices: parsed.value.shuffleChoices,
    })
    .select("id, status, generation_mode, variant_count, created_at")
    .single();
  if (insertError || !inserted) {
    console.error("POST /api/exams/outputs insert failed", insertError);
    // Trỏ sang ma trận của người khác thì trigger ném 42501 — yêu cầu sai, không
    // phải lỗi máy chủ.
    const forbidden = (insertError as { code?: string } | null)?.code === "42501";
    return NextResponse.json(
      { error: forbidden ? "blueprint_not_owned" : "internal_error" },
      { status: forbidden ? 403 : 500 },
    );
  }

  try {
    await getQueue(QUEUE.examGenerate).add(
      QUEUE.examGenerate,
      { examOutputId: inserted.id },
      {
        jobId: examGenerateJobId(inserted.id as string),
        removeOnComplete: true,
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
      },
    );
  } catch (queueError) {
    console.error("POST /api/exams/outputs enqueue failed", queueError);
    // Hàng đã ghi và đang ở `queued`, bấm lại là xếp hàng lại được — không mất gì.
    return NextResponse.json({ item: inserted, warning: "queue_unavailable" }, { status: 202 });
  }

  return NextResponse.json({ item: inserted }, { status: 201 });
}
