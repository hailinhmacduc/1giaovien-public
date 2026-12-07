import { plannerInstructionForDuration } from "./lesson-shape.js";
import {
  parseGroundedLessonPlanV2Draft,
  parseLessonPlanV2,
  type LessonPlanV2,
} from "@soanday/ai-contracts";

/**
 * Freeform (non-grounded) lesson generation.
 *
 * When a teacher has no certified SGK source for their lesson (the toggle
 * "giáo án không có? tự điền tên + mô tả"), we still author a Công văn 5512
 * lesson plan from the teacher's title + description — with NO SGK grounding
 * contract. This module holds the PURE pieces of that path (context pack,
 * draft materialization, source snapshot) so they are unit-testable without a
 * database or a live gateway; `generate-lesson.ts` orchestrates the gateway/DB
 * around them. The GROUNDED path in `generate-lesson.ts` is untouched.
 */

export interface FreeformLessonInput {
  title: string;
  grade: number;
  subject: string;
  durationMinutes: number;
  educationLevel: string;
  outcomes: { id: string; text: string }[];
  description?: string | null;
  additionalRequirements?: string | null;
  difficultyLevel?: string | null;
  advancedSettings?: AdvancedLessonSettings;
}

export interface AdvancedLessonSettings {
  projector: boolean;
  group: boolean;
  warmup: boolean;
  differentiation: boolean;
  digital: boolean;
}

export const DEFAULT_ADVANCED_LESSON_SETTINGS: AdvancedLessonSettings = {
  projector: true,
  group: true,
  warmup: true,
  differentiation: false,
  digital: true,
};

export function normalizeAdvancedLessonSettings(value: unknown): AdvancedLessonSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_ADVANCED_LESSON_SETTINGS };
  const source = value as Record<string, unknown>;
  return {
    projector: typeof source.projector === "boolean" ? source.projector : DEFAULT_ADVANCED_LESSON_SETTINGS.projector,
    group: typeof source.group === "boolean" ? source.group : DEFAULT_ADVANCED_LESSON_SETTINGS.group,
    warmup: typeof source.warmup === "boolean" ? source.warmup : DEFAULT_ADVANCED_LESSON_SETTINGS.warmup,
    differentiation: typeof source.differentiation === "boolean" ? source.differentiation : DEFAULT_ADVANCED_LESSON_SETTINGS.differentiation,
    digital: typeof source.digital === "boolean" ? source.digital : DEFAULT_ADVANCED_LESSON_SETTINGS.digital,
  };
}

export function advancedSettingsInstruction(settings: AdvancedLessonSettings): string {
  const requirements = [
    settings.projector ? "có thể dùng máy chiếu khi phù hợp" : "không giả định có máy chiếu",
    settings.group ? "có ít nhất một hoạt động nhóm khi phù hợp" : "không bắt buộc hoạt động nhóm",
    settings.warmup ? "có trò chơi/hoạt động khởi động" : "không dùng trò chơi khởi động",
    settings.differentiation ? "có phân hóa hỗ trợ và mở rộng cho học sinh" : "không tạo phần phân hóa riêng",
    settings.digital ? "lồng ghép năng lực số khi phù hợp" : "không yêu cầu năng lực số",
  ];
  return `Thiết lập của giáo viên là: ${requirements.join("; ")}. Chỉ áp dụng đúng các lựa chọn này, không tự bật lựa chọn đang tắt.`;
}

const FREEFORM_INSTRUCTION =
  "Đây là chế độ tạo giáo án TỰ DO: KHÔNG có SGK nguồn được chọn. Hãy soạn kế hoạch bài dạy " +
  "dựa trên tên bài, mô tả và yêu cầu của giáo viên, đúng chuẩn Công văn 5512. " +
  "KHÔNG trích dẫn nguồn SGK: để `citations` = [] và `sourceRefs` của MỌI hoạt động = []. " +
  "Không được bịa số trang, mã sách hay ref Tn/Vn. Nội dung phải chính xác về mặt sư phạm và chuyên môn.";

/**
 * The context pack fed to the planner/writer for a freeform run. Mirrors the
 * grounded pack shape MINUS `textbookEvidence`/`groundingInstruction`/
 * `groundingRefPolicy`, plus a `mode: "freeform"` marker, the teacher brief,
 * and a freeform instruction telling the model to cite nothing.
 */
export function buildFreeformContextPack(input: FreeformLessonInput): {
  mode: "freeform";
  lesson: {
    title: string;
    grade: number;
    subject: string;
    durationMinutes: number;
    educationLevel: string;
  };
  outcomes: { id: string; text: string }[];
  freeformBrief: { description: string | null };
  freeformInstruction: string;
  plannerInstruction: string;
  teacherPreferences: { additionalRequirements: string | null; difficultyLevel: string | null; advancedSettings: AdvancedLessonSettings; advancedSettingsInstruction: string };
} {
  return {
    mode: "freeform",
    lesson: {
      title: input.title,
      grade: input.grade,
      subject: input.subject,
      durationMinutes: input.durationMinutes,
      educationLevel: input.educationLevel,
    },
    outcomes: input.outcomes,
    freeformBrief: { description: input.description ?? null },
    freeformInstruction: FREEFORM_INSTRUCTION,
    plannerInstruction: plannerInstructionForDuration(input.durationMinutes),
    teacherPreferences: {
      additionalRequirements: input.additionalRequirements ?? null,
      difficultyLevel: input.difficultyLevel ?? null,
      advancedSettings: input.advancedSettings ?? DEFAULT_ADVANCED_LESSON_SETTINGS,
      advancedSettingsInstruction: advancedSettingsInstruction(input.advancedSettings ?? DEFAULT_ADVANCED_LESSON_SETTINGS),
    },
  };
}

export type FreeformPlanMaterialization =
  | { ok: true; value: LessonPlanV2 }
  | { ok: false; errors: string[] };

/**
 * Parse the writer's draft and canonicalize it as a plain LessonPlanV2 with NO
 * grounding contract: citations are dropped and every activity's `sourceRefs`
 * is stripped, so a freeform plan can never carry a dangling SGK reference. The
 * base schema still enforces structure (4 activities, ≥1 knowledge objective,
 * durations, etc.), so malformed output is still rejected.
 */
export function materializeFreeformPlan(raw: unknown): FreeformPlanMaterialization {
  const parsed = parseGroundedLessonPlanV2Draft(raw);
  if (!parsed.ok) return { ok: false, errors: parsed.errors };

  const stripped = {
    ...parsed.value,
    // A freeform plan has no textbook: blank the source label too, so the
    // document preview can never render a fabricated "Nguồn: …" line even if
    // the model populated the optional metadata field.
    metadata: { ...parsed.value.metadata, textbookLabel: null },
    citations: [],
    activities: parsed.value.activities.map((activity) => ({ ...activity, sourceRefs: [] })),
  };

  const canonical = parseLessonPlanV2(stripped);
  if (!canonical.ok) return { ok: false, errors: canonical.errors };
  return { ok: true, value: canonical.value };
}

/**
 * The snapshot persisted alongside a freeform version. Records only the
 * curriculum outcome ids the teacher selected; holds NO textbook grounding and
 * marks the version `mode: "freeform"` so downstream (quality, audit) can tell
 * grounded from freeform plans apart.
 */
export function buildFreeformSourceSnapshot(curriculumOutcomeIds: string[]): {
  mode: "freeform";
  outcomeIds: string[];
  textbookChunkIds: string[];
  grounding: null;
  sourceIds: string[];
} {
  return {
    mode: "freeform",
    outcomeIds: curriculumOutcomeIds,
    textbookChunkIds: [],
    grounding: null,
    sourceIds: [...curriculumOutcomeIds],
  };
}
