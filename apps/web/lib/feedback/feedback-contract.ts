/**
 * Hình dạng một góp ý gửi từ nút "Góp ý" neo ở mọi trang.
 *
 * Ba loại góp ý mang ba bộ trường khác nhau — báo lỗi cần mức độ + chỗ gặp,
 * đề xuất chỉ cần "thêm mới hay cải thiện", góp ý khác chỉ có một ô nội dung —
 * nên chuẩn hoá ở một chỗ để biểu mẫu (client), API và ràng buộc trong
 * migration 0184 nói đúng cùng một thứ. File này KHÔNG import server-only để
 * component "use client" dùng chung được nhãn và hạn mức.
 */

export const FEEDBACK_KINDS = ["bug", "idea", "other"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_SEVERITIES = ["minor", "slows_work", "blocking"] as const;
export type FeedbackSeverity = (typeof FEEDBACK_SEVERITIES)[number];

export const FEEDBACK_IDEA_KINDS = ["new_feature", "improve_existing"] as const;
export type FeedbackIdeaKind = (typeof FEEDBACK_IDEA_KINDS)[number];

export const FEEDBACK_KIND_LABELS: Record<FeedbackKind, string> = {
  bug: "Báo lỗi",
  idea: "Đề xuất",
  other: "Góp ý khác",
};

export const FEEDBACK_SEVERITY_LABELS: Record<FeedbackSeverity, string> = {
  minor: "Khó chịu chút",
  slows_work: "Làm chậm việc",
  blocking: "Không dùng được",
};

export const FEEDBACK_IDEA_KIND_LABELS: Record<FeedbackIdeaKind, string> = {
  new_feature: "Thêm chức năng mới",
  improve_existing: "Cải thiện chức năng đang có",
};

/**
 * Các khu vực giáo viên chọn khi báo lỗi. Ô "Chỗ nào trong app" tự điền theo
 * trang đang mở, nên thứ tự ở đây chỉ là thứ tự hiển thị.
 */
export const FEEDBACK_AREAS = [
  "Tổng quan",
  "Soạn giáo án",
  "Slide bài giảng",
  "Kiểm tra & phiếu học tập",
  "Thời khoá biểu",
  "Sổ chủ nhiệm",
  "Kho học liệu",
  "Kho tiện ích",
  "Mầm non",
  "Tài khoản & thanh toán",
  "Chỗ khác",
] as const;

export const FEEDBACK_DAILY_LIMIT = 5;
export const FEEDBACK_MAX_ATTACHMENTS = 3;
export const FEEDBACK_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const FEEDBACK_BODY_MIN = 15;
export const FEEDBACK_BODY_MAX = 4000;
export const FEEDBACK_TITLE_MAX = 80;
export const FEEDBACK_CONTACT_MAX = 80;
export const FEEDBACK_ATTACHMENT_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;

export type FeedbackInput = {
  kind: FeedbackKind;
  severity: FeedbackSeverity | null;
  ideaKind: FeedbackIdeaKind | null;
  area: string | null;
  title: string | null;
  body: string;
  contact: string | null;
  pagePath: string | null;
  userAgent: string | null;
  viewport: string | null;
};

export type FeedbackInputError =
  | "invalid_kind"
  | "invalid_severity"
  | "invalid_idea_kind"
  | "title_required"
  | "title_too_long"
  | "body_too_short"
  | "body_too_long";

export type FeedbackParseResult =
  | { ok: true; value: FeedbackInput }
  | { ok: false; error: FeedbackInputError };

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/**
 * Đọc một góp ý thô (FormData đã chuyển thành object) thành bản ghi hợp lệ.
 *
 * Trường nào không thuộc loại đang chọn thì bỏ hẳn chứ không giữ lại: giáo
 * viên đổi từ "Báo lỗi" sang "Góp ý khác" rồi mới gửi, nếu bê theo mức độ lỗi
 * cũ thì ràng buộc `platform_feedback_other_shape_check` sẽ chặn và cả góp ý
 * mất trắng.
 */
export function parseFeedbackInput(raw: Record<string, unknown>): FeedbackParseResult {
  const kind = raw.kind;
  if (typeof kind !== "string" || !FEEDBACK_KINDS.includes(kind as FeedbackKind)) {
    return { ok: false, error: "invalid_kind" };
  }
  const feedbackKind = kind as FeedbackKind;

  let severity: FeedbackSeverity | null = null;
  let area: string | null = null;
  if (feedbackKind === "bug") {
    const value = raw.severity;
    if (typeof value !== "string" || !FEEDBACK_SEVERITIES.includes(value as FeedbackSeverity)) {
      return { ok: false, error: "invalid_severity" };
    }
    severity = value as FeedbackSeverity;
    area = text(raw.area, 120);
  }

  let ideaKind: FeedbackIdeaKind | null = null;
  if (feedbackKind === "idea") {
    const value = raw.ideaKind;
    if (typeof value !== "string" || !FEEDBACK_IDEA_KINDS.includes(value as FeedbackIdeaKind)) {
      return { ok: false, error: "invalid_idea_kind" };
    }
    ideaKind = value as FeedbackIdeaKind;
  }

  let title: string | null = null;
  let contact: string | null = null;
  if (feedbackKind !== "other") {
    if (typeof raw.title === "string" && raw.title.trim().length > FEEDBACK_TITLE_MAX) {
      return { ok: false, error: "title_too_long" };
    }
    title = text(raw.title, FEEDBACK_TITLE_MAX);
    if (!title) return { ok: false, error: "title_required" };
    contact = text(raw.contact, FEEDBACK_CONTACT_MAX);
  }

  const body = typeof raw.body === "string" ? raw.body.trim() : "";
  if (body.length < FEEDBACK_BODY_MIN) return { ok: false, error: "body_too_short" };
  if (body.length > FEEDBACK_BODY_MAX) return { ok: false, error: "body_too_long" };

  return {
    ok: true,
    value: {
      kind: feedbackKind,
      severity,
      ideaKind,
      area,
      title,
      body,
      contact,
      pagePath: text(raw.pagePath, 300),
      userAgent: text(raw.userAgent, 400),
      viewport: text(raw.viewport, 40),
    },
  };
}

export type FeedbackFailure = FeedbackInputError | "daily_limit_reached" | "attachment_rejected" | "unauthorized" | "internal_error";

/** Thông báo lỗi tiếng Việt cho biểu mẫu, dùng chung cho client và API. */
export const FEEDBACK_ERROR_MESSAGES: Record<FeedbackFailure, string> = {
  invalid_kind: "Thầy cô chọn giúp loại góp ý.",
  invalid_severity: "Thầy cô chọn giúp mức độ ảnh hưởng của lỗi.",
  invalid_idea_kind: "Thầy cô chọn giúp đề xuất là thêm mới hay cải thiện.",
  title_required: "Thầy cô nhập giúp một câu tóm tắt.",
  title_too_long: `Tóm tắt tối đa ${FEEDBACK_TITLE_MAX} ký tự.`,
  body_too_short: `Nội dung cần ít nhất ${FEEDBACK_BODY_MIN} ký tự để đội ngũ hiểu vấn đề.`,
  body_too_long: `Nội dung tối đa ${FEEDBACK_BODY_MAX} ký tự.`,
  daily_limit_reached: `Thầy cô đã gửi ${FEEDBACK_DAILY_LIMIT} góp ý trong 24 giờ qua. Mai thầy cô gửi tiếp giúp nhé.`,
  attachment_rejected: `Chỉ nhận tối đa ${FEEDBACK_MAX_ATTACHMENTS} ảnh, mỗi ảnh dưới 5MB.`,
  unauthorized: "Phiên đăng nhập đã hết hạn. Thầy cô đăng nhập lại rồi gửi giúp nhé.",
  internal_error: "Chưa gửi được góp ý. Thầy cô thử lại sau ít phút giúp nhé.",
};
