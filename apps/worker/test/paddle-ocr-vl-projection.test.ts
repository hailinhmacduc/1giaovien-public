import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  buildPaddleOcrVlTextConfigAlias,
  evaluatePaddleOcrVlPageProjection,
  evaluatePaddleOcrVlLessonProjection,
  type PaddleOcrVlPageIdentity,
  type PaddleOcrVlPass,
} from "../src/textbooks/paddle-ocr-vl-projection.js";

const hash = (digit: string) => digit.repeat(64);
const formulaTranscriptHash = (value: string) => createHash("sha256")
  .update(value.normalize("NFC").trim().replace(/\s+/gu, " ")).digest("hex");
const prose = [
  "Học sinh quan sát hiện tượng và mô tả mối liên hệ bằng lời rõ ràng.",
  "Các nhóm trao đổi nhận xét dựa trên bằng chứng đã được trình bày.",
  "Giáo viên hướng dẫn học sinh thống nhất kết luận trước lớp học.",
];

const identity: PaddleOcrVlPageIdentity = {
  expectedRenderImageSha256: hash("1"),
  expectedCurrentPageContentHash: hash("2"),
  expectedEngineHash: hash("3"),
  expectedModelManifestHash: hash("4"),
  expectedConfigHash: hash("5"),
  pageNumber: 7,
  pageWidth: 1200,
  pageHeight: 1800,
};

function pass(overrides: Partial<PaddleOcrVlPass> = {}): PaddleOcrVlPass {
  return {
    renderImageSha256: hash("1"), currentPageContentHash: hash("2"),
    engineHash: hash("3"), modelManifestHash: hash("4"), configHash: hash("5"),
    blocks: prose.map((text, index) => ({
      label: index === 0 ? "paragraph_title" as const : "text" as const,
      bbox: [40, 80 + index * 160, 1120, 180 + index * 160] as const,
      layoutConfidence: 0.97,
      text,
    })),
    ...overrides,
  };
}

describe("PaddleOCR-VL 1.5 source-bound projection", () => {
  it("aliases the exact official flat language config without changing semantics", () => {
    const flatConfig = {
      vocab_size: 103_424, hidden_size: 1_024, intermediate_size: 3_072,
      num_hidden_layers: 18, num_attention_heads: 16, num_key_value_heads: 2,
      hidden_act: "silu", max_position_embeddings: 131_072, rms_norm_eps: 1e-5,
      use_cache: false, pad_token_id: 0, tie_word_embeddings: false,
      rope_theta: 500_000,
      rope_scaling: { mrope_section: [16, 24, 24], rope_type: "default", type: "default" },
      use_bias: false, head_dim: 128, torch_dtype: "bfloat16",
      vision_config: { hidden_size: 1_152 },
    };
    const expectedTextConfig = {
      vocab_size: 103_424, hidden_size: 1_024, intermediate_size: 3_072,
      num_hidden_layers: 18, num_attention_heads: 16, num_key_value_heads: 2,
      hidden_act: "silu", max_position_embeddings: 131_072,
      initializer_range: 0.02, rms_norm_eps: 1e-5, use_cache: false,
      pad_token_id: 0, bos_token_id: 1, eos_token_id: 2,
      tie_word_embeddings: false,
      rope_parameters: { mrope_section: [16, 24, 24], rope_type: "default",
        type: "default", rope_theta: 500_000 },
      use_bias: false, head_dim: 128, dtype: "bfloat16",
    };
    const result = buildPaddleOcrVlTextConfigAlias({
      rawConfig: flatConfig, actualConfigHash: hash("d"),
      expectedConfigHash: hash("d"), expectedTextConfig,
    });

    expect(result).toMatchObject({ accepted: true, fieldCount: 19 });
    if (!result.accepted) throw new Error("expected exact config alias");
    expect(result.aliasedConfig.text_config).toEqual(expectedTextConfig);
    expect(result.aliasedConfig.tie_word_embeddings).toBe(false);
    expect(result.aliasPatchHash).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("rejects config identity, nested-config, field and embedding-behavior drift", () => {
    const expectedTextConfig = {
      vocab_size: 10, hidden_size: 8, intermediate_size: 16,
      num_hidden_layers: 2, num_attention_heads: 2, num_key_value_heads: 1,
      hidden_act: "silu", max_position_embeddings: 128, initializer_range: 0.02,
      rms_norm_eps: 1e-5, use_cache: false, pad_token_id: 0, bos_token_id: 1,
      eos_token_id: 2, tie_word_embeddings: false,
      rope_parameters: { rope_type: "default", rope_theta: 10_000 },
      use_bias: false, head_dim: 4, dtype: "bfloat16",
    };
    const rawConfig = {
      ...expectedTextConfig,
      rope_scaling: { rope_type: "default" }, rope_theta: 10_000,
      torch_dtype: "bfloat16", vision_config: {},
    };
    delete (rawConfig as Partial<typeof rawConfig>).initializer_range;
    delete (rawConfig as Partial<typeof rawConfig>).bos_token_id;
    delete (rawConfig as Partial<typeof rawConfig>).eos_token_id;
    delete (rawConfig as Partial<typeof rawConfig>).rope_parameters;

    expect(buildPaddleOcrVlTextConfigAlias({ rawConfig,
      actualConfigHash: hash("e"), expectedConfigHash: hash("f"), expectedTextConfig }))
      .toMatchObject({ accepted: false, reasonCode: "paddle_vl_config_identity_mismatch" });
    expect(buildPaddleOcrVlTextConfigAlias({ rawConfig: { ...rawConfig, text_config: {} },
      actualConfigHash: hash("e"), expectedConfigHash: hash("e"), expectedTextConfig }))
      .toMatchObject({ accepted: false, reasonCode: "paddle_vl_config_alias_ambiguous" });
    expect(buildPaddleOcrVlTextConfigAlias({ rawConfig: { ...rawConfig, hidden_size: 9 },
      actualConfigHash: hash("e"), expectedConfigHash: hash("e"), expectedTextConfig }))
      .toMatchObject({ accepted: false, reasonCode: "paddle_vl_config_semantic_mismatch" });
    expect(buildPaddleOcrVlTextConfigAlias({ rawConfig: { ...rawConfig, tie_word_embeddings: true },
      actualConfigHash: hash("e"), expectedConfigHash: hash("e"), expectedTextConfig }))
      .toMatchObject({ accepted: false, reasonCode: "paddle_vl_config_semantic_mismatch" });
  });

  it("accepts deterministic page prose only when it agrees with current text", () => {
    const first = pass();
    const result = evaluatePaddleOcrVlPageProjection({
      currentText: prose.join("\n"), firstPass: first,
      secondPass: structuredClone(first), formulaEvidence: [],
    }, identity);

    expect(result).toMatchObject({ accepted: true, pageNumber: 7,
      acceptedProseBlockCount: 3, quarantinedRegionCount: 0,
      numericTokensBefore: 0, numericTokensAfter: 0,
      coverageBucket: "high" });
    expect(JSON.stringify(result)).not.toMatch(/Học sinh|Các nhóm|Giáo viên|bbox|currentText/u);
  });

  it("accepts independent pinned OCR agreement but rejects arbitrary or numeric-drifted prose", () => {
    const currentText = "Nguồn hiện tại có chất lượng thấp và không đủ chuỗi khớp.";
    const independentOcr = {
      text: prose.join("\n"), engineHash: hash("6"),
      modelManifestHash: hash("7"), configHash: hash("8"),
    };
    expect(evaluatePaddleOcrVlPageProjection({ currentText, independentOcr,
      firstPass: pass(), secondPass: pass(), formulaEvidence: [] }, identity))
      .toMatchObject({ accepted: true, agreementKind: "independent_ocr" });
    expect(evaluatePaddleOcrVlPageProjection({ currentText,
      firstPass: pass(), secondPass: pass(), formulaEvidence: [] }, identity))
      .toMatchObject({ accepted: false, reasonCode: "paddle_vl_prose_agreement_missing" });

    const withNumber = pass({ blocks: [{ label: "text", bbox: [40, 80, 1120, 180],
      layoutConfidence: 0.97, text: "Học sinh tính 12 đại lượng trong bảng." }] });
    expect(evaluatePaddleOcrVlPageProjection({
      currentText: "Học sinh tính 13 đại lượng trong bảng.",
      independentOcr: { ...independentOcr, text: "Học sinh tính 13 đại lượng trong bảng." },
      firstPass: withNumber, secondPass: structuredClone(withNumber), formulaEvidence: [],
    }, identity)).toMatchObject({ accepted: false, reasonCode: "paddle_vl_numeric_preservation_failed" });
  });

  it("rejects nondeterminism, unknown schema, low layout confidence and identity drift", () => {
    const changed = pass({ blocks: [{ ...pass().blocks[0]!, text: `${prose[0]} khác` }, ...pass().blocks.slice(1)] });
    expect(evaluatePaddleOcrVlPageProjection({ currentText: prose.join("\n"),
      firstPass: pass(), secondPass: changed, formulaEvidence: [] }, identity))
      .toMatchObject({ accepted: false, reasonCode: "paddle_vl_pass_nondeterministic" });
    expect(evaluatePaddleOcrVlPageProjection({ currentText: prose.join("\n"),
      firstPass: pass({ blocks: [{ ...pass().blocks[0]!, label: "seal" as never }] }),
      secondPass: pass({ blocks: [{ ...pass().blocks[0]!, label: "seal" as never }] }),
      formulaEvidence: [] }, identity)).toMatchObject({ accepted: false, reasonCode: "paddle_vl_schema_invalid" });
    expect(evaluatePaddleOcrVlPageProjection({ currentText: prose.join("\n"),
      firstPass: pass({ blocks: [{ ...pass().blocks[0]!, layoutConfidence: 0.89 }] }),
      secondPass: pass({ blocks: [{ ...pass().blocks[0]!, layoutConfidence: 0.89 }] }),
      formulaEvidence: [] }, identity)).toMatchObject({ accepted: false, reasonCode: "paddle_vl_layout_confidence_low" });
    expect(evaluatePaddleOcrVlPageProjection({ currentText: prose.join("\n"),
      firstPass: pass({ modelManifestHash: hash("9") }),
      secondPass: pass({ modelManifestHash: hash("9") }), formulaEvidence: [] }, identity))
      .toMatchObject({ accepted: false, reasonCode: "paddle_vl_model_changed" });
  });

  it("requires exact verified crop evidence for formulas and quarantines tables, charts and images", () => {
    const formulaBbox = [100, 700, 800, 900] as const;
    const formulaPass = pass({ blocks: [...pass().blocks, {
      label: "formula", bbox: formulaBbox, layoutConfidence: 0.98, text: "x^{2}=1",
    }] });
    expect(evaluatePaddleOcrVlPageProjection({ currentText: prose.join("\n"),
      firstPass: formulaPass, secondPass: structuredClone(formulaPass), formulaEvidence: [] }, identity))
      .toMatchObject({ accepted: false, reasonCode: "paddle_vl_formula_unverified" });
    expect(evaluatePaddleOcrVlPageProjection({ currentText: prose.join("\n"),
      firstPass: formulaPass, secondPass: structuredClone(formulaPass), formulaEvidence: [{
        bbox: formulaBbox, result: { accepted: true, confidenceEquivalent: "adversarial_image_round_trip",
          sourceSimilarityBucket: "very_high", adversarialControlCount: 3,
          formulaHash: formulaTranscriptHash("x^{2}=1"),
          bboxHash: hash("7"), parserHash: hash("8"), rendererHash: hash("9"),
          similarityConfigHash: hash("a"), evidenceHash: hash("b") },
      }] }, identity)).toMatchObject({ accepted: false, reasonCode: "paddle_vl_formula_bbox_evidence_mismatch" });
    const bboxHash = createHash("sha256").update(JSON.stringify(formulaBbox)).digest("hex");
    expect(evaluatePaddleOcrVlPageProjection({ currentText: prose.join("\n"),
      firstPass: formulaPass, secondPass: structuredClone(formulaPass), formulaEvidence: [{
        bbox: formulaBbox, result: { accepted: true, confidenceEquivalent: "adversarial_image_round_trip",
          sourceSimilarityBucket: "very_high", adversarialControlCount: 3,
          formulaHash: formulaTranscriptHash("x^{2}=1"),
          bboxHash, parserHash: hash("8"), rendererHash: hash("9"),
          similarityConfigHash: hash("a"), evidenceHash: hash("b") },
      }] }, identity)).toMatchObject({ accepted: true, formulaRegionCount: 1,
      verifiedFormulaRegionCount: 1, quarantinedRegionCount: 0 });

    for (const label of ["table", "chart", "image"] as const) {
      const risky = pass({ blocks: [...pass().blocks, {
        label, bbox: [100, 700, 800, 900], layoutConfidence: 0.98, text: "quarantined",
      }] });
      expect(evaluatePaddleOcrVlPageProjection({ currentText: prose.join("\n"),
        firstPass: risky, secondPass: structuredClone(risky), formulaEvidence: [] }, identity))
        .toMatchObject({ accepted: false, reasonCode: "paddle_vl_nonclaimable_region_present" });
    }
  });

  it.each([
    ["mismatched evidence hash", "x^{2}=1", hash("6")],
    ["tampered formula transcript", "x^{2}=2", formulaTranscriptHash("x^{2}=1")],
    ["adversarial near-match", "x^{2}=l", formulaTranscriptHash("x^{2}=1")],
  ])("rejects %s even when exact bbox evidence is accepted", (_label, transcript, evidenceFormulaHash) => {
    const formulaBbox = [100, 700, 800, 900] as const;
    const first = pass({ blocks: [...pass().blocks, {
      label: "formula", bbox: formulaBbox, layoutConfidence: 0.98, text: transcript,
    }] });
    const bboxHash = createHash("sha256").update(JSON.stringify(formulaBbox)).digest("hex");

    expect(evaluatePaddleOcrVlPageProjection({ currentText: prose.join("\n"),
      firstPass: first, secondPass: structuredClone(first), formulaEvidence: [{
        bbox: formulaBbox, result: { accepted: true, confidenceEquivalent: "adversarial_image_round_trip",
          sourceSimilarityBucket: "very_high", adversarialControlCount: 3,
          formulaHash: evidenceFormulaHash, bboxHash, parserHash: hash("8"), rendererHash: hash("9"),
          similarityConfigHash: hash("a"), evidenceHash: hash("b") },
      }] }, identity)).toMatchObject({ accepted: false,
      reasonCode: "paddle_vl_formula_transcript_evidence_mismatch" });
  });

  it("binds formula evidence after the same NFC and whitespace normalization as the crop verifier", () => {
    const formulaBbox = [100, 700, 800, 900] as const;
    const first = pass({ blocks: [...pass().blocks, {
      label: "formula", bbox: formulaBbox, layoutConfidence: 0.98, text: "  x^{2}=1\n",
    }] });
    const bboxHash = createHash("sha256").update(JSON.stringify(formulaBbox)).digest("hex");

    expect(evaluatePaddleOcrVlPageProjection({ currentText: prose.join("\n"),
      firstPass: first, secondPass: structuredClone(first), formulaEvidence: [{
        bbox: formulaBbox, result: { accepted: true, confidenceEquivalent: "adversarial_image_round_trip",
          sourceSimilarityBucket: "very_high", adversarialControlCount: 3,
          formulaHash: formulaTranscriptHash("x^{2}=1"), bboxHash,
          parserHash: hash("8"), rendererHash: hash("9"), similarityConfigHash: hash("a"),
          evidenceHash: hash("b") },
      }] }, identity)).toMatchObject({ accepted: true, verifiedFormulaRegionCount: 1 });
  });

  it("requires all three lesson pages to pass nontrivial coverage", () => {
    const pages = [7, 8, 9].map((pageNumber) => evaluatePaddleOcrVlPageProjection({
      currentText: prose.join("\n"), firstPass: pass(), secondPass: pass(), formulaEvidence: [],
    }, { ...identity, pageNumber }));
    expect(evaluatePaddleOcrVlLessonProjection(pages, { lessonIdentityHash: hash("c"),
      pageStart: 7, pageEnd: 9 })).toMatchObject({ eligible: true, completedPageCount: 3,
      expectedPageCount: 3, coverageBucket: "high" });
    expect(evaluatePaddleOcrVlLessonProjection(pages.slice(0, 2), { lessonIdentityHash: hash("c"),
      pageStart: 7, pageEnd: 9 })).toMatchObject({ eligible: false,
      reasonCode: "paddle_vl_lesson_page_incomplete" });
  });
});
