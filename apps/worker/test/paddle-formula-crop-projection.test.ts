import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  evaluatePaddleFormulaCropProjection,
  evaluatePaddleFormulaImageRoundTripProjection,
  type FormulaCropProjectionIdentity,
  type FormulaCropProjectionInput,
} from "../src/textbooks/paddle-formula-crop-projection.js";

const hash = (digit: string) => digit.repeat(64);
const formula = String.raw`x^{2}+y^{2}=1`;
const formulaHash = createHash("sha256").update(formula).digest("hex");

const identity: FormulaCropProjectionIdentity = {
  expectedRenderImageSha256: hash("1"),
  expectedCropImageSha256: hash("2"),
  expectedEngineHash: hash("3"),
  expectedModelManifestHash: hash("4"),
  expectedConfigHash: hash("5"),
  pageWidth: 1200,
  pageHeight: 1800,
  cropBbox: [100, 200, 900, 500],
  cropLayoutLabel: "formula",
  cropLayoutConfidence: 0.97,
};

function input(overrides: Partial<FormulaCropProjectionInput> = {}): FormulaCropProjectionInput {
  const prediction = { input_path: "/private/crop.png", page_index: null, rec_formula: formula, rec_confidence: 0.96 };
  return {
    renderImageSha256: hash("1"), cropImageSha256: hash("2"), engineHash: hash("3"),
    modelManifestHash: hash("4"), configHash: hash("5"),
    firstPrediction: prediction, secondPrediction: { ...prediction },
    roundTrip: {
      parserHash: hash("6"), rendererHash: hash("7"), parsedFormulaHash: formulaHash,
      serializedFormulaHash: formulaHash, firstRenderSha256: hash("8"), secondRenderSha256: hash("8"),
    },
    ...overrides,
  };
}

describe("hash-bound PP-FormulaNet-S crop projection", () => {
  it("accepts only deterministic high-confidence crop recognition with a parser/render round trip", () => {
    const result = evaluatePaddleFormulaCropProjection(input(), identity);
    expect(result).toMatchObject({ accepted: true, confidenceBucket: "strict", formulaHash,
      parserHash: hash("6"), rendererHash: hash("7"), roundTripRenderHash: hash("8") });
    expect(JSON.stringify(result)).not.toContain(formula);
    expect(JSON.stringify(result)).not.toContain("/private/crop.png");
  });

  it("understands the current Paddle 3.2 result shape but rejects missing recognition confidence", () => {
    const currentShape = { input_path: "/private/crop.png", page_index: null, rec_formula: formula };
    expect(evaluatePaddleFormulaCropProjection(input({
      firstPrediction: currentShape, secondPrediction: { ...currentShape },
    }), identity)).toMatchObject({ accepted: false, reasonCode: "formula_recognition_confidence_missing" });
  });

  it.each([
    ["formula_crop_render_changed", { renderImageSha256: hash("9") }],
    ["formula_crop_hash_changed", { cropImageSha256: hash("9") }],
    ["formula_crop_engine_changed", { engineHash: hash("9") }],
    ["formula_crop_model_changed", { modelManifestHash: hash("9") }],
    ["formula_crop_config_changed", { configHash: hash("9") }],
  ])("rejects %s identity drift", (reasonCode, override) => {
    expect(evaluatePaddleFormulaCropProjection(input(override), identity))
      .toMatchObject({ accepted: false, reasonCode });
  });

  it("rejects bbox tamper, unknown layout labels, and low crop confidence", () => {
    expect(evaluatePaddleFormulaCropProjection(input(), { ...identity, cropBbox: [100, 200, 1300, 500] }))
      .toMatchObject({ accepted: false, reasonCode: "formula_crop_bbox_invalid" });
    expect(evaluatePaddleFormulaCropProjection(input(), { ...identity, cropLayoutLabel: "text" }))
      .toMatchObject({ accepted: false, reasonCode: "formula_crop_layout_invalid" });
    expect(evaluatePaddleFormulaCropProjection(input(), { ...identity, cropLayoutConfidence: 0.89 }))
      .toMatchObject({ accepted: false, reasonCode: "formula_crop_layout_confidence_low" });
  });

  it("rejects low confidence, unknown schemas, and nondeterministic recognition", () => {
    const low = { input_path: "/private/crop.png", page_index: null, rec_formula: formula, rec_score: 0.89 };
    expect(evaluatePaddleFormulaCropProjection(input({ firstPrediction: low, secondPrediction: { ...low } }), identity))
      .toMatchObject({ accepted: false, reasonCode: "formula_recognition_confidence_low" });
    expect(evaluatePaddleFormulaCropProjection(input({
      firstPrediction: { input_path: "x", page_index: null, rec_formula: formula, rec_confidence: 0.96, raw_text: formula },
    }), identity)).toMatchObject({ accepted: false, reasonCode: "formula_recognizer_schema_invalid" });
    expect(evaluatePaddleFormulaCropProjection(input({
      secondPrediction: { input_path: "x", page_index: null, rec_formula: `${formula}+0`, rec_confidence: 0.96 },
    }), identity)).toMatchObject({ accepted: false, reasonCode: "formula_recognition_nondeterministic" });
  });

  it("rejects malformed LaTeX, round-trip hash drift, and nondeterministic renders", () => {
    const malformed = { input_path: "x", page_index: null, rec_formula: String.raw`x^{2`, rec_confidence: 0.96 };
    expect(evaluatePaddleFormulaCropProjection(input({ firstPrediction: malformed, secondPrediction: { ...malformed } }), identity))
      .toMatchObject({ accepted: false, reasonCode: "formula_latex_invalid" });
    expect(evaluatePaddleFormulaCropProjection(input({
      roundTrip: { ...input().roundTrip, serializedFormulaHash: hash("9") },
    }), identity)).toMatchObject({ accepted: false, reasonCode: "formula_round_trip_invalid" });
    expect(evaluatePaddleFormulaCropProjection(input({
      roundTrip: { ...input().roundTrip, secondRenderSha256: hash("9") },
    }), identity)).toMatchObject({ accepted: false, reasonCode: "formula_round_trip_nondeterministic" });
  });
});

describe("confidence-equivalent adversarial formula image round trip", () => {
  const missingConfidence = { input_path: "/private/crop.png", page_index: null, rec_formula: formula };
  const strictImageEvidence = {
    similarityConfigHash: hash("9"),
    normalizedCropSha256: hash("a"),
    normalizedFirstRenderSha256: hash("b"),
    normalizedSecondRenderSha256: hash("b"),
    sourceInkRatio: 0.18,
    renderedInkRatio: 0.17,
    firstSourceSimilarity: 0.975,
    secondSourceSimilarity: 0.975,
    firstSecondSimilarity: 1,
    adversarialControls: [
      { formulaHash: hash("c"), normalizedRenderSha256: hash("d"), sourceSimilarity: 0.52 },
      { formulaHash: hash("e"), normalizedRenderSha256: hash("f"), sourceSimilarity: 0.61 },
      { formulaHash: hash("0"), normalizedRenderSha256: hash("1"), sourceSimilarity: 0.70 },
    ],
  };

  it("accepts missing model confidence only when deterministic source similarity separates wrong formulas", () => {
    const result = evaluatePaddleFormulaImageRoundTripProjection(input({
      firstPrediction: missingConfidence,
      secondPrediction: { ...missingConfidence },
    }), identity, strictImageEvidence);
    expect(result).toMatchObject({ accepted: true, confidenceEquivalent: "adversarial_image_round_trip",
      formulaHash, sourceSimilarityBucket: "very_high", adversarialControlCount: 3 });
    expect(JSON.stringify(result)).not.toContain(formula);
    expect(JSON.stringify(result)).not.toContain("/private/crop.png");
  });

  it("rejects high crop similarity when wrong-formula controls are insufficient or not discriminative", () => {
    expect(evaluatePaddleFormulaImageRoundTripProjection(input({
      firstPrediction: missingConfidence, secondPrediction: { ...missingConfidence },
    }), identity, { ...strictImageEvidence, adversarialControls: strictImageEvidence.adversarialControls.slice(0, 2) }))
      .toMatchObject({ accepted: false, reasonCode: "formula_similarity_negative_control_insufficient" });
    expect(evaluatePaddleFormulaImageRoundTripProjection(input({
      firstPrediction: missingConfidence, secondPrediction: { ...missingConfidence },
    }), identity, { ...strictImageEvidence, adversarialControls: [
      ...strictImageEvidence.adversarialControls.slice(0, 2),
      { formulaHash: hash("0"), normalizedRenderSha256: hash("1"), sourceSimilarity: 0.91 },
    ] })).toMatchObject({ accepted: false, reasonCode: "formula_similarity_not_discriminative" });
  });

  it("rejects weak source similarity, blank-like ink, render nondeterminism and identity drift", () => {
    const call = (evidence: typeof strictImageEvidence, overrides: Partial<FormulaCropProjectionInput> = {}) =>
      evaluatePaddleFormulaImageRoundTripProjection(input({ firstPrediction: missingConfidence,
        secondPrediction: { ...missingConfidence }, ...overrides }), identity, evidence);
    expect(call({ ...strictImageEvidence, firstSourceSimilarity: 0.94 }))
      .toMatchObject({ accepted: false, reasonCode: "formula_similarity_low" });
    expect(call({ ...strictImageEvidence, sourceInkRatio: 0.001 }))
      .toMatchObject({ accepted: false, reasonCode: "formula_ink_profile_invalid" });
    expect(call({ ...strictImageEvidence, normalizedSecondRenderSha256: hash("c") }))
      .toMatchObject({ accepted: false, reasonCode: "formula_round_trip_nondeterministic" });
    expect(call(strictImageEvidence, { cropImageSha256: hash("9") }))
      .toMatchObject({ accepted: false, reasonCode: "formula_crop_hash_changed" });
  });
});
