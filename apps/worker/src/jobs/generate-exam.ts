import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildExam,
  parseExamBlueprint,
  parseExamQuestion,
  shuffleDeterministically,
  type ExamBlueprintV1,
  type ExamQuestionV1,
} from "@soanday/domain";
import { createServiceSupabase } from "../supabase.js";
import { renderExamBundle } from "../exams/render-exam-docx.js";

/**
 * Sinh đề kiểm tra từ một ma trận đã chốt.
 *
 * Job mỏng như job bóc đề: mọi luật ra đề nằm ở domain (`buildExam` →
 * `assembleFromBank` → `buildVariants`), ở đây chỉ còn I/O và chọn nguồn câu hỏi
 * theo chế độ giáo viên chọn.
 *
 * Ngân hàng thiếu câu KHÔNG làm job thất bại: đề vẫn sinh ra với số câu thực và
 * danh sách ô thiếu được ghi vào bản đặc tả lẫn `content.shortages`, để giáo
 * viên thấy rõ chỗ hụt thay vì nhận một lỗi không nói lên điều gì.
 */

const BUCKET = "exam-outputs";
const ZIP_CONTENT_TYPE = "application/zip";

export interface GenerateExamJob {
  examOutputId: string;
}

export interface GenerateExamHooks {
  db?: SupabaseClient;
}

export class ExamGenerationError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "ExamGenerationError";
  }
}

interface ClaimedOutput {
  id: string;
  ownerUserId: string;
  blueprintId: string;
  generationMode: string;
  variantCount: number;
  seed: string;
  shuffleQuestions: boolean;
  shuffleChoices: boolean;
}

export async function generateExam(
  { examOutputId }: GenerateExamJob,
  hooks?: GenerateExamHooks,
): Promise<void> {
  const db = hooks?.db ?? createServiceSupabase();
  const claimed = await claimOutput(db, examOutputId);
  // Không giành được nghĩa là job khác đang chạy hoặc đề đã xong — đường chạy
  // bình thường của at-least-once, không phải lỗi.
  if (!claimed) return;

  let storagePath: string | null = null;
  try {
    const blueprint = await loadBlueprint(db, claimed.blueprintId, claimed.ownerUserId);
    const questions = await loadQuestions(db, claimed);

    const exam = buildExam({
      blueprint,
      questions,
      seed: claimed.seed,
      variantCount: claimed.variantCount,
      shuffleQuestions: claimed.shuffleQuestions,
      shuffleChoices: claimed.shuffleChoices,
    });

    const bundle = await renderExamBundle(exam, blueprint);
    storagePath = `${claimed.ownerUserId}/${claimed.id}.zip`;
    const { error: uploadError } = await db.storage
      .from(BUCKET)
      .upload(storagePath, bundle, { contentType: ZIP_CONTENT_TYPE, upsert: true });
    if (uploadError) throw new ExamGenerationError("storage_upload_failed", uploadError.message);

    const { error: readyError } = await db
      .from("exam_outputs")
      .update({ status: "ready", error_code: null, content: exam, storage_path: storagePath })
      .eq("id", claimed.id);
    if (readyError) throw readyError;
  } catch (error) {
    const code = error instanceof ExamGenerationError ? error.code : "generation_failed";
    console.error("[worker] exam_generate_failed", examOutputId, code, error);
    if (storagePath) await db.storage.from(BUCKET).remove([storagePath]).catch(() => undefined);
    const { error: failError } = await db
      .from("exam_outputs")
      .update({ status: "failed", error_code: code })
      .eq("id", examOutputId);
    if (failError) console.error("[worker] exam_generate_failure_persist_failed", examOutputId, failError);
    throw error;
  }
}

async function claimOutput(db: SupabaseClient, examOutputId: string): Promise<ClaimedOutput | null> {
  const { data: output, error } = await db
    .from("exam_outputs")
    .select("id, owner_user_id, blueprint_id, status, updated_at, generation_mode, variant_count, seed, shuffle_questions, shuffle_choices")
    .eq("id", examOutputId)
    .single();
  if (error) throw error;
  if (!output || output.status === "ready") return null;

  const { data: claimed, error: claimError } = await db
    .from("exam_outputs")
    .update({ status: "processing", error_code: null })
    .eq("id", examOutputId)
    .eq("status", output.status)
    .eq("updated_at", output.updated_at)
    .select("id")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return null;

  return {
    id: output.id as string,
    ownerUserId: output.owner_user_id as string,
    blueprintId: output.blueprint_id as string,
    generationMode: output.generation_mode as string,
    variantCount: output.variant_count as number,
    seed: output.seed as string,
    shuffleQuestions: output.shuffle_questions as boolean,
    shuffleChoices: output.shuffle_choices as boolean,
  };
}

async function loadBlueprint(db: SupabaseClient, blueprintId: string, ownerUserId: string): Promise<ExamBlueprintV1> {
  const { data, error } = await db
    .from("exam_blueprints")
    .select("content, owner_user_id")
    .eq("id", blueprintId)
    .single();
  if (error) throw error;
  // Trigger ở DB đã chặn việc trỏ sang ma trận của người khác, nhưng job chạy
  // bằng service role nên kiểm lại một lần nữa: rẻ, và đây chính là chỗ nội dung
  // của người khác sẽ lọt vào đề nếu có gì sai.
  if (!data || data.owner_user_id !== ownerUserId) {
    throw new ExamGenerationError("blueprint_scope_mismatch", "Ma trận không thuộc về người tạo đề");
  }
  const parsed = parseExamBlueprint(data.content);
  if (!parsed.ok) throw new ExamGenerationError("invalid_blueprint", parsed.errors.join("; "));
  return parsed.value;
}

/**
 * Nguồn câu hỏi theo chế độ giáo viên chọn.
 *
 * `bank_random` bốc từ toàn bộ ngân hàng đã soát; `whole_paper` rút thăm TRỌN
 * một đề tham khảo rồi chỉ dùng câu của đề đó. Hai chế độ dùng AI chưa nối và
 * fail bằng mã riêng, thay vì lặng lẽ chạy như bốc ngẫu nhiên rồi để giáo viên
 * tưởng AI đã viết lại đề.
 */
async function loadQuestions(db: SupabaseClient, claimed: ClaimedOutput): Promise<ExamQuestionV1[]> {
  if (claimed.generationMode === "ai_rewrite" || claimed.generationMode === "ai_authored") {
    throw new ExamGenerationError("mode_not_available", `Chế độ ${claimed.generationMode} chưa hỗ trợ`);
  }

  let query = db
    .from("exam_questions")
    .select("body, exam_paper_id")
    .eq("owner_user_id", claimed.ownerUserId)
    .neq("review_status", "rejected")
    .limit(2000);

  if (claimed.generationMode === "whole_paper") {
    query = query.eq("exam_paper_id", await pickRandomPaper(db, claimed));
  }

  const { data, error } = await query;
  if (error) throw error;

  const questions: ExamQuestionV1[] = [];
  for (const row of data ?? []) {
    // Câu nào trong DB đã hỏng schema thì bỏ qua chứ không làm chết cả đề — nó
    // đơn giản không được bốc, và ô tương ứng sẽ báo thiếu.
    const parsed = parseExamQuestion(row.body);
    if (parsed.ok) questions.push(parsed.value);
    else console.warn("[worker] exam_generate_skipped_invalid_question", claimed.id, parsed.errors.slice(0, 2));
  }
  if (questions.length === 0) {
    throw new ExamGenerationError("empty_question_bank", "Ngân hàng câu hỏi chưa có câu nào dùng được");
  }
  return questions;
}

async function pickRandomPaper(db: SupabaseClient, claimed: ClaimedOutput): Promise<string> {
  const { data, error } = await db
    .from("exam_blueprint_papers")
    .select("exam_paper_id")
    .eq("blueprint_id", claimed.blueprintId);
  if (error) throw error;
  const paperIds = (data ?? []).map((row) => row.exam_paper_id as string);
  if (paperIds.length === 0) {
    throw new ExamGenerationError("no_reference_paper", "Ma trận chưa gắn đề tham khảo nào để rút thăm");
  }
  // Rút thăm tất định theo seed: bấm "bốc lại" (seed mới) mới đổi đề, còn chạy
  // lại cùng một bản ghi thì vẫn ra đúng đề cũ.
  return shuffleDeterministically(paperIds, claimed.seed)[0] as string;
}
