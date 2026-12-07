import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { defaultAuthoringSpec, parseExamBlueprint, type EducationLevelCode } from "@soanday/domain";
import { QUEUE, getFlowProducer, getQueue } from "../../../../lib/queue.js";
import { examGenerateJobId } from "../../../../lib/exams/blueprint-input.js";
import { saveBlueprint } from "../../../../lib/exams/save-blueprint.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { assertEntitlement } from "../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../lib/billing/errors.js";
import {
  authoringFailureCode,
  authoringJobsForBlueprint,
  examAuthorJobId,
  parseAuthoringRequest,
  type AuthoringJobPlan,
} from "../../../../lib/exams/authoring-input.js";

/**
 * AI soạn câu hỏi từ kho giáo án vào ngân hàng câu hỏi.
 *
 * `POST` xếp một job cho mỗi bài, `GET ?ids=` báo tiến độ. Không có bảng riêng
 * cho lượt soạn: kết quả thật nằm ở `exam_questions`, còn trạng thái đang chạy
 * lấy từ BullMQ — job được giữ lại 1 giờ sau khi xong để màn hình kịp đọc.
 */

const KEEP_FINISHED_JOB_SECONDS = 3600;

async function currentUserId(supabase: Awaited<ReturnType<typeof createServerSupabase>>) {
  try {
    const { data } = await supabase.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

type OwnedVersion = { versionId: string; title: string; educationLevel: EducationLevelCode };

/**
 * Chỉ nhận phiên bản giáo án của CHÍNH người gọi. RLS của lesson_plans chỉ chặn
 * theo tổ chức nên phải lọc owner_user_id tường minh; worker còn kiểm lại lần nữa.
 */
async function loadOwnedVersions(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  userId: string,
  versionIds: readonly string[],
): Promise<OwnedVersion[] | null> {
  const { data: versions, error: versionError } = await supabase
    .from("lesson_plan_versions")
    .select("id, lesson_plan_id")
    .in("id", [...versionIds]);
  if (versionError) throw versionError;
  if (!versions || versions.length !== versionIds.length) return null;

  const lessonIds = [...new Set(versions.map((version) => version.lesson_plan_id as string))];
  const { data: lessons, error: lessonError } = await supabase
    .from("lesson_plans")
    .select("id, title, education_level_code")
    .eq("owner_user_id", userId)
    .is("deleted_at", null)
    .in("id", lessonIds);
  if (lessonError) throw lessonError;
  const lessonById = new Map((lessons ?? []).map((lesson) => [lesson.id as string, lesson]));

  const owned: OwnedVersion[] = [];
  for (const versionId of versionIds) {
    const version = versions.find((row) => row.id === versionId);
    const lesson = version ? lessonById.get(version.lesson_plan_id as string) : undefined;
    if (!lesson) return null;
    owned.push({
      versionId,
      title: lesson.title as string,
      educationLevel: lesson.education_level_code as EducationLevelCode,
    });
  }
  return owned;
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const userId = await currentUserId(supabase);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // Cùng quyền với tính năng đề kiểm tra cũ: soạn câu bằng AI là tạo đề.
  try {
    await assertEntitlement(createServiceSupabase(), { userId, featureKey: "test.create" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = parseAuthoringRequest(payload);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_request", issues: parsed.errors }, { status: 400 });

  let plans: AuthoringJobPlan[];
  // Có giá trị = sinh đề ngay sau khi soạn xong, từ ma trận này.
  let chained: { blueprintId: string; variantCount: number } | null = null;
  try {
    if (parsed.value.mode === "bank") {
      const owned = await loadOwnedVersions(supabase, userId, parsed.value.lessonPlanVersionIds);
      if (!owned) return NextResponse.json({ error: "lesson_not_owned" }, { status: 403 });
      plans = owned.map((lesson) => ({
        lessonPlanVersionId: lesson.versionId,
        topic: lesson.title,
        spec: defaultAuthoringSpec(lesson.educationLevel),
      }));
    } else if (parsed.value.mode === "quick") {
      const draft = parsed.value.draft;
      // Kiểm quyền với giáo án TRƯỚC khi lưu ma trận, để yêu cầu bị từ chối không để lại gì.
      const versionIds = [...new Set(draft.topics.flatMap((topic) => topic.lessonPlanVersionIds))];
      if (!(await loadOwnedVersions(supabase, userId, versionIds))) {
        return NextResponse.json({ error: "lesson_not_owned" }, { status: 403 });
      }
      const saved = await saveBlueprint(supabase, userId, draft);
      if (!saved.ok) return NextResponse.json(saved.body, { status: saved.status });
      const blueprint = parseExamBlueprint(saved.item.content);
      if (!blueprint.ok) return NextResponse.json({ error: "invalid_blueprint", issues: blueprint.errors }, { status: 400 });
      plans = authoringJobsForBlueprint(blueprint.value);
      chained = { blueprintId: saved.item.id, variantCount: parsed.value.variantCount };
    } else {
      // Đọc qua client RLS: exam_blueprints chỉ mở cho chủ sở hữu.
      const { data: row, error } = await supabase
        .from("exam_blueprints")
        .select("content")
        .eq("id", parsed.value.blueprintId)
        .maybeSingle();
      if (error) throw error;
      if (!row) return NextResponse.json({ error: "blueprint_not_found" }, { status: 404 });
      const blueprint = parseExamBlueprint(row.content);
      if (!blueprint.ok) return NextResponse.json({ error: "invalid_blueprint", issues: blueprint.errors }, { status: 400 });
      plans = authoringJobsForBlueprint(blueprint.value);
      if (plans.length === 0) return NextResponse.json({ error: "blueprint_has_no_lessons" }, { status: 400 });
      const owned = await loadOwnedVersions(supabase, userId, [...new Set(plans.map((plan) => plan.lessonPlanVersionId))]);
      if (!owned) return NextResponse.json({ error: "lesson_not_owned" }, { status: 403 });
      if (parsed.value.generate) {
        chained = { blueprintId: parsed.value.blueprintId, variantCount: parsed.value.generate.variantCount };
      }
    }
  } catch (error) {
    console.error("POST /api/exams/authoring lookup failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  const childOptions = {
    attempts: 2,
    backoff: { type: "exponential" as const, delay: 10_000 },
    removeOnComplete: { age: KEEP_FINISHED_JOB_SECONDS },
    removeOnFail: { age: KEEP_FINISHED_JOB_SECONDS },
  };
  const jobs = plans.map((plan) => ({ id: examAuthorJobId(), plan }));
  const jobSummaries = jobs.map(({ id, plan }) => ({ id, topic: plan.topic, lessonPlanVersionId: plan.lessonPlanVersionId }));

  // "Tạo đề nhanh": soạn xong mới sinh đề. Chuỗi này nằm ở BullMQ (job cha chạy
  // sau khi mọi job con xong) chứ không ở trình duyệt, nên đóng tab vẫn ra đề.
  if (chained) {
    const { data: output, error: outputError } = await supabase
      .from("exam_outputs")
      .insert({
        owner_user_id: userId,
        blueprint_id: chained.blueprintId,
        status: "queued",
        generation_mode: "bank_random",
        variant_count: chained.variantCount,
        seed: randomUUID(),
        shuffle_questions: true,
        shuffle_choices: true,
      })
      .select("id, status, generation_mode, variant_count, created_at")
      .single();
    if (outputError || !output) {
      console.error("POST /api/exams/authoring output insert failed", outputError);
      return NextResponse.json({ error: "internal_error" }, { status: 500 });
    }
    try {
      await getFlowProducer().add({
        name: QUEUE.examGenerate,
        queueName: QUEUE.examGenerate,
        data: { examOutputId: output.id },
        opts: {
          jobId: examGenerateJobId(output.id as string),
          attempts: 3,
          backoff: { type: "exponential", delay: 5_000 },
          removeOnComplete: true,
        },
        children: jobs.map(({ id, plan }) => ({
          name: QUEUE.examAuthor,
          queueName: QUEUE.examAuthor,
          data: { ownerUserId: userId, ...plan },
          // Một bài soạn hỏng không được chặn cả đề: đề vẫn sinh từ những gì đã có,
          // ô nào thiếu thì bản đặc tả ghi rõ.
          opts: { ...childOptions, jobId: id, ignoreDependencyOnFailure: true },
        })),
      });
    } catch (queueError) {
      console.error("POST /api/exams/authoring flow enqueue failed", queueError);
      await supabase.from("exam_outputs").update({ status: "failed", error_code: "queue_unavailable" }).eq("id", output.id);
      return NextResponse.json({ error: "queue_unavailable" }, { status: 503 });
    }
    return NextResponse.json({ jobs: jobSummaries, output }, { status: 202 });
  }

  try {
    const queue = getQueue(QUEUE.examAuthor);
    await queue.addBulk(jobs.map(({ id, plan }) => ({
      name: QUEUE.examAuthor,
      data: { ownerUserId: userId, ...plan },
      opts: { ...childOptions, jobId: id },
    })));
    return NextResponse.json({ jobs: jobSummaries }, { status: 202 });
  } catch (queueError) {
    console.error("POST /api/exams/authoring enqueue failed", queueError);
    return NextResponse.json({ error: "queue_unavailable" }, { status: 503 });
  }
}

export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const userId = await currentUserId(supabase);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const ids = (new URL(request.url).searchParams.get("ids") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.startsWith("exam-author-"))
    .slice(0, 20);
  if (ids.length === 0) return NextResponse.json({ items: [] });

  try {
    const queue = getQueue(QUEUE.examAuthor);
    const items = await Promise.all(ids.map(async (id) => {
      const job = await queue.getJob(id);
      // Job của người khác trả về y như job không tồn tại: không để lộ id nào có thật.
      if (!job || (job.data as { ownerUserId?: string }).ownerUserId !== userId) {
        return { id, state: "missing" as const };
      }
      const state = await job.getState();
      if (state === "completed") {
        return { id, state: "completed" as const, result: job.returnvalue as { inserted: number; rejected: number; duplicates: number } };
      }
      if (state === "failed") return { id, state: "failed" as const, errorCode: authoringFailureCode(job.failedReason) };
      return { id, state: "running" as const };
    }));
    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET /api/exams/authoring failed", error);
    return NextResponse.json({ error: "queue_unavailable" }, { status: 503 });
  }
}
