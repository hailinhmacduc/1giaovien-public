import {
  hydrateGroundedCitations,
  type GroundingPackV1,
} from "@soanday/domain";
import {
  parseLessonPlanV2,
  type LessonPlanV2,
  type PlannerOutline,
} from "@soanday/ai-contracts";

export interface GroundedFallbackInput {
  lesson: {
    title: string;
    grade: number;
    subject: string;
    durationMinutes: number;
    educationLevel: string;
  };
  outcomes: Array<{ id: string; text: string }>;
  outline: PlannerOutline;
  pack: GroundingPackV1;
}

/**
 * Builds a conservative, schema-valid lesson when the writer violates a
 * capability contract (for example, it invents a formula while the selected
 * source has text evidence only). It cites one trusted text item in every
 * activity and deliberately contains no formula/visual claims, so this path
 * cannot turn missing evidence into fabricated content.
 */
export function buildGroundedTextOnlyFallback(input: GroundedFallbackInput): LessonPlanV2 {
  const textEvidence = input.pack.evidence.find((item) => item.kind === "text") ?? input.pack.evidence[0];
  if (!textEvidence) throw new Error("grounded_fallback_text_evidence_missing");

  const citations = hydrateGroundedCitations([{ ref: textEvidence.ref }], input.pack);
  // Do not copy planner/outcome wording here: those strings can themselves
  // contain an unsupported formula or visual claim. The fallback is allowed
  // to be conservative; the normal writer path remains responsible for the
  // richer, source-specific objectives.
  const objectiveText = "Nêu được nội dung trọng tâm của bài học theo SGK đã chọn.";
  const educationLevel = input.lesson.educationLevel === "primary"
    || input.lesson.educationLevel === "lower_secondary"
    || input.lesson.educationLevel === "upper_secondary"
    ? input.lesson.educationLevel
    : undefined;

  const draft: LessonPlanV2 = {
    schemaVersion: "lesson-plan-v2",
    metadata: {
      title: input.lesson.title,
      grade: input.lesson.grade,
      subject: input.lesson.subject,
      durationMinutes: input.lesson.durationMinutes,
      periods: 1,
      ...(educationLevel ? { educationLevel } : {}),
      textbookLabel: input.pack.textbookLabel,
    },
    objectives: {
      knowledge: [objectiveText],
      competencies: {
        general: [
          { name: "Tự chủ và tự học", text: "Chủ động đọc và khai thác nội dung bài học." },
          { name: "Giao tiếp và hợp tác", text: "Trao đổi để hoàn thành nhiệm vụ học tập." },
        ],
        specific: [
          { name: "Tư duy và lập luận", text: "Giải thích được nội dung trọng tâm bằng lời của mình." },
        ],
      },
      qualities: [
        { name: "Chăm chỉ", text: "Tích cực thực hiện nhiệm vụ học tập." },
      ],
    },
    materials: {
      teacher: ["SGK đã chọn", "Phiếu học tập"],
      students: ["SGK", "Vở ghi"],
    },
    activities: input.outline.activities.map((activity) => ({
      id: activity.id,
      title: activity.title,
      phase: activity.phase,
      durationMinutes: activity.durationMinutes,
      objective: [objectiveText],
      content: [`Khai thác nội dung trọng tâm trong SGK đã chọn (${textEvidence.ref}).`],
      product: [activity.intendedProduct],
      organization: {
        transfer: [`GV giao nhiệm vụ: ${activity.intendedProduct}.`],
        perform: ["HS đọc nội dung SGK và trao đổi theo hướng dẫn."],
        report: ["HS trình bày kết quả bằng lời hoặc sản phẩm học tập."],
        conclude: ["GV nhận xét, chuẩn hóa nội dung và giao nhiệm vụ tiếp theo."],
      },
      sourceRefs: [textEvidence.ref],
    })),
    citations,
    assumptions: [
      "Bản dự phòng sử dụng phần văn bản SGK đã được chứng nhận; các công thức, hình và bảng chỉ được thêm khi nguồn tương ứng đã được duyệt.",
    ],
  };

  const parsed = parseLessonPlanV2(draft);
  if (!parsed.ok) throw new Error(`grounded_fallback_invalid: ${parsed.errors.join("; ")}`);
  return parsed.value;
}
