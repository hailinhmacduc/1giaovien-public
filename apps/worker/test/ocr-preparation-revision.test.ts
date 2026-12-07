import { describe, expect, it } from "vitest";

import { assessSgkAiPreparationPage, type SgkAiPreparationPage } from "../src/textbooks/ai-preparation.js";
import {
  adaptTesseractOcrPreparationResult,
  computeOcrRevisionPageFingerprint,
  diagnosePaddleOcrPreparationProjection,
  evaluatePaddleProseLessonCoverage,
  evaluateOcrPreparationRevisionCanary,
  mergeOcrProseProjectionPageOutcomes,
  projectPaddleOcrPreparationPage,
  projectPaddleProseLineSegments,
  quarantineOcrProseProjectionPage,
  selectOcrPreparationProfile,
  type OcrPreparationProjectionIdentity,
} from "../src/textbooks/ocr-preparation-revision.js";
import type { PaddleLayoutOcrResult } from "../src/textbooks/paddle-layout-ocr-adapter.js";
import type { OcrPageResult } from "../src/textbooks/tesseract-ocr.js";

const hash = (digit: string) => digit.repeat(64);
const identity: OcrPreparationProjectionIdentity = {
  expectedRenderImageSha256: hash("1"),
  expectedEngineHash: hash("2"),
  expectedModelManifestHash: hash("3"),
  expectedConfigHash: hash("4"),
  expectedCurrentPageContentHash: hash("5"),
  sourcePageWidth: 500,
  sourcePageHeight: 700,
};

function sourcePage(overrides: Partial<SgkAiPreparationPage> = {}): SgkAiPreparationPage {
  const rawText = "Bài 1. Hàm số. Cho x = 2 và tính giá trị.";
  return {
    id: "00000000-0000-4000-8000-000000000001",
    pdfPageNumber: 7,
    contentHash: hash("5"),
    rawText,
    normalizedText: rawText,
    blocks: [{ blockIndex: 0, text: rawText }],
    ocrUsed: true,
    ocrConfidence: 0.42,
    assets: [],
    ...overrides,
  };
}

function paddle(lines: Array<{ text: string; score?: number; bbox?: [number, number, number, number] }> = [
  { text: "Bài 1. Hàm số.", bbox: [20, 30, 600, 90] },
  { text: "Cho x = 2 và tính giá trị.", bbox: [20, 120, 900, 180] },
], overrides: Partial<PaddleLayoutOcrResult> = {}): PaddleLayoutOcrResult {
  return {
    imageSha256: hash("1"), width: 1000, height: 1400,
    engineHash: hash("2"), modelManifestHash: hash("3"), configHash: hash("4"), regions: [],
    lines: lines.map((line, index) => ({
      text: line.text, score: line.score ?? 0.96,
      bbox: line.bbox ?? [20, 30 + index * 90, 900, 90 + index * 90],
      regionLabel: "unassigned", matchKind: "ocr_line_fallback",
      evidenceHash: hash(index % 10 === 0 ? "6" : "7"), confidenceBucket: "high",
    })),
    ...overrides,
  };
}

describe("append-only OCR preparation revision projection", () => {
  it("projects high-confidence Vietnamese fallback lines without relabelling the existing page", () => {
    const current = sourcePage();
    const projected = projectPaddleOcrPreparationPage(current, paddle(), identity);

    expect(projected.page).not.toBe(current);
    expect(current).toMatchObject({ contentHash: hash("5"), ocrConfidence: 0.42 });
    expect(projected.page).toMatchObject({
      id: current.id,
      pdfPageNumber: 7,
      ocrUsed: true,
      ocrConfidence: 0.96,
    });
    expect(projected.page.contentHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(projected.page.contentHash).not.toBe(current.contentHash);
    expect(assessSgkAiPreparationPage(current)).toContain("low_ocr_confidence");
    expect(assessSgkAiPreparationPage(projected.page)).not.toContain("low_ocr_confidence");
    expect(projected.evidence).toMatchObject({
      renderImageSha256: hash("1"),
      lineCount: 2,
      confidenceBucket: "high",
      similarityBucket: "exact_or_near_exact",
      lengthRatioBucket: "balanced",
      formulaSignalsBefore: 1,
      formulaSignalsAfter: 1,
      numericSignalsBefore: 2,
      numericSignalsAfter: 2,
    });
    expect(JSON.stringify(projected.evidence)).not.toMatch(/Bài|Hàm|Cho|giá trị|sourceText|rawText/u);
  });

  it.each([
    ["ocr_revision_confidence_low", paddle([
      { text: "Bài 1. Hàm số.", score: 0.84 },
      { text: "Cho x = 2 và tính giá trị." },
    ])],
    ["ocr_revision_formula_signal_lost", paddle([
      { text: "Bài 1. Hàm số." },
      { text: "Cho x 2 và tính giá trị." },
    ])],
    ["ocr_revision_numeric_signal_lost", paddle([
      { text: "Bài Hàm số." },
      { text: "Cho x = và tính giá trị." },
    ])],
    ["ocr_revision_similarity_low", paddle([
      { text: "Nội dung hoàn toàn khác nhưng vẫn đủ dài." },
      { text: "Không được dùng làm bằng chứng nguồn." },
    ])],
  ])("rejects %s instead of improving quality by relabelling", (reason, result) => {
    expect(() => projectPaddleOcrPreparationPage(sourcePage(), result, identity)).toThrow(reason);
  });

  it.each([
    ["ocr_revision_numeric_signal_added", "Bài 1. Hàm số.", "Cho x = 2 và tính giá trị 3."],
    ["ocr_revision_numeric_signal_added", "Bài 1. Hàm số.", "Cho x = 2 và tính giá trị 2."],
    ["ocr_revision_formula_signal_added", "Bài 1. Hàm số.", "Cho x == 2 và tính giá trị."],
    ["ocr_revision_numeric_signal_lost", "Bài 1. Hàm số.", "Cho x = 3 và tính giá trị."],
    ["ocr_revision_formula_signal_lost", "Bài 1. Hàm số.", "Cho x ≈ 2 và tính giá trị."],
  ])("rejects exact signal-multiset drift with %s", (reason, heading, body) => {
    expect(() => projectPaddleOcrPreparationPage(sourcePage(), paddle([
      { text: heading }, { text: body },
    ]), identity)).toThrow(reason);
  });

  it("preserves the exact signal multiset across NFC and whitespace normalization", () => {
    const projected = projectPaddleOcrPreparationPage(sourcePage(), paddle([
      { text: "  Bài 1.   Hàm số. " },
      { text: " Cho x   =   2 và tính giá trị. " },
    ]), identity);

    expect(projected.evidence).toMatchObject({ formulaSignalsBefore: 1,
      formulaSignalsAfter: 1, numericSignalsBefore: 2, numericSignalsAfter: 2 });
  });

  it("rejects visual pages and every render/model/config identity drift", () => {
    expect(() => projectPaddleOcrPreparationPage(sourcePage({
      assets: [{ assetType: "image", reviewStatus: "unreviewed" }],
    }), paddle(), identity)).toThrow("ocr_revision_visual_source_present");
    expect(() => projectPaddleOcrPreparationPage(sourcePage(), paddle([], { imageSha256: hash("9") }), identity))
      .toThrow("ocr_revision_render_identity_changed");
    expect(() => projectPaddleOcrPreparationPage(sourcePage(), paddle([], { engineHash: hash("9") }), identity))
      .toThrow("ocr_revision_engine_changed");
    expect(() => projectPaddleOcrPreparationPage(sourcePage(), paddle([], { modelManifestHash: hash("9") }), identity))
      .toThrow("ocr_revision_model_changed");
    expect(() => projectPaddleOcrPreparationPage(sourcePage(), paddle([], { configHash: hash("9") }), identity))
      .toThrow("ocr_revision_config_changed");
    expect(() => projectPaddleOcrPreparationPage(sourcePage(), paddle(), {
      ...identity, expectedCurrentPageContentHash: hash("9"),
    })).toThrow("ocr_revision_current_page_changed");
  });

  it("measures a newly trusted lesson and a changed canonical source fingerprint without mutating old pages", () => {
    const currentPages = [sourcePage(), sourcePage({
      id: "00000000-0000-4000-8000-000000000002", pdfPageNumber: 8,
      contentHash: hash("8"), rawText: "Phần luyện tập không có công thức.",
      normalizedText: "Phần luyện tập không có công thức.", ocrConfidence: 0.42,
    })];
    const projected = projectPaddleOcrPreparationPage(currentPages[0]!, paddle(), identity);
    const currentPageFingerprint = computeOcrRevisionPageFingerprint(hash("a"), currentPages);
    const result = evaluateOcrPreparationRevisionCanary({
      sourceFileSha256: hash("a"), currentSourceFingerprint: hash("c"),
      expectedCurrentPageFingerprint: currentPageFingerprint,
      currentPages, projectedPages: [projected.page], lessonRanges: [{ lessonId: "lesson-1", pageStart: 7, pageEnd: 8 }],
    });

    expect(result).toMatchObject({ projectedPageCount: 1, preTrustedLessonCount: 0,
      postTrustedLessonCount: 1, preProhibitedDebtLessonCount: 1,
      postProhibitedDebtLessonCount: 0, formulaCorruptionSignalCount: 0,
      visualCorruptionSignalCount: 0, strictlyImproved: true });
    expect(result.proposedRevisionEvidenceFingerprint).toMatch(/^[a-f0-9]{64}$/u);
    expect(result.proposedPageFingerprint).not.toBe(currentPageFingerprint);
    expect(currentPages[0]).toMatchObject({ contentHash: hash("5"), ocrConfidence: 0.42 });
    expect(JSON.stringify(result)).not.toMatch(/Bài|Hàm|luyện tập|rawText|sourceText/u);
  });

  it("fails closed on current fingerprint drift and a canary that does not strictly improve", () => {
    const current = sourcePage();
    const projected = projectPaddleOcrPreparationPage(current, paddle(), identity);
    expect(() => evaluateOcrPreparationRevisionCanary({
      sourceFileSha256: hash("a"), currentSourceFingerprint: hash("c"),
      expectedCurrentPageFingerprint: hash("b"),
      currentPages: [current], projectedPages: [projected.page],
      lessonRanges: [{ lessonId: "lesson-1", pageStart: 7, pageEnd: 7 }],
    })).toThrow("ocr_revision_current_fingerprint_changed");

    const alreadyTrusted = sourcePage({ ocrConfidence: 0.96 });
    const trustedIdentity = { ...identity, expectedCurrentPageContentHash: alreadyTrusted.contentHash };
    const noImprovement = projectPaddleOcrPreparationPage(alreadyTrusted, paddle(), trustedIdentity);
    const currentPageFingerprint = computeOcrRevisionPageFingerprint(hash("a"), [alreadyTrusted]);
    expect(() => evaluateOcrPreparationRevisionCanary({
      sourceFileSha256: hash("a"), currentSourceFingerprint: hash("c"),
      expectedCurrentPageFingerprint: currentPageFingerprint,
      currentPages: [alreadyTrusted], projectedPages: [noImprovement.page],
      lessonRanges: [{ lessonId: "lesson-1", pageStart: 7, pageEnd: 7 }],
    })).toThrow("ocr_revision_quality_not_strictly_improved");
  });

  it("reports only content-free buckets for a rejected OCR projection", () => {
    const diagnostic = diagnosePaddleOcrPreparationProjection(sourcePage(), paddle([
      { text: "Nội dung hoàn toàn khác nhưng vẫn đủ dài." },
      { text: "Không được dùng làm bằng chứng nguồn." },
    ]), identity);
    expect(diagnostic).toMatchObject({ accepted: false, reasonCode: "ocr_revision_similarity_low",
      lineCount: 2, confidenceBucketCounts: { high: 2 }, similarityBucket: "below_half",
      lengthRatioBucket: "long" });
    expect(JSON.stringify(diagnostic)).not.toMatch(/Nội dung|Không được|Bài|Hàm|rawText|sourceText/u);
  });

  it("adapts pinned vie+eng TSV line evidence through the identical projection gates", () => {
    const native: OcrPageResult = {
      text: "Bài 1. Hàm số.\nCho x = 2 và tính giá trị.", confidence: 0.96,
      blocks: [], coordinateSpace: { kind: "pdf_viewport_top_left", width: 500, height: 700 },
      lineEvidence: [
        { text: "Bài 1. Hàm số.", x: 10, y: 15, width: 290, height: 30, confidence: 0.96 },
        { text: "Cho x = 2 và tính giá trị.", x: 10, y: 60, width: 440, height: 30, confidence: 0.96 },
      ],
    };
    const adapted = adaptTesseractOcrPreparationResult(native, {
      imageSha256: hash("1"), pixelWidth: 1000, pixelHeight: 1400,
      engineHash: hash("2"), modelManifestHash: hash("3"), configHash: hash("4"),
    });
    expect(projectPaddleOcrPreparationPage(sourcePage(), adapted, identity)).toMatchObject({
      evidence: { lineCount: 2, confidenceBucket: "high", formulaSignalsAfter: 1, numericSignalsAfter: 2 },
    });
  });

  it("selects deterministic agreeing OCR profiles and rejects no-yield or conflicting profiles", () => {
    const first = projectPaddleOcrPreparationPage(sourcePage(), paddle(), identity);
    const sameText = projectPaddleOcrPreparationPage(sourcePage(), paddle([
      { text: "Bài 1. Hàm số.", bbox: [25, 35, 605, 95] },
      { text: "Cho x = 2 và tính giá trị.", bbox: [25, 125, 905, 185] },
    ]), identity);
    const conflict = projectPaddleOcrPreparationPage(sourcePage(), paddle([
      { text: "Bài 1. Hàm số!", bbox: [20, 30, 600, 90] },
      { text: "Cho x = 2 và tính giá trị.", bbox: [20, 120, 900, 180] },
    ]), identity);

    expect(selectOcrPreparationProfile([
      { profileHash: hash("6"), projection: first },
      { profileHash: hash("7"), projection: sameText },
    ])).toMatchObject({ accepted: true, selectedProfileHash: hash("6"), evaluatedProfileCount: 2 });
    expect(selectOcrPreparationProfile([
      { profileHash: hash("6"), projection: null },
      { profileHash: hash("7"), projection: null },
    ])).toEqual({ accepted: false, evaluatedProfileCount: 2, reasonCode: "ocr_revision_no_profile_accepted" });
    expect(selectOcrPreparationProfile([
      { profileHash: hash("6"), projection: first },
      { profileHash: hash("7"), projection: conflict },
    ])).toEqual({ accepted: false, evaluatedProfileCount: 2, reasonCode: "ocr_revision_profile_conflict" });
  });
});

describe("hash-bound prose-only Paddle line projection", () => {
  const proseLines = [
    "Học sinh quan sát hiện tượng và mô tả mối liên hệ bằng lời rõ ràng trong nhóm học tập.",
    "Giáo viên hướng dẫn học sinh trao đổi nhận xét dựa trên bằng chứng đã được trình bày.",
    "Các nhóm thống nhất kết luận bằng ngôn ngữ chính xác rồi báo cáo trước lớp học.",
  ];

  it("accepts only exact high-confidence prose lines and measures nontrivial lesson coverage", () => {
    const current = sourcePage({ rawText: proseLines.join("\n"), normalizedText: proseLines.join("\n") });
    const projection = projectPaddleProseLineSegments(current, paddle(proseLines.map((text, index) => ({
      text, score: 0.97, bbox: [20, 30 + index * 100, 950, 90 + index * 100],
    }))), identity);
    const coverage = evaluatePaddleProseLessonCoverage([projection], [
      { lessonId: "lesson-safe", pageStart: 7, pageEnd: 7 },
    ]);

    expect(projection).toMatchObject({ pageNumber: 7, acceptedSegmentCount: 3,
      rejectedSegmentCount: 0, coverageBucket: "high" });
    expect(coverage).toMatchObject({ lessonCount: 1, eligibleLessonCount: 1,
      coverageBuckets: { high: 1 } });
    expect(JSON.stringify({ projection, coverage })).not.toMatch(/Học sinh|Giáo viên|Các nhóm|rawText|bbox/u);
  });

  it("excludes formula, numeric, low-confidence, visual and nonmatching prose without lowering strict gates", () => {
    const current = sourcePage({ rawText: proseLines.join("\n"), normalizedText: proseLines.join("\n") });
    const result = paddle([
      { text: proseLines[0]!, score: 0.92 },
      { text: "Học sinh tính x = 3 rồi kết luận.", score: 0.99 },
      { text: "Nhóm thứ 2 trình bày nhận xét bằng lời.", score: 0.99 },
      { text: "Đoạn văn tùy ý không có trong trang hiện tại.", score: 0.99 },
    ]);
    expect(projectPaddleProseLineSegments(current, result, identity)).toMatchObject({
      acceptedSegmentCount: 0,
      rejectionReasonCounts: {
        confidence_below_high: 1,
        formula_or_numeric_risk: 2,
        current_text_exact_match_missing: 1,
      },
    });
    expect(projectPaddleProseLineSegments(sourcePage({ rawText: proseLines.join("\n"),
      normalizedText: proseLines.join("\n"), assets: [{ assetType: "image", reviewStatus: "unreviewed" }] }),
    paddle(proseLines.map((text) => ({ text }))), identity)).toMatchObject({
      acceptedSegmentCount: 0, rejectionReasonCounts: { visual_page_present: 3 },
    });
  });

  it("rejects ambiguous repeated text, overlapping boxes and render/model identity drift", () => {
    const repeated = proseLines[0]!;
    const current = sourcePage({ rawText: `${repeated}\n${repeated}`, normalizedText: `${repeated}\n${repeated}` });
    expect(projectPaddleProseLineSegments(current, paddle([{ text: repeated }]), identity)).toMatchObject({
      acceptedSegmentCount: 0, rejectionReasonCounts: { current_text_match_ambiguous: 1 },
    });
    expect(() => projectPaddleProseLineSegments(sourcePage({ rawText: proseLines.join("\n"),
      normalizedText: proseLines.join("\n") }), paddle([
      { text: proseLines[0]!, bbox: [20, 30, 950, 100] },
      { text: proseLines[1]!, bbox: [22, 32, 948, 98] },
    ]), identity)).toThrow("ocr_prose_segment_bbox_overlap");
    expect(() => projectPaddleProseLineSegments(sourcePage(), paddle([], { imageSha256: hash("9") }), identity))
      .toThrow("ocr_revision_render_identity_changed");
    expect(() => projectPaddleProseLineSegments(sourcePage(), paddle([], { modelManifestHash: hash("9") }), identity))
      .toThrow("ocr_revision_model_changed");
  });

  it("keeps a sparse exact line below per-lesson nontrivial coverage", () => {
    const current = sourcePage({ rawText: proseLines.join("\n"), normalizedText: proseLines.join("\n") });
    const projection = projectPaddleProseLineSegments(current, paddle([{ text: proseLines[0]!, score: 0.99 }]), identity);
    const coverage = evaluatePaddleProseLessonCoverage([projection], [
      { lessonId: "lesson-sparse", pageStart: 7, pageEnd: 7 },
    ]);
    expect(coverage).toMatchObject({ eligibleLessonCount: 0,
      rejectionReasonCounts: { prose_segment_count_below_minimum: 1 } });
  });

  it("requires successful nonzero evidence for every exact page in a lesson range", () => {
    const current = sourcePage({ rawText: proseLines.join("\n"), normalizedText: proseLines.join("\n") });
    const complete = projectPaddleProseLineSegments(current, paddle(proseLines.map((text) => ({ text }))), identity);
    const missing = evaluatePaddleProseLessonCoverage([complete], [
      { lessonId: "lesson-missing-page", pageStart: 7, pageEnd: 8 },
    ]);
    expect(missing).toMatchObject({ eligibleLessonCount: 0,
      rejectionReasonCounts: { prose_page_evidence_incomplete: 1 } });

    const emptyPage = sourcePage({ id: "00000000-0000-4000-8000-000000000008", pdfPageNumber: 8,
      rawText: proseLines.join("\n"), normalizedText: proseLines.join("\n") });
    const zero = projectPaddleProseLineSegments(emptyPage, paddle([]), identity);
    const zeroSegment = evaluatePaddleProseLessonCoverage([complete, zero], [
      { lessonId: "lesson-zero-page", pageStart: 7, pageEnd: 8 },
    ]);
    expect(zeroSegment).toMatchObject({ eligibleLessonCount: 0,
      rejectionReasonCounts: { prose_page_zero_segments: 1 } });
  });

  it("resumes page outcomes deterministically while quarantining strict overlap failures", () => {
    const current = sourcePage({ rawText: proseLines.join("\n"), normalizedText: proseLines.join("\n") });
    const complete = projectPaddleProseLineSegments(current, paddle(proseLines.map((text) => ({ text }))), identity);
    const quarantined = quarantineOcrProseProjectionPage({
      pageNumber: 8, pageIdentityHash: hash("6"), currentPageContentHash: hash("7"),
      renderImageSha256: hash("8"), engineHash: hash("2"), modelManifestHash: hash("3"),
      configHash: hash("4"), reasonCode: "paddle_ocr_bbox_overlap",
    });
    const expected = { pageNumbers: [7, 8], engineHash: hash("2"),
      modelManifestHash: hash("3"), configHash: hash("4") };
    const first = mergeOcrProseProjectionPageOutcomes([], [
      { status: "completed", projection: complete }, quarantined,
    ], expected);
    expect(first.map((entry) => [entry.status, entry.status === "completed"
      ? entry.projection.pageNumber : entry.pageNumber])).toEqual([["completed", 7], ["quarantined", 8]]);
    expect(mergeOcrProseProjectionPageOutcomes(first, [quarantined], expected)).toEqual(first);
    expect(JSON.stringify(first)).not.toMatch(/Học sinh|Giáo viên|Các nhóm|rawText|"bbox":/u);

    const conflict = quarantineOcrProseProjectionPage({ ...quarantined,
      reasonCode: "paddle_ocr_cardinality_invalid" });
    expect(() => mergeOcrProseProjectionPageOutcomes(first, [conflict], expected))
      .toThrow("ocr_prose_projection_checkpoint_conflict");
    expect(() => quarantineOcrProseProjectionPage({ ...quarantined, reasonCode: "raw source text" }))
      .toThrow("ocr_prose_projection_quarantine_invalid");
    expect(() => mergeOcrProseProjectionPageOutcomes(first, [], { ...expected, configHash: hash("9") }))
      .toThrow("ocr_prose_projection_checkpoint_identity_changed");
  });
});
