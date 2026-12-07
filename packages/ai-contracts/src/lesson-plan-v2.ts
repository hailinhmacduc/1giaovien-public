import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { z } from "zod";

/**
 * Zod mirror of the canonical JSON Schema at
 * `packages/ai-contracts/schemas/lesson-plan-v2.schema.json`.
 *
 * v2 follows the Công văn 5512 (KHBD) structure: named objective groups
 * (kiến thức / năng lực chung & đặc thù / phẩm chất) and four-phase
 * activities (khởi động / hình thành kiến thức / luyện tập / vận dụng),
 * each with the a) mục tiêu, b) nội dung, c) sản phẩm, d) tổ chức thực hiện
 * (chuyển giao / thực hiện / báo cáo / kết luận) shape.
 *
 * The JSON Schema is the source of truth. Every object below is `.strict()`
 * to mirror the JSON Schema's `"additionalProperties": false`, and every
 * `minLength: 1` / `minItems: 1` constraint in the JSON Schema has a
 * matching `.min(1)` here.
 */

// Read via fs + JSON.parse (not `import ... with { type: "json" }`) so this
// works uniformly across the toolchain (tsx/vitest/tsc) without relying on
// import-attribute support.
const __dirname = dirname(fileURLToPath(import.meta.url));
export const LESSON_PLAN_V2_SCHEMA: Record<string, unknown> = JSON.parse(
  readFileSync(join(__dirname, "../schemas/lesson-plan-v2.schema.json"), "utf8")
);

export const activityPhase = z.enum([
  "khoi_dong",
  "hinh_thanh",
  "luyen_tap",
  "van_dung",
]);

const namedItem = z
  .object({
    name: z.string().min(1),
    text: z.string().min(1),
  })
  .strict();

export const activityV2Schema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    phase: activityPhase,
    durationMinutes: z.number().int().min(1),
    objective: z.array(z.string()),
    content: z.array(z.string()),
    product: z.array(z.string()),
    organization: z
      .object({
        transfer: z.array(z.string()),
        perform: z.array(z.string()),
        report: z.array(z.string()),
        conclude: z.array(z.string()),
      })
      .strict(),
    sourceRefs: z.array(z.string()),
  })
  .strict();

export const lessonPlanV2Schema = z
  .object({
    schemaVersion: z.literal("lesson-plan-v2"),
    metadata: z
      .object({
        title: z.string().min(1),
        grade: z.number().int().min(1).max(12),
        subject: z.string().min(1),
        durationMinutes: z.number().int().min(1).max(600),
        periods: z.number().int().min(1).optional(),
        educationLevel: z
          .enum(["primary", "lower_secondary", "upper_secondary"])
          .optional(),
        textbookLabel: z.string().nullable().optional(),
      })
      .strict(),
    objectives: z
      .object({
        knowledge: z.array(z.string()).min(1),
        competencies: z
          .object({
            general: z.array(namedItem).min(1),
            specific: z.array(namedItem).min(1),
          })
          .strict(),
        qualities: z.array(namedItem).min(1),
      })
      .strict(),
    materials: z
      .object({
        teacher: z.array(z.string()),
        students: z.array(z.string()),
      })
      .strict(),
    activities: z.array(activityV2Schema).min(1),
    citations: z.array(
      z
        .object({
          ref: z.string(),
          sourceId: z.string(),
          chunkId: z.string().nullable().optional(),
          pageStart: z.number().int().nullable().optional(),
          pageEnd: z.number().int().nullable().optional(),
        })
        .strict()
    ),
    assumptions: z.array(z.string()),
  })
  .strict();

export type LessonPlanV2 = z.infer<typeof lessonPlanV2Schema>;
export type LessonActivityV2 = z.infer<typeof activityV2Schema>;

export function parseLessonPlanV2(
  input: unknown
): { ok: true; value: LessonPlanV2 } | { ok: false; errors: string[] } {
  const r = lessonPlanV2Schema.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  return {
    ok: false,
    errors: r.error.issues.map((i) => `${i.path.join("/")}: ${i.message}`),
  };
}
