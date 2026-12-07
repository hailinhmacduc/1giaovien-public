import { z } from "zod";

/**
 * Kiểm đầu vào cho luồng đề kiểm tra.
 *
 * Giới hạn ở đây phải khớp với migration 0170 và với `storage.buckets`: bucket
 * `exam-papers` cũng khai mime + 20 MB. Hai chỗ cùng chặn là cố ý — bucket là
 * lưới cuối, còn ở đây mới nói được câu tiếng Việt cho giáo viên.
 */

export const MAX_EXAM_PAPER_BYTES = 20 * 1024 * 1024;

export const EXAM_PAPER_ACCEPTED_MIME = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/jpeg",
  "image/png",
] as const;

export type ExamPaperUploadError = "unsupported_type" | "file_too_large" | "empty_file";

export interface ExamPaperUpload {
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export function parseExamPaperUpload(
  file: File,
): { ok: true; value: ExamPaperUpload } | { ok: false; error: ExamPaperUploadError } {
  if (!(EXAM_PAPER_ACCEPTED_MIME as readonly string[]).includes(file.type)) {
    return { ok: false, error: "unsupported_type" };
  }
  if (file.size <= 0) return { ok: false, error: "empty_file" };
  if (file.size > MAX_EXAM_PAPER_BYTES) return { ok: false, error: "file_too_large" };
  return {
    ok: true,
    value: { filename: file.name.slice(0, 255), mimeType: file.type, sizeBytes: file.size },
  };
}

/**
 * Đường dẫn trong bucket. Tên tệp do id sinh ra chứ KHÔNG lấy từ tên người dùng
 * đặt: tên tệp là dữ liệu không tin được, ghép thẳng vào đường dẫn là mở đường
 * cho `../` leo ra khỏi thư mục của chủ sở hữu.
 */
export function examPaperStoragePath(ownerUserId: string, paperId: string, filename: string): string {
  const fromName = filename.includes(".") ? filename.split(".").pop() ?? "" : "";
  const extension = /^[a-z0-9]{1,5}$/iu.test(fromName) ? fromName.toLowerCase() : "bin";
  return `${ownerUserId}/${paperId}.${extension}`;
}

/**
 * Xếp các mức độ theo đúng thứ tự khó tăng dần của thông tư.
 *
 * Bảng độ phủ được đọc từ trái sang phải như một ma trận đề, nên thứ tự cột là
 * thông tin chứ không phải trang trí: lấy thứ tự mà dữ liệu tình cờ trả về sẽ
 * cho ra những cột kiểu "TH | VD | NB" và giáo viên đọc sai độ khó.
 *
 * Mã lạ được đẩy xuống cuối chứ không bị bỏ — mất cột im lặng còn tệ hơn.
 */
export function sortCognitiveLevels(levels: readonly string[]): string[] {
  const order = ["M1", "M2", "M3", "NB", "TH", "VD", "VDC"];
  const rank = (level: string) => {
    const index = order.indexOf(level);
    return index < 0 ? order.length : index;
  };
  return [...levels].sort((left, right) => rank(left) - rank(right) || left.localeCompare(right, "vi"));
}

/**
 * Job id cho hàng đợi bóc đề.
 *
 * Dùng chính id của đề để một lần tải lên chỉ sinh đúng một job, kể cả khi
 * request bị gửi lại. Dấu gạch ngang chứ KHÔNG phải dấu hai chấm: BullMQ từ
 * chối job id có ":" ("Custom Id cannot contain :") vì nó dùng ký tự đó làm dấu
 * phân cách khoá Redis — và lỗi đó chỉ lộ ra lúc chạy thật, không lộ lúc build.
 */
export function examExtractJobId(paperId: string): string {
  return `exam-extract-${paperId}`;
}

export type ExamQuestionReviewFilter = "needs_review" | "approved" | "rejected" | "all";

export interface ExamQuestionFilters {
  reviewStatus: ExamQuestionReviewFilter;
  topic: string | null;
  cognitiveLevel: string | null;
  examPaperId: string | null;
}

const REVIEW_FILTERS: readonly ExamQuestionReviewFilter[] = ["needs_review", "approved", "rejected", "all"];
const COGNITIVE_LEVELS = ["M1", "M2", "M3", "NB", "TH", "VD", "VDC"] as const;

/**
 * Mặc định mở ra là danh sách câu CẦN SOÁT, không phải toàn bộ ngân hàng: việc
 * gấp của giáo viên ngay sau khi tải đề lên là xác nhận nhãn AI gắn.
 */
export function parseExamQuestionFilters(params: URLSearchParams): ExamQuestionFilters {
  const requested = params.get("reviewStatus");
  const reviewStatus = REVIEW_FILTERS.includes(requested as ExamQuestionReviewFilter)
    ? (requested as ExamQuestionReviewFilter)
    : "needs_review";
  const topic = params.get("topic")?.trim();
  const level = params.get("cognitiveLevel")?.trim();
  const paperId = params.get("examPaperId")?.trim();
  return {
    reviewStatus,
    topic: topic ? topic.slice(0, 200) : null,
    cognitiveLevel: (COGNITIVE_LEVELS as readonly string[]).includes(level ?? "") ? (level as string) : null,
    examPaperId: paperId || null,
  };
}

/**
 * Giáo viên chỉ được sửa NHÃN, không được thay nội dung câu hỏi qua đường này.
 * `body` là bản ExamQuestionV1 đã qua validate của domain; cho client ghi đè
 * thẳng vào đó là mở cửa cho dữ liệu không qua cổng nào.
 */
const questionPatchSchema = z
  .object({
    topic: z.string().trim().min(1).max(200).optional(),
    cognitiveLevel: z.enum(COGNITIVE_LEVELS).optional(),
    reviewStatus: z.enum(["needs_review", "approved", "rejected"]).optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: "Không có gì để sửa" });

export type ExamQuestionPatch = z.infer<typeof questionPatchSchema>;

export function parseExamQuestionPatch(
  input: unknown,
): { ok: true; value: ExamQuestionPatch } | { ok: false; errors: string[] } {
  const parsed = questionPatchSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(gốc)"}: ${issue.message}`) };
}
