import { describe, expect, it } from "vitest";
import {
  isTrustedSystemTextChunk,
  parseCertifyTextbookLessonJob,
  QUEUE,
  SYSTEM_CERTIFICATION_VERSION,
} from "../src/index.js";

describe("textbook system certification contracts", () => {
  it("accepts text whose only debt is a missing specialist capability", () => {
    expect(isTrustedSystemTextChunk({
      qualityStatus: "needs_review",
      qualityReasons: ["formula_source_unreviewed", "visual_source_unreviewed"],
      retrievalEligible: true,
    })).toBe(true);
    expect(isTrustedSystemTextChunk({
      qualityStatus: "needs_review",
      qualityReasons: ["low_ocr_confidence"],
      retrievalEligible: true,
    })).toBe(false);
  });

  it("parses only the versioned exact lesson job", () => {
    expect(parseCertifyTextbookLessonJob({
      certificationJobId: "00000000-0000-4000-8000-000000000001",
      editionId: "00000000-0000-4000-8000-000000000002",
      lessonId: "00000000-0000-4000-8000-000000000003",
      certificationVersion: SYSTEM_CERTIFICATION_VERSION,
    }).lessonId).toBe("00000000-0000-4000-8000-000000000003");
  });

  it("exposes the dedicated certification queue", () => {
    expect(QUEUE.textbookCertify).toBe("textbook.certify");
  });
});
