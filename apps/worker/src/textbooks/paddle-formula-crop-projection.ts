import { createHash } from "node:crypto";

const SHA256 = /^[a-f0-9]{64}$/u;
const MIN_CONFIDENCE = 0.9;
const ALLOWED_RESULT_KEYS = new Set([
  "input_path",
  "page_index",
  "rec_formula",
  "rec_confidence",
  "rec_score",
]);

export interface FormulaCropProjectionIdentity {
  expectedRenderImageSha256: string;
  expectedCropImageSha256: string;
  expectedEngineHash: string;
  expectedModelManifestHash: string;
  expectedConfigHash: string;
  pageWidth: number;
  pageHeight: number;
  cropBbox: readonly [number, number, number, number];
  cropLayoutLabel: string;
  cropLayoutConfidence: number;
}

export interface FormulaRoundTripEvidence {
  parserHash: string;
  rendererHash: string;
  parsedFormulaHash: string;
  serializedFormulaHash: string;
  firstRenderSha256: string;
  secondRenderSha256: string;
}

export interface FormulaCropProjectionInput {
  renderImageSha256: string;
  cropImageSha256: string;
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  firstPrediction: unknown;
  secondPrediction: unknown;
  roundTrip: FormulaRoundTripEvidence;
}

export type FormulaCropProjectionResult = {
  accepted: true;
  confidenceBucket: "strict" | "very_high";
  formulaHash: string;
  bboxHash: string;
  parserHash: string;
  rendererHash: string;
  roundTripRenderHash: string;
  evidenceHash: string;
} | {
  accepted: false;
  reasonCode: FormulaCropProjectionReason;
  diagnosticHash: string;
};

export type FormulaCropProjectionReason =
  | "formula_crop_identity_invalid"
  | "formula_crop_render_changed"
  | "formula_crop_hash_changed"
  | "formula_crop_engine_changed"
  | "formula_crop_model_changed"
  | "formula_crop_config_changed"
  | "formula_crop_bbox_invalid"
  | "formula_crop_layout_invalid"
  | "formula_crop_layout_confidence_low"
  | "formula_recognizer_schema_invalid"
  | "formula_recognition_confidence_missing"
  | "formula_recognition_confidence_low"
  | "formula_recognition_nondeterministic"
  | "formula_latex_invalid"
  | "formula_round_trip_invalid"
  | "formula_round_trip_nondeterministic"
  | "formula_similarity_invalid"
  | "formula_similarity_low"
  | "formula_similarity_negative_control_insufficient"
  | "formula_similarity_not_discriminative"
  | "formula_ink_profile_invalid";

export interface FormulaImageRoundTripEvidence {
  similarityConfigHash: string;
  normalizedCropSha256: string;
  normalizedFirstRenderSha256: string;
  normalizedSecondRenderSha256: string;
  sourceInkRatio: number;
  renderedInkRatio: number;
  firstSourceSimilarity: number;
  secondSourceSimilarity: number;
  firstSecondSimilarity: number;
  adversarialControls: Array<{
    formulaHash: string;
    normalizedRenderSha256: string;
    sourceSimilarity: number;
  }>;
}

export type FormulaImageRoundTripProjectionResult = {
  accepted: true;
  confidenceEquivalent: "adversarial_image_round_trip";
  sourceSimilarityBucket: "very_high";
  adversarialControlCount: number;
  formulaHash: string;
  bboxHash: string;
  parserHash: string;
  rendererHash: string;
  similarityConfigHash: string;
  evidenceHash: string;
} | {
  accepted: false;
  reasonCode: FormulaCropProjectionReason;
  diagnosticHash: string;
};

type ParsedPrediction = { formula: string; confidence: number | null };

/**
 * Evaluates a hash-bound formula crop without returning formula text or crop
 * geometry. The official PP-FormulaNet-S Paddle 3.2 result is understood, but
 * remains ineligible when it does not provide a recognition confidence.
 */
export function evaluatePaddleFormulaCropProjection(
  input: FormulaCropProjectionInput,
  identity: FormulaCropProjectionIdentity,
): FormulaCropProjectionResult {
  const rejection = (reasonCode: FormulaCropProjectionReason): FormulaCropProjectionResult => ({
    accepted: false,
    reasonCode,
    diagnosticHash: sha256(stableJson({
      reasonCode,
      renderImageSha256: safeHash(input.renderImageSha256),
      cropImageSha256: safeHash(input.cropImageSha256),
      engineHash: safeHash(input.engineHash),
      modelManifestHash: safeHash(input.modelManifestHash),
      configHash: safeHash(input.configHash),
    })),
  });

  if (![input.renderImageSha256, input.cropImageSha256, input.engineHash,
    input.modelManifestHash, input.configHash, identity.expectedRenderImageSha256,
    identity.expectedCropImageSha256, identity.expectedEngineHash,
    identity.expectedModelManifestHash, identity.expectedConfigHash].every(isSha256)) {
    return rejection("formula_crop_identity_invalid");
  }
  if (input.renderImageSha256 !== identity.expectedRenderImageSha256) {
    return rejection("formula_crop_render_changed");
  }
  if (input.cropImageSha256 !== identity.expectedCropImageSha256) {
    return rejection("formula_crop_hash_changed");
  }
  if (input.engineHash !== identity.expectedEngineHash) {
    return rejection("formula_crop_engine_changed");
  }
  if (input.modelManifestHash !== identity.expectedModelManifestHash) {
    return rejection("formula_crop_model_changed");
  }
  if (input.configHash !== identity.expectedConfigHash) {
    return rejection("formula_crop_config_changed");
  }
  if (!isValidBbox(identity.cropBbox, identity.pageWidth, identity.pageHeight)) {
    return rejection("formula_crop_bbox_invalid");
  }
  if (identity.cropLayoutLabel !== "formula") {
    return rejection("formula_crop_layout_invalid");
  }
  if (!Number.isFinite(identity.cropLayoutConfidence) || identity.cropLayoutConfidence < MIN_CONFIDENCE
    || identity.cropLayoutConfidence > 1) {
    return rejection("formula_crop_layout_confidence_low");
  }

  const first = parsePrediction(input.firstPrediction);
  const second = parsePrediction(input.secondPrediction);
  if (!first || !second) return rejection("formula_recognizer_schema_invalid");
  if (first.confidence === null || second.confidence === null) {
    return rejection("formula_recognition_confidence_missing");
  }
  if (first.confidence < MIN_CONFIDENCE || second.confidence < MIN_CONFIDENCE) {
    return rejection("formula_recognition_confidence_low");
  }
  if (first.formula !== second.formula || first.confidence !== second.confidence) {
    return rejection("formula_recognition_nondeterministic");
  }
  const normalizedFormula = normalizePaddleFormulaTranscript(first.formula);
  if (!isStructurallyValidLatex(normalizedFormula)) return rejection("formula_latex_invalid");

  const formulaHash = sha256(normalizedFormula);
  const roundTrip = input.roundTrip;
  if (![roundTrip.parserHash, roundTrip.rendererHash, roundTrip.parsedFormulaHash,
    roundTrip.serializedFormulaHash, roundTrip.firstRenderSha256,
    roundTrip.secondRenderSha256].every(isSha256)
    || roundTrip.parsedFormulaHash !== formulaHash
    || roundTrip.serializedFormulaHash !== formulaHash) {
    return rejection("formula_round_trip_invalid");
  }
  if (roundTrip.firstRenderSha256 !== roundTrip.secondRenderSha256) {
    return rejection("formula_round_trip_nondeterministic");
  }

  const bboxHash = sha256(stableJson(identity.cropBbox));
  const evidence = {
    renderImageSha256: input.renderImageSha256,
    cropImageSha256: input.cropImageSha256,
    engineHash: input.engineHash,
    modelManifestHash: input.modelManifestHash,
    configHash: input.configHash,
    formulaHash,
    bboxHash,
    confidenceBucket: first.confidence >= 0.97 ? "very_high" as const : "strict" as const,
    parserHash: roundTrip.parserHash,
    rendererHash: roundTrip.rendererHash,
    roundTripRenderHash: roundTrip.firstRenderSha256,
  };
  return { accepted: true, ...evidence, evidenceHash: sha256(stableJson(evidence)) };
}

/**
 * Optional confidence-equivalent gate for official FormulaNet results which
 * omit a recognition score. It requires deterministic rendering of the parsed
 * LaTeX to match the source crop while multiple wrong-formula renders remain
 * decisively separated. It never returns formula text or crop geometry.
 */
export function evaluatePaddleFormulaImageRoundTripProjection(
  input: FormulaCropProjectionInput,
  identity: FormulaCropProjectionIdentity,
  imageEvidence: FormulaImageRoundTripEvidence,
): FormulaImageRoundTripProjectionResult {
  const rejection = (reasonCode: FormulaCropProjectionReason): FormulaImageRoundTripProjectionResult => ({
    accepted: false,
    reasonCode,
    diagnosticHash: sha256(stableJson({
      reasonCode,
      renderImageSha256: safeHash(input.renderImageSha256),
      cropImageSha256: safeHash(input.cropImageSha256),
      engineHash: safeHash(input.engineHash),
      modelManifestHash: safeHash(input.modelManifestHash),
      configHash: safeHash(input.configHash),
      similarityConfigHash: safeHash(imageEvidence.similarityConfigHash),
    })),
  });
  if (![input.renderImageSha256, input.cropImageSha256, input.engineHash,
    input.modelManifestHash, input.configHash, identity.expectedRenderImageSha256,
    identity.expectedCropImageSha256, identity.expectedEngineHash,
    identity.expectedModelManifestHash, identity.expectedConfigHash].every(isSha256)) {
    return rejection("formula_crop_identity_invalid");
  }
  if (input.renderImageSha256 !== identity.expectedRenderImageSha256) return rejection("formula_crop_render_changed");
  if (input.cropImageSha256 !== identity.expectedCropImageSha256) return rejection("formula_crop_hash_changed");
  if (input.engineHash !== identity.expectedEngineHash) return rejection("formula_crop_engine_changed");
  if (input.modelManifestHash !== identity.expectedModelManifestHash) return rejection("formula_crop_model_changed");
  if (input.configHash !== identity.expectedConfigHash) return rejection("formula_crop_config_changed");
  if (!isValidBbox(identity.cropBbox, identity.pageWidth, identity.pageHeight)) {
    return rejection("formula_crop_bbox_invalid");
  }
  if (identity.cropLayoutLabel !== "formula") return rejection("formula_crop_layout_invalid");
  if (!Number.isFinite(identity.cropLayoutConfidence) || identity.cropLayoutConfidence < MIN_CONFIDENCE
    || identity.cropLayoutConfidence > 1) return rejection("formula_crop_layout_confidence_low");

  const first = parsePrediction(input.firstPrediction);
  const second = parsePrediction(input.secondPrediction);
  if (!first || !second) return rejection("formula_recognizer_schema_invalid");
  if (first.formula !== second.formula || first.confidence !== second.confidence) {
    return rejection("formula_recognition_nondeterministic");
  }
  const normalizedFormula = normalizePaddleFormulaTranscript(first.formula);
  if (!isStructurallyValidLatex(normalizedFormula)) return rejection("formula_latex_invalid");
  const formulaHash = sha256(normalizedFormula);
  const roundTrip = input.roundTrip;
  if (![roundTrip.parserHash, roundTrip.rendererHash, roundTrip.parsedFormulaHash,
    roundTrip.serializedFormulaHash, roundTrip.firstRenderSha256,
    roundTrip.secondRenderSha256].every(isSha256)
    || roundTrip.parsedFormulaHash !== formulaHash || roundTrip.serializedFormulaHash !== formulaHash) {
    return rejection("formula_round_trip_invalid");
  }
  if (roundTrip.firstRenderSha256 !== roundTrip.secondRenderSha256
    || imageEvidence.normalizedFirstRenderSha256 !== imageEvidence.normalizedSecondRenderSha256) {
    return rejection("formula_round_trip_nondeterministic");
  }
  if (![imageEvidence.similarityConfigHash, imageEvidence.normalizedCropSha256,
    imageEvidence.normalizedFirstRenderSha256, imageEvidence.normalizedSecondRenderSha256].every(isSha256)
    || ![imageEvidence.firstSourceSimilarity, imageEvidence.secondSourceSimilarity,
      imageEvidence.firstSecondSimilarity].every(isUnitInterval)
    || !Array.isArray(imageEvidence.adversarialControls) || imageEvidence.adversarialControls.length > 16) {
    return rejection("formula_similarity_invalid");
  }
  if (!isInkRatio(imageEvidence.sourceInkRatio) || !isInkRatio(imageEvidence.renderedInkRatio)
    || Math.abs(imageEvidence.sourceInkRatio - imageEvidence.renderedInkRatio)
      / Math.max(imageEvidence.sourceInkRatio, imageEvidence.renderedInkRatio) > 0.15) {
    return rejection("formula_ink_profile_invalid");
  }
  if (imageEvidence.firstSourceSimilarity < 0.96 || imageEvidence.secondSourceSimilarity < 0.96
    || imageEvidence.firstSecondSimilarity < 0.999) {
    return rejection("formula_similarity_low");
  }
  if (imageEvidence.adversarialControls.length < 3) {
    return rejection("formula_similarity_negative_control_insufficient");
  }
  const adversarialHashes = new Set<string>();
  for (const control of imageEvidence.adversarialControls) {
    if (!isSha256(control.formulaHash) || !isSha256(control.normalizedRenderSha256)
      || !isUnitInterval(control.sourceSimilarity) || control.formulaHash === formulaHash
      || control.normalizedRenderSha256 === imageEvidence.normalizedFirstRenderSha256) {
      return rejection("formula_similarity_invalid");
    }
    const key = `${control.formulaHash}:${control.normalizedRenderSha256}`;
    if (adversarialHashes.has(key)) return rejection("formula_similarity_invalid");
    adversarialHashes.add(key);
  }
  const worstWrongSimilarity = Math.max(...imageEvidence.adversarialControls.map((item) => item.sourceSimilarity));
  const sourceSimilarity = Math.min(imageEvidence.firstSourceSimilarity, imageEvidence.secondSourceSimilarity);
  if (worstWrongSimilarity > 0.8 || sourceSimilarity - worstWrongSimilarity < 0.15) {
    return rejection("formula_similarity_not_discriminative");
  }
  const evidence = {
    confidenceEquivalent: "adversarial_image_round_trip" as const,
    sourceSimilarityBucket: "very_high" as const,
    adversarialControlCount: imageEvidence.adversarialControls.length,
    formulaHash,
    bboxHash: sha256(stableJson(identity.cropBbox)),
    parserHash: roundTrip.parserHash,
    rendererHash: roundTrip.rendererHash,
    similarityConfigHash: imageEvidence.similarityConfigHash,
  };
  return { accepted: true, ...evidence, evidenceHash: sha256(stableJson(evidence)) };
}

function parsePrediction(value: unknown): ParsedPrediction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !ALLOWED_RESULT_KEYS.has(key))) return null;
  if (typeof record.input_path !== "string"
    || !(record.page_index === null || Number.isSafeInteger(record.page_index))
    || typeof record.rec_formula !== "string") return null;
  const confidence = record.rec_confidence ?? record.rec_score;
  if (confidence === undefined) return { formula: record.rec_formula, confidence: null };
  if (!Number.isFinite(confidence) || typeof confidence !== "number" || confidence < 0 || confidence > 1) return null;
  return { formula: record.rec_formula, confidence };
}

export function normalizePaddleFormulaTranscript(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ");
}

function isStructurallyValidLatex(value: string): boolean {
  if (!value || value.length > 10_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)) return false;
  let depth = 0;
  for (const character of value) {
    if (character === "{") depth += 1;
    if (character === "}") depth -= 1;
    if (depth < 0 || depth > 100) return false;
  }
  return depth === 0;
}

function isValidBbox(bbox: readonly number[], width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || bbox.length !== 4
    || !bbox.every(Number.isFinite)) return false;
  const [x0, y0, x1, y1] = bbox;
  return x0 !== undefined && y0 !== undefined && x1 !== undefined && y1 !== undefined
    && x0 >= 0 && y0 >= 0 && x1 > x0 && y1 > y0 && x1 <= width && y1 <= height;
}

function isSha256(value: unknown): value is string {
  return typeof value === "string" && SHA256.test(value);
}

function isUnitInterval(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isInkRatio(value: unknown): value is number {
  return isUnitInterval(value) && value >= 0.01 && value <= 0.8;
}

function safeHash(value: unknown): string | null {
  return isSha256(value) ? value : null;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
