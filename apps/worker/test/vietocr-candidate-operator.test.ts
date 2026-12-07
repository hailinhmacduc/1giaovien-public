import { describe, expect, it } from "vitest";

import {
  candidatePageRejectionError,
  evaluateVietOcrCandidate,
  parseVietOcrCandidateArgs,
} from "../scripts/generate-sgk-vietocr-candidate.js";

const UUID = "20ea32e6-8f7d-4807-9baa-2b1397986100";
const SHA = "a".repeat(64);

describe("VietOCR candidate operator", () => {
  it("identifies the rejected physical page without exposing SGK content", () => {
    expect(candidatePageRejectionError(27).message).toBe("vietocr_candidate_page_not_accepted:27");
    expect(candidatePageRejectionError([31, 27, 31]).message)
      .toBe("vietocr_candidate_page_not_accepted:27,31");
    expect(candidatePageRejectionError(27).message).not.toMatch(/lesson|text|title/iu);
  });

  it("requires exact source and corpus fences for apply", () => {
    expect(parseVietOcrCandidateArgs([
      `--edition-id=${UUID}`,
      "--pages=5,7",
      "--mode=apply",
      `--expected-source-fingerprint=${SHA}`,
      `--expected-audit-fingerprint=${"b".repeat(64)}`,
    ])).toEqual({
      editionId: UUID,
      pageNumbers: [5, 7],
      mode: "apply",
      expectedSourceFingerprint: SHA,
      expectedAuditFingerprint: "b".repeat(64),
    });
    expect(() => parseVietOcrCandidateArgs([
      `--edition-id=${UUID}`,
      "--pages=5",
      "--mode=apply",
      `--expected-source-fingerprint=${SHA}`,
    ])).toThrow("vietocr_candidate_exact_fences_required");
  });

  it("fails closed on regression and requires at least one recovered lesson", () => {
    expect(() => evaluateVietOcrCandidate({
      baselineLessonIds: ["a", "b"],
      candidateLessonIds: ["a", "c"],
    })).toThrow("textbook_vietocr_candidate_regression");
    expect(() => evaluateVietOcrCandidate({
      baselineLessonIds: ["a", "b"],
      candidateLessonIds: ["a", "b"],
    })).toThrow("textbook_vietocr_candidate_no_improvement");
    expect(evaluateVietOcrCandidate({
      baselineLessonIds: ["b", "a"],
      candidateLessonIds: ["c", "a", "b"],
    })).toMatchObject({ baselineCount: 2, candidateCount: 3, recoveredCount: 1 });
  });
});
