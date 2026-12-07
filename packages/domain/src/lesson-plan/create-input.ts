import { z } from "zod";

export type EducationLevelCode = "primary" | "lower_secondary" | "upper_secondary";

const educationLevelCodeSchema = z.enum(["primary", "lower_secondary", "upper_secondary"]);

/**
 * Shape accepted from the create-lesson wizard / quick-create form.
 *
 * `educationLevelCode` is intentionally OPTIONAL: dashboard quick-create may
 * route to the wizard before the education level is known, and — more
 * importantly — a client-supplied value is never trusted for the actual
 * insert. The server always derives the authoritative value from `gradeId`
 * via `educationLevelForGrade` (see create-draft.ts in apps/web). If present
 * here it is still validated, but only for early UI feedback.
 */
const createLessonInputSchema = z.object({
  title: z.string().min(1),
  gradeId: z.number().int().min(1).max(12),
  subjectId: z.string().uuid(),
  educationLevelCode: educationLevelCodeSchema.optional(),
  durationMinutes: z.number().int().min(1).max(600),
  inputConfig: z.record(z.string(), z.unknown()).optional(),
});

export type CreateLessonInput = z.infer<typeof createLessonInputSchema>;

export type ParseCreateLessonInputResult =
  | { ok: true; value: CreateLessonInput }
  | { ok: false; errors: z.ZodIssue[] };

export function parseCreateLessonInput(input: unknown): ParseCreateLessonInputResult {
  const result = createLessonInputSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, errors: result.error.issues };
  }
  return { ok: true, value: result.data };
}

const GRADE_RANGES: Array<{ min: number; max: number; level: EducationLevelCode }> = [
  { min: 1, max: 5, level: "primary" },
  { min: 6, max: 9, level: "lower_secondary" },
  { min: 10, max: 12, level: "upper_secondary" },
];

/**
 * Derives the Vietnamese education level from a grade id. This is the
 * single source of truth for grade → level mapping — callers must never
 * trust a client-supplied `educationLevelCode` for persistence, only this
 * derivation.
 *
 * @throws if gradeId is not an integer in the 1–12 range.
 */
export function educationLevelForGrade(gradeId: number): EducationLevelCode {
  const range = GRADE_RANGES.find((r) => gradeId >= r.min && gradeId <= r.max);
  if (!Number.isInteger(gradeId) || !range) {
    throw new Error(`educationLevelForGrade: gradeId must be an integer in 1..12, got ${gradeId}`);
  }
  return range.level;
}

/**
 * "Soạn theo form giáo án mẫu": the wizard marks the draft with
 * `inputConfig.authoringMode = "sample_form"`, the saved form it was built on
 * and whether the teacher fills it by hand or lets AI draft it. Returns null
 * for every other authoring mode (SGK-grounded or freeform).
 */
export interface SampleFormInputConfig {
  sampleFormId: string;
  fill: "manual" | "ai";
  /**
   * `keep` — "Sửa giáo án": mở đúng giáo án đã tải lên, giữ nguyên nội dung.
   * `blank` — "Dùng giáo án này làm khung mẫu": chỉ lấy cấu trúc cho bài mới.
   */
  content: "keep" | "blank";
}

const sampleFormInputSchema = z.object({
  authoringMode: z.literal("sample_form"),
  sampleFormId: z.string().uuid(),
  sampleFormFill: z.enum(["manual", "ai"]),
  // Tuỳ chọn để giáo án tạo trước khi có hai nút vẫn đọc được như cũ.
  sampleFormContent: z.enum(["keep", "blank"]).optional(),
});

export function parseSampleFormInputConfig(inputConfig: unknown): SampleFormInputConfig | null {
  if (typeof inputConfig !== "object" || inputConfig === null) return null;
  if ((inputConfig as { authoringMode?: unknown }).authoringMode !== "sample_form") return null;
  const parsed = sampleFormInputSchema.safeParse(inputConfig);
  if (!parsed.success) throw new Error("invalid_sample_form_input");
  return {
    sampleFormId: parsed.data.sampleFormId,
    fill: parsed.data.sampleFormFill,
    content: parsed.data.sampleFormContent ?? "keep",
  };
}
