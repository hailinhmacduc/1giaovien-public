import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EXAM_EXTRACTION_JSON_SCHEMA,
  createGateway,
  parseExtractedExamQuestions,
  type AIGateway,
  type ExamExtraction,
} from "@soanday/ai-contracts";
import {
  cognitiveLevelsFor,
  toBankQuestions,
  type BankQuestionCandidate,
  type EducationLevelCode,
} from "@soanday/domain";
import { createServiceSupabase } from "../supabase.js";
import { gatewayUsage, logAiUsage } from "../ai-usage.js";
import {
  assertMaterialSourceBytes,
  extractDocxText,
  extractPdfTextPages,
  type MaterialTextPage,
} from "../materials/material-text.js";

/**
 * Bóc một đề kiểm tra giáo viên tải lên thành câu hỏi có cấu trúc.
 *
 * Đây là chỗ "đề tham khảo" biến từ một cục chữ thành thứ bốc được theo ma
 * trận. Job cố ý mỏng: mọi luật nằm ở domain (`toBankQuestions`) và
 * ai-contracts (`parseExtractedExamQuestions`), ở đây chỉ còn I/O.
 *
 * GIỚI HẠN ĐÃ BIẾT: chỉ đọc PDF có lớp chữ và DOCX. Ảnh chụp và PDF scan cần
 * OCR, chưa nối trong đợt này — hai loại đó fail với mã lỗi riêng để giao diện
 * bảo giáo viên tải bản khác hoặc nhập tay, chứ không im lặng trả về 0 câu.
 */

const BUCKET = "exam-papers";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
/** Cắt bớt trước khi đưa cho model: một đề thật hiếm khi dài hơn chừng này. */
const MAX_PROMPT_CHARS = 60_000;
const LEASE_MINUTES = 5;

export interface ExtractExamPaperJob {
  examPaperId: string;
}

export interface ExtractExamPaperHooks {
  /** Bơm gateway giả trong test. */
  gateway?: AIGateway;
  /** Bơm client Supabase trong test tích hợp. */
  db?: SupabaseClient;
}

export class ExamExtractionError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "ExamExtractionError";
  }
}

interface ClaimedPaper {
  id: string;
  ownerUserId: string;
  storagePath: string;
  mimeType: string;
  educationLevel: EducationLevelCode;
}

export async function extractExamPaper(
  { examPaperId }: ExtractExamPaperJob,
  hooks?: ExtractExamPaperHooks,
): Promise<void> {
  const db = hooks?.db ?? createServiceSupabase();
  const claimed = await claimPaper(db, examPaperId);
  // Không giành được nghĩa là job khác đang chạy hoặc đề đã xong — đây là đường
  // chạy bình thường của at-least-once, không phải lỗi.
  if (!claimed) return;

  try {
    const pages = await readPages(db, claimed);
    const text = pages
      .map((page) => page.text.replace(/\s+/gu, " ").trim())
      .filter(Boolean)
      .join("\n\n")
      .slice(0, MAX_PROMPT_CHARS);
    if (!text) {
      throw new ExamExtractionError(
        "no_text_layer",
        "Tệp không có lớp chữ đọc được (ảnh chụp hoặc PDF scan)",
      );
    }

    const gateway = hooks?.gateway ?? createGateway();
    let extraction: ExamExtraction;
    let aiSucceeded = false;
    try {
      extraction = await extractWithRepair(gateway, text, claimed.educationLevel);
      aiSucceeded = true;
    } finally {
      await logExtractionUsage(db, claimed.ownerUserId, gateway, aiSucceeded);
    }

    const intake = toBankQuestions(extraction, { examPaperId: claimed.id, idFor: () => randomUUID() });
    if (intake.accepted.length === 0) {
      throw new ExamExtractionError(
        "no_valid_question",
        `Không câu nào hợp lệ (bị loại ${intake.rejected.length} câu)`,
      );
    }
    if (intake.rejected.length > 0) {
      // Không chặn cả mẻ, nhưng phải để lại dấu vết: đây là nơi duy nhất biết
      // câu nào model trả về sai và sai chỗ nào.
      console.warn("[worker] exam_extract_rejected", examPaperId, JSON.stringify(intake.rejected.slice(0, 5)));
    }

    const inserted = await insertQuestions(db, claimed.ownerUserId, claimed.id, intake.accepted);

    const { error: readyError } = await db
      .from("exam_papers")
      .update({
        status: "ready",
        error_code: null,
        page_count: pages.length,
        extracted_question_count: inserted,
        // Trùng trong cùng mẻ, cộng với trùng câu đã có sẵn trong ngân hàng.
        skipped_duplicate_count: intake.duplicateCount + (intake.accepted.length - inserted),
        lease_token: null,
        lease_expires_at: null,
      })
      .eq("id", claimed.id);
    if (readyError) throw readyError;
  } catch (error) {
    const code = error instanceof ExamExtractionError ? error.code : "extraction_failed";
    console.error("[worker] exam_extract_failed", examPaperId, code, error);
    const { error: failError } = await db
      .from("exam_papers")
      .update({ status: "failed", error_code: code, lease_token: null, lease_expires_at: null })
      .eq("id", examPaperId);
    if (failError) console.error("[worker] exam_extract_failure_persist_failed", examPaperId, failError);
    throw error;
  }
}

/**
 * Giành quyền xử lý bằng compare-and-swap trên (status, updated_at) — cùng cách
 * generate-derivative đang dùng. Hai worker cùng nhận một job thì chỉ một cái
 * cập nhật thành công, cái còn lại thấy 0 hàng và thoát êm.
 */
async function claimPaper(db: SupabaseClient, examPaperId: string): Promise<ClaimedPaper | null> {
  const { data: paper, error } = await db
    .from("exam_papers")
    .select("id, owner_user_id, storage_path, mime_type, status, updated_at, grade_id")
    .eq("id", examPaperId)
    .single();
  if (error) throw error;
  if (!paper || paper.status === "ready") return null;

  const { data: claimed, error: claimError } = await db
    .from("exam_papers")
    .update({
      status: "processing",
      error_code: null,
      lease_token: randomUUID(),
      lease_expires_at: new Date(Date.now() + LEASE_MINUTES * 60_000).toISOString(),
    })
    .eq("id", examPaperId)
    .eq("status", paper.status)
    .eq("updated_at", paper.updated_at)
    .select("id")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return null;

  return {
    id: paper.id as string,
    ownerUserId: paper.owner_user_id as string,
    storagePath: paper.storage_path as string,
    mimeType: paper.mime_type as string,
    educationLevel: await resolveEducationLevel(db, paper.grade_id as number | null),
  };
}

/**
 * Khung mức độ phải khớp cấp học, nếu không model sẽ gắn "VDC" cho đề tiểu học.
 * Không biết lớp thì mặc định THCS (4 mức) — khung rộng hơn, giáo viên sửa lại
 * ở bước soát, còn hơn chặn mất câu.
 */
async function resolveEducationLevel(db: SupabaseClient, gradeId: number | null): Promise<EducationLevelCode> {
  if (gradeId === null) return "lower_secondary";
  const { data } = await db.from("grades").select("education_level_code").eq("id", gradeId).maybeSingle();
  return (data?.education_level_code as EducationLevelCode | undefined) ?? "lower_secondary";
}

async function readPages(db: SupabaseClient, paper: ClaimedPaper): Promise<MaterialTextPage[]> {
  if (paper.mimeType === "image/jpeg" || paper.mimeType === "image/png") {
    throw new ExamExtractionError(
      "image_needs_ocr",
      "Ảnh chụp đề chưa bóc được tự động, hãy tải bản PDF hoặc Word",
    );
  }

  const { data: blob, error } = await db.storage.from(BUCKET).download(paper.storagePath);
  if (error) throw error;
  const buffer = Buffer.from(await blob.arrayBuffer());
  assertMaterialSourceBytes(buffer.byteLength);

  if (paper.mimeType === "application/pdf") return extractPdfTextPages(buffer);
  if (paper.mimeType === DOCX_MIME) {
    const zip = await JSZip.loadAsync(buffer);
    return [{ pageNumber: 1, text: await extractDocxText(zip) }];
  }
  throw new ExamExtractionError("unsupported_mime", `Không đọc được loại tệp ${paper.mimeType}`);
}

/**
 * Một lần sửa, đúng luật §2 của AGENTS.md: model sai schema thì được nhắc lại
 * kèm danh sách lỗi đúng một lần, sau đó fail với mã lỗi chuẩn hoá.
 */
async function extractWithRepair(
  gateway: AIGateway,
  text: string,
  educationLevel: EducationLevelCode,
): Promise<ExamExtraction> {
  const levels = cognitiveLevelsFor(educationLevel);
  const baseInput = {
    // Marker snake_case theo quy ước của repo: adapter `fake` rẽ nhánh theo
    // `task`, nên câu lệnh tiếng Việt ở đây sẽ làm bản offline trả về sai shape.
    task: "extract_exam_questions",
    allowedLevels: levels,
    instruction: "Bóc từng câu hỏi trong đề kiểm tra dưới đây thành dữ liệu có cấu trúc.",
    rules: [
      `Chỉ dùng các mức độ sau, đúng theo cấp học: ${levels.join(", ")}.`,
      "Giữ nguyên văn câu hỏi và các phương án; không viết lại, không sửa số liệu.",
      // Đề mới tự đánh số và tự in điểm; giữ lại tiền tố cũ thì bản in ra thành
      // "Câu 5. Câu 1. …". Domain cũng cắt lại lần nữa, vì prompt có thể bị bỏ qua.
      "KHÔNG chép số thứ tự và số điểm vào nội dung câu: bỏ 'Câu 1.', 'Bài 2.', '(2,0 điểm)' ở đầu.",
      "Dạng Đúng/Sai phải có đúng 4 ý a, b, c, d.",
      "Điểm mỗi câu là bội số của 0,25.",
      "Chủ đề ghi theo mạch nội dung của môn, không ghi 'Câu 1' hay 'Phần I'.",
      "Không chắc chủ đề thì đặt topicConfidence là 'low', đừng đoán bừa.",
      "Bỏ qua phần đầu đề, chữ ký, hướng dẫn làm bài — chỉ lấy câu hỏi.",
    ],
    examText: text,
  };

  try {
    const raw = await gateway.generateStructured("fast_json", baseInput, EXAM_EXTRACTION_JSON_SCHEMA);
    const parsed = parseExtractedExamQuestions(raw);
    if (parsed.ok) return parsed.value;

    const repaired = await gateway.generateStructured(
      "fast_json",
      { ...baseInput, previousOutputErrors: parsed.errors },
      EXAM_EXTRACTION_JSON_SCHEMA,
    );
    const reparsed = parseExtractedExamQuestions(repaired);
    if (reparsed.ok) return reparsed.value;
    throw new ExamExtractionError("invalid_model_output", reparsed.errors.join("; "));
  } catch (error) {
    if (error instanceof ExamExtractionError) throw error;
    throw new ExamExtractionError("ai_call_failed", error instanceof Error ? error.message : String(error));
  }
}

/**
 * Trùng với câu đã có trong ngân hàng thì bỏ qua, không làm hỏng cả mẻ: bảng có
 * unique (owner_user_id, dedupe_key), nên `ignoreDuplicates` biến va chạm thành
 * chuyện bình thường. Trả về số hàng THỰC SỰ được thêm.
 */
async function insertQuestions(
  db: SupabaseClient,
  ownerUserId: string,
  examPaperId: string,
  accepted: readonly BankQuestionCandidate[],
): Promise<number> {
  const rows = accepted.map((entry) => ({
    id: entry.question.id,
    owner_user_id: ownerUserId,
    exam_paper_id: examPaperId,
    topic: entry.question.topic,
    cognitive_level: entry.question.cognitiveLevel,
    format: entry.question.format,
    points: entry.question.points,
    body: entry.question,
    source_page: entry.question.provenance.page ?? null,
    review_status: entry.needsReview ? "needs_review" : "approved",
    dedupe_key: entry.dedupeKey,
  }));

  const { data, error } = await db
    .from("exam_questions")
    .upsert(rows, { onConflict: "owner_user_id,dedupe_key", ignoreDuplicates: true })
    .select("id");
  if (error) throw error;
  return data?.length ?? 0;
}

/**
 * Ghi lượt gọi AI vào ai_usage_events như mọi job AI khác, để trang quota của
 * admin thấy được. ai_usage_events bắt buộc organization_id, mà đề tải lên chỉ
 * gắn với người dùng — lấy tổ chức đầu tiên của họ; không có thì bỏ qua log,
 * không làm hỏng việc bóc đề.
 */
async function logExtractionUsage(
  db: SupabaseClient,
  userId: string,
  gateway: AIGateway,
  success: boolean,
): Promise<void> {
  const { data } = await db
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!data) return;
  await logAiUsage(db, {
    organizationId: data.organization_id as string,
    userId,
    provider: process.env.AI_PROVIDER ?? "fake",
    alias: "fast_json",
    success,
    usage: gatewayUsage(gateway),
  });
}
