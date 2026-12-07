import { z } from "zod";
import type { CertifyTextbookLessonJob } from "./contracts.js";

export const SYSTEM_CERTIFICATION_VERSION = "sgk-system-cert-v1" as const;
export const SYSTEM_EVIDENCE_CAPABILITIES = ["text", "formula", "visual", "table"] as const;
export type SystemEvidenceCapability = typeof SYSTEM_EVIDENCE_CAPABILITIES[number];
export type SystemSourceKind = "lesson_book" | "non_lesson_source";

const NON_TEXT_DEBT = new Set([
  "formula_source_unreviewed",
  "visual_source_unreviewed",
  "soft_hyphen_removed",
  "invisible_characters_removed",
  "control_characters_removed",
]);

export function isTrustedSystemTextChunk(input: {
  qualityStatus: "clean" | "needs_review";
  qualityReasons: readonly string[];
  retrievalEligible: boolean;
}): boolean {
  return input.retrievalEligible
    && input.qualityReasons.every((reason) => NON_TEXT_DEBT.has(reason));
}

const certifyJobSchema = z.object({
  certificationJobId: z.string().uuid(),
  editionId: z.string().uuid(),
  lessonId: z.string().uuid(),
  certificationVersion: z.literal(SYSTEM_CERTIFICATION_VERSION),
}).strict();

export const parseCertifyTextbookLessonJob = (input: unknown): CertifyTextbookLessonJob =>
  certifyJobSchema.parse(input);
