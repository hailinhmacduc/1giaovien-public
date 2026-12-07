import Ajv, { type ValidateFunction } from "ajv";

/**
 * Sổ chủ nhiệm AI task contracts (docs/08, contracts/AI_TASK_CONTRACTS.json).
 * These do NOT introduce a new provider — they are schema + prompt definitions
 * fed through the existing `createGateway().generateStructured(alias, input,
 * schema)` gateway. Every task uses the generic `fast_json` alias; the task is
 * identified by `input.homeroomTask` (used by the fake adapter) and steered by
 * `input.instruction` (a Vietnamese task description the real provider reads).
 *
 * Output is ALWAYS a draft. Nothing here commits a grade, attendance mark,
 * event, notification, case transition or report — the teacher confirms
 * (side_effect_policy in AI_TASK_CONTRACTS.json).
 */

export type HomeroomAiTask =
  | "weekly_summary"
  | "student_monthly_comment"
  | "parent_message_draft"
  | "intervention_recommendation"
  | "class_meeting_agenda"
  | "gradebook_insight";

/** Vietnamese instruction per task, prepended to the generic gateway prompt. */
export const HOMEROOM_AI_INSTRUCTIONS: Record<HomeroomAiTask, string> = {
  weekly_summary:
    "Bạn là trợ lý của giáo viên chủ nhiệm. Dựa trên dữ liệu tổng hợp trong tuần (chuyên cần, điểm số, thi đua, sự kiện) hãy viết một bản tóm tắt ngắn gọn bằng tiếng Việt, nêu điểm nổi bật, điểm cần quan tâm và gợi ý hành động. Chỉ dùng dữ liệu được cung cấp.",
  student_monthly_comment:
    "Bạn là giáo viên chủ nhiệm. Viết nhận xét tháng cho một học sinh dựa trên dữ liệu học tập, chuyên cần và rèn luyện được cung cấp. Giọng văn tích cực, cụ thể, mang tính xây dựng. Trả về nhận xét, điểm mạnh và điểm cần cải thiện.",
  parent_message_draft:
    "Bạn là giáo viên chủ nhiệm soạn tin nhắn gửi phụ huynh. Viết lịch sự, rõ ràng, đúng trọng tâm dựa trên loại thông báo và dữ kiện được cung cấp. Đây chỉ là bản nháp để giáo viên xem lại trước khi gửi.",
  intervention_recommendation:
    "Bạn là chuyên gia hỗ trợ học sinh. Dựa trên điểm rủi ro và các lý do được cung cấp (KHÔNG tự tính lại điểm), hãy đề xuất các bước can thiệp cụ thể và khung thời gian theo dõi. Chỉ gợi ý, không tự thực hiện.",
  class_meeting_agenda:
    "Bạn là giáo viên chủ nhiệm chuẩn bị nội dung sinh hoạt lớp. Dựa trên tóm tắt tuần và các sự kiện sắp tới, hãy đề xuất chương trình sinh hoạt gồm các phần có tiêu đề, thời lượng và các ý chính.",
  gradebook_insight:
    "Bạn là trợ lý phân tích học tập. Đọc đúng engine và assessment_mode được cung cấp: numeric chỉ phân tích các band điểm và thiếu TX/GK/CK; PRIMARY phân tích HTT/HT/CHT cùng nhận xét và điểm KTĐK nếu có; remark-only phân tích Đạt/Chưa đạt/Chưa đánh giá. Không gọi band numeric là xếp loại chính thức. Hãy nêu nhận định, học sinh cần lưu ý và gợi ý điều chỉnh giảng dạy. KHÔNG thay đổi đánh giá.",
};

/** JSON schemas passed to the gateway (informational — steers a real model). */
export const HOMEROOM_AI_SCHEMAS: Record<HomeroomAiTask, object> = {
  weekly_summary: {
    type: "object",
    required: ["summary", "highlights", "concerns", "suggested_actions"],
    properties: {
      summary: { type: "string" },
      highlights: { type: "array", items: { type: "string" } },
      concerns: { type: "array", items: { type: "string" } },
      suggested_actions: { type: "array", items: { type: "string" } },
    },
  },
  student_monthly_comment: {
    type: "object",
    required: ["comment", "strengths", "improvements"],
    properties: {
      comment: { type: "string" },
      strengths: { type: "array", items: { type: "string" } },
      improvements: { type: "array", items: { type: "string" } },
    },
  },
  parent_message_draft: {
    type: "object",
    required: ["message"],
    properties: { subject: { type: ["string", "null"] }, message: { type: "string" } },
  },
  intervention_recommendation: {
    type: "object",
    required: ["priority", "recommended_actions", "follow_up_window_days", "rationale"],
    properties: {
      priority: { type: "string" },
      recommended_actions: { type: "array", items: { type: "string" } },
      follow_up_window_days: { type: "number" },
      rationale: { type: "string" },
    },
  },
  class_meeting_agenda: {
    type: "object",
    required: ["sections"],
    properties: {
      sections: {
        type: "array",
        items: {
          type: "object",
          required: ["title", "duration_minutes", "bullets"],
          properties: {
            title: { type: "string" },
            duration_minutes: { type: "number" },
            bullets: { type: "array", items: { type: "string" } },
          },
        },
      },
    },
  },
  gradebook_insight: {
    type: "object",
    required: ["insights", "students_to_watch", "suggested_teaching_actions"],
    properties: {
      insights: { type: "array", items: { type: "string" } },
      students_to_watch: { type: "array", items: { type: "string" } },
      suggested_teaching_actions: { type: "array", items: { type: "string" } },
    },
  },
};

const homeroomOutputAjv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true });
const homeroomOutputValidators = Object.fromEntries(
  (Object.keys(HOMEROOM_AI_SCHEMAS) as HomeroomAiTask[]).map((task) => [
    task,
    homeroomOutputAjv.compile(HOMEROOM_AI_SCHEMAS[task]),
  ]),
) as Record<HomeroomAiTask, ValidateFunction>;

/** Revalidates untrusted gateway output against the exact task JSON schema. */
export function isHomeroomAiOutput(task: HomeroomAiTask, value: unknown): boolean {
  return homeroomOutputValidators[task](value) === true;
}

export interface WeeklySummaryOutput {
  summary: string;
  highlights: string[];
  concerns: string[];
  suggested_actions: string[];
}
export interface StudentCommentOutput {
  comment: string;
  strengths: string[];
  improvements: string[];
}
export interface ParentMessageOutput {
  subject: string | null;
  message: string;
}
export interface InterventionOutput {
  priority: string;
  recommended_actions: string[];
  follow_up_window_days: number;
  rationale: string;
}
export interface MeetingAgendaOutput {
  sections: Array<{ title: string; duration_minutes: number; bullets: string[] }>;
}
export interface GradebookInsightOutput {
  insights: string[];
  students_to_watch: string[];
  suggested_teaching_actions: string[];
}

/**
 * Quy ước bí danh. Tên thật của học sinh / phụ huynh đã được thay bằng "HS-1",
 * "HS-2"… trước khi ngữ cảnh rời khỏi hệ thống (xem
 * `packages/domain/src/homeroom/ai-pii.ts`), nên mô hình phải giữ nguyên bí danh
 * để worker hoàn nguyên được tên thật cho giáo viên.
 */
const HOMEROOM_PSEUDONYM_RULE =
  'Tên học sinh trong dữ liệu đã được thay bằng bí danh dạng "HS-1", "HS-2". Hãy dùng lại CHÍNH XÁC bí danh đó ở mọi chỗ cần nhắc tên; tuyệt đối không đoán tên thật, không tự đặt tên, không đổi định dạng bí danh.';

/** Builds the gateway `input` for a homeroom task: task marker + instruction + context. */
export function buildHomeroomAiInput(task: HomeroomAiTask, context: Record<string, unknown>): Record<string, unknown> {
  return {
    homeroomTask: task,
    instruction: `${HOMEROOM_AI_INSTRUCTIONS[task]} ${HOMEROOM_PSEUDONYM_RULE}`,
    ...context,
  };
}
