import { createHash } from "node:crypto";

import {
  normalizePaddleFormulaTranscript,
  type FormulaImageRoundTripProjectionResult,
} from "./paddle-formula-crop-projection.js";

const SHA256 = /^[a-f0-9]{64}$/u;
const MIN_LAYOUT_CONFIDENCE = 0.9;
const MIN_PAGE_COVERAGE = 0.5;
const MAX_BLOCKS = 2_000;
const PROSE_LABELS = new Set(["text", "paragraph_title", "title"]);
const RISK_LABELS = new Set(["table", "chart", "image"]);
const ALL_LABELS = new Set([...PROSE_LABELS, ...RISK_LABELS, "formula"]);
const TEXT_CONFIG_FIELDS = [
  "vocab_size", "hidden_size", "intermediate_size", "num_hidden_layers",
  "num_attention_heads", "num_key_value_heads", "hidden_act",
  "max_position_embeddings", "initializer_range", "rms_norm_eps", "use_cache",
  "pad_token_id", "bos_token_id", "eos_token_id", "tie_word_embeddings",
  "rope_parameters", "use_bias", "head_dim", "dtype",
] as const;

export interface PaddleOcrVlPageIdentity {
  expectedRenderImageSha256: string;
  expectedCurrentPageContentHash: string;
  expectedEngineHash: string;
  expectedModelManifestHash: string;
  expectedConfigHash: string;
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
}

export interface PaddleOcrVlBlock {
  label: "text" | "paragraph_title" | "title" | "formula" | "table" | "chart" | "image";
  bbox: readonly [number, number, number, number];
  layoutConfidence: number;
  text: string;
}

export interface PaddleOcrVlPass {
  renderImageSha256: string;
  currentPageContentHash: string;
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  blocks: PaddleOcrVlBlock[];
}

export interface PaddleOcrVlFormulaEvidence {
  bbox: readonly [number, number, number, number];
  result: FormulaImageRoundTripProjectionResult;
}

export interface PaddleOcrVlProjectionInput {
  currentText: string;
  independentOcr?: {
    text: string;
    engineHash: string;
    modelManifestHash: string;
    configHash: string;
  };
  firstPass: PaddleOcrVlPass;
  secondPass: PaddleOcrVlPass;
  formulaEvidence: PaddleOcrVlFormulaEvidence[];
}

export type PaddleOcrVlProjectionReason =
  | "paddle_vl_identity_invalid"
  | "paddle_vl_render_changed"
  | "paddle_vl_current_page_changed"
  | "paddle_vl_engine_changed"
  | "paddle_vl_model_changed"
  | "paddle_vl_config_changed"
  | "paddle_vl_schema_invalid"
  | "paddle_vl_pass_nondeterministic"
  | "paddle_vl_layout_confidence_low"
  | "paddle_vl_bbox_overlap"
  | "paddle_vl_numeric_preservation_failed"
  | "paddle_vl_prose_agreement_missing"
  | "paddle_vl_prose_coverage_insufficient"
  | "paddle_vl_formula_unverified"
  | "paddle_vl_formula_bbox_evidence_mismatch"
  | "paddle_vl_formula_transcript_evidence_mismatch"
  | "paddle_vl_nonclaimable_region_present";

export type PaddleOcrVlPageProjectionResult = {
  accepted: true;
  pageNumber: number;
  pageIdentityHash: string;
  agreementKind: "current_text" | "independent_ocr";
  acceptedProseBlockCount: number;
  acceptedProseCharacterCount: number;
  currentCharacterCount: number;
  formulaRegionCount: number;
  verifiedFormulaRegionCount: number;
  quarantinedRegionCount: 0;
  numericTokensBefore: number;
  numericTokensAfter: number;
  coverageBucket: "substantial" | "high";
  evidenceHash: string;
} | {
  accepted: false;
  pageNumber: number;
  reasonCode: PaddleOcrVlProjectionReason;
  diagnosticHash: string;
};

export interface PaddleOcrVlLessonIdentity {
  lessonIdentityHash: string;
  pageStart: number;
  pageEnd: number;
}

export type PaddleOcrVlLessonProjectionResult = {
  lessonIdentityHash: string;
  eligible: boolean;
  completedPageCount: number;
  expectedPageCount: number;
  coverageBucket: "none" | "sparse" | "partial" | "substantial" | "high";
  reasonCode: null | "paddle_vl_lesson_page_incomplete" | "paddle_vl_lesson_page_rejected"
    | "paddle_vl_lesson_coverage_insufficient";
  evidenceHash: string;
};

export interface PaddleOcrVlTextConfigAliasInput {
  rawConfig: unknown;
  actualConfigHash: string;
  expectedConfigHash: string;
  expectedTextConfig: Readonly<Record<string, unknown>>;
}

export type PaddleOcrVlTextConfigAliasResult = {
  accepted: true;
  aliasedConfig: Record<string, unknown> & { text_config: Record<string, unknown> };
  fieldCount: number;
  aliasPatchHash: string;
} | {
  accepted: false;
  reasonCode: "paddle_vl_config_identity_mismatch" | "paddle_vl_config_alias_ambiguous"
    | "paddle_vl_config_semantic_mismatch";
  diagnosticHash: string;
};

/**
 * Builds the in-memory Transformers v5 `text_config` alias from the official
 * checkpoint's legacy flat language fields. It accepts only an exact, caller-
 * pinned semantic contract; it does not write a config or change root values.
 */
export function buildPaddleOcrVlTextConfigAlias(
  input: PaddleOcrVlTextConfigAliasInput,
): PaddleOcrVlTextConfigAliasResult {
  const reject = (reasonCode: Extract<PaddleOcrVlTextConfigAliasResult,
    { accepted: false }>["reasonCode"]): PaddleOcrVlTextConfigAliasResult => ({
    accepted: false,
    reasonCode,
    diagnosticHash: sha256(stableJson({
      reasonCode,
      actualConfigHash: safeHash(input.actualConfigHash),
      expectedConfigHash: safeHash(input.expectedConfigHash),
    })),
  });
  if (!isSha256(input.actualConfigHash) || !isSha256(input.expectedConfigHash)
    || input.actualConfigHash !== input.expectedConfigHash) {
    return reject("paddle_vl_config_identity_mismatch");
  }
  if (!isRecord(input.rawConfig) || !isRecord(input.expectedTextConfig)) {
    return reject("paddle_vl_config_semantic_mismatch");
  }
  const rawConfig = input.rawConfig;
  const expectedTextConfig = input.expectedTextConfig;
  if (["text_config", "llm_config", "model_config"].some((key) => key in rawConfig)) {
    return reject("paddle_vl_config_alias_ambiguous");
  }
  if (stableJson(Object.keys(expectedTextConfig).sort())
    !== stableJson([...TEXT_CONFIG_FIELDS].sort())) {
    return reject("paddle_vl_config_semantic_mismatch");
  }

  const ropeScaling = rawConfig.rope_scaling;
  if (!isRecord(ropeScaling) || !Number.isFinite(rawConfig.rope_theta as number)) {
    return reject("paddle_vl_config_semantic_mismatch");
  }
  const derivedTextConfig: Record<string, unknown> = {
    vocab_size: rawConfig.vocab_size,
    hidden_size: rawConfig.hidden_size,
    intermediate_size: rawConfig.intermediate_size,
    num_hidden_layers: rawConfig.num_hidden_layers,
    num_attention_heads: rawConfig.num_attention_heads,
    num_key_value_heads: rawConfig.num_key_value_heads,
    hidden_act: rawConfig.hidden_act,
    max_position_embeddings: rawConfig.max_position_embeddings,
    initializer_range: rawConfig.initializer_range ?? 0.02,
    rms_norm_eps: rawConfig.rms_norm_eps,
    use_cache: rawConfig.use_cache,
    pad_token_id: rawConfig.pad_token_id,
    bos_token_id: rawConfig.bos_token_id ?? 1,
    eos_token_id: rawConfig.eos_token_id ?? 2,
    tie_word_embeddings: rawConfig.tie_word_embeddings,
    rope_parameters: { ...ropeScaling, rope_theta: rawConfig.rope_theta },
    use_bias: rawConfig.use_bias,
    head_dim: rawConfig.head_dim,
    dtype: rawConfig.dtype ?? rawConfig.torch_dtype,
  };
  if (stableJson(derivedTextConfig) !== stableJson(expectedTextConfig)
    || derivedTextConfig.tie_word_embeddings !== rawConfig.tie_word_embeddings) {
    return reject("paddle_vl_config_semantic_mismatch");
  }
  const aliasedConfig = { ...rawConfig, text_config: derivedTextConfig };
  return {
    accepted: true,
    aliasedConfig,
    fieldCount: TEXT_CONFIG_FIELDS.length,
    aliasPatchHash: sha256(stableJson({
      version: "paddle_vl_flat_text_config_alias_v1",
      configHash: input.actualConfigHash,
      textConfig: derivedTextConfig,
    })),
  };
}

/**
 * Evaluates two local PaddleOCR-VL passes without returning model text or
 * geometry. A VLM observation is only corroborating evidence: prose must also
 * match current page text or one separately pinned OCR result, and complex
 * regions retain their independent evidence requirements.
 */
export function evaluatePaddleOcrVlPageProjection(
  input: PaddleOcrVlProjectionInput,
  identity: PaddleOcrVlPageIdentity,
): PaddleOcrVlPageProjectionResult {
  const reject = (reasonCode: PaddleOcrVlProjectionReason): PaddleOcrVlPageProjectionResult => ({
    accepted: false,
    pageNumber: Number.isSafeInteger(identity.pageNumber) ? identity.pageNumber : 0,
    reasonCode,
    diagnosticHash: sha256(stableJson({
      reasonCode,
      renderImageSha256: safeHash(input.firstPass?.renderImageSha256),
      currentPageContentHash: safeHash(input.firstPass?.currentPageContentHash),
      engineHash: safeHash(input.firstPass?.engineHash),
      modelManifestHash: safeHash(input.firstPass?.modelManifestHash),
      configHash: safeHash(input.firstPass?.configHash),
    })),
  });

  if (!validIdentity(identity) || !validPassHeader(input.firstPass) || !validPassHeader(input.secondPass)) {
    return reject("paddle_vl_identity_invalid");
  }
  for (const pass of [input.firstPass, input.secondPass]) {
    if (pass.renderImageSha256 !== identity.expectedRenderImageSha256) return reject("paddle_vl_render_changed");
    if (pass.currentPageContentHash !== identity.expectedCurrentPageContentHash) {
      return reject("paddle_vl_current_page_changed");
    }
    if (pass.engineHash !== identity.expectedEngineHash) return reject("paddle_vl_engine_changed");
    if (pass.modelManifestHash !== identity.expectedModelManifestHash) return reject("paddle_vl_model_changed");
    if (pass.configHash !== identity.expectedConfigHash) return reject("paddle_vl_config_changed");
  }
  if (!validBlocks(input.firstPass.blocks, identity) || !validBlocks(input.secondPass.blocks, identity)) {
    return reject("paddle_vl_schema_invalid");
  }
  if (stableJson(normalizedBlocks(input.firstPass.blocks)) !== stableJson(normalizedBlocks(input.secondPass.blocks))) {
    return reject("paddle_vl_pass_nondeterministic");
  }
  if (input.firstPass.blocks.some((block) => block.layoutConfidence < MIN_LAYOUT_CONFIDENCE)) {
    return reject("paddle_vl_layout_confidence_low");
  }
  if (hasOverlap(input.firstPass.blocks)) return reject("paddle_vl_bbox_overlap");

  const risky = input.firstPass.blocks.filter((block) => RISK_LABELS.has(block.label));
  if (risky.length > 0) return reject("paddle_vl_nonclaimable_region_present");

  const formulaBlocks = input.firstPass.blocks.filter((block) => block.label === "formula");
  for (const block of formulaBlocks) {
    const evidence = input.formulaEvidence.find((item) => sameBbox(item.bbox, block.bbox));
    if (!evidence || !evidence.result.accepted) return reject("paddle_vl_formula_unverified");
    if (evidence.result.bboxHash !== sha256(stableJson(block.bbox))) {
      return reject("paddle_vl_formula_bbox_evidence_mismatch");
    }
    if (evidence.result.formulaHash !== sha256(normalizePaddleFormulaTranscript(block.text))) {
      return reject("paddle_vl_formula_transcript_evidence_mismatch");
    }
  }
  if (input.formulaEvidence.some((item) => !formulaBlocks.some((block) => sameBbox(item.bbox, block.bbox)))) {
    return reject("paddle_vl_formula_bbox_evidence_mismatch");
  }

  const currentText = normalizeText(input.currentText);
  const independentText = normalizeText(input.independentOcr?.text ?? "");
  if (!currentText && !independentText) return reject("paddle_vl_prose_agreement_missing");
  if (input.independentOcr && ![input.independentOcr.engineHash,
    input.independentOcr.modelManifestHash, input.independentOcr.configHash].every(isSha256)) {
    return reject("paddle_vl_identity_invalid");
  }

  const proseBlocks = input.firstPass.blocks.filter((block) => PROSE_LABELS.has(block.label));
  let agreementKind: "current_text" | "independent_ocr" = "current_text";
  let acceptedCharacters = 0;
  let numericBefore = 0;
  let numericAfter = 0;
  for (const block of proseBlocks) {
    const normalized = normalizeText(block.text);
    if (!normalized) return reject("paddle_vl_schema_invalid");
    const blockNumbers = numericTokens(normalized);
    numericAfter += blockNumbers.length;
    const currentHas = uniquePhraseMatch(currentText, normalized);
    const independentHas = uniquePhraseMatch(independentText, normalized);
    if (!currentHas && !independentHas) {
      const authorityNumbers = new Set([...numericTokens(currentText), ...numericTokens(independentText)]);
      if (blockNumbers.length > 0 && blockNumbers.some((token) => !authorityNumbers.has(token))) {
        return reject("paddle_vl_numeric_preservation_failed");
      }
      return reject("paddle_vl_prose_agreement_missing");
    }
    if (!currentHas) agreementKind = "independent_ocr";
    const authority = currentHas ? currentText : independentText;
    const authorityNumbers = numericTokens(normalized);
    numericBefore += authorityNumbers.length;
    if (stableJson(authorityNumbers) !== stableJson(blockNumbers) || !authority.includes(normalized)) {
      return reject("paddle_vl_numeric_preservation_failed");
    }
    acceptedCharacters += Array.from(normalized).length;
  }
  const authorityText = agreementKind === "current_text" ? currentText : independentText;
  const currentCharacterCount = Array.from(authorityText).length;
  const coverage = currentCharacterCount > 0 ? Math.min(1, acceptedCharacters / currentCharacterCount) : 0;
  if (proseBlocks.length < 1 || coverage < MIN_PAGE_COVERAGE) {
    return reject("paddle_vl_prose_coverage_insufficient");
  }

  const withoutHash = {
    pageNumber: identity.pageNumber,
    pageIdentityHash: sha256(stableJson({
      pageNumber: identity.pageNumber,
      contentHash: identity.expectedCurrentPageContentHash,
      renderHash: identity.expectedRenderImageSha256,
    })),
    agreementKind,
    acceptedProseBlockCount: proseBlocks.length,
    acceptedProseCharacterCount: acceptedCharacters,
    currentCharacterCount,
    formulaRegionCount: formulaBlocks.length,
    verifiedFormulaRegionCount: formulaBlocks.length,
    quarantinedRegionCount: 0 as const,
    numericTokensBefore: numericBefore,
    numericTokensAfter: numericAfter,
    coverageBucket: coverage >= 0.8 ? "high" as const : "substantial" as const,
  };
  return { accepted: true, ...withoutHash, evidenceHash: sha256(stableJson(withoutHash)) };
}

export function evaluatePaddleOcrVlLessonProjection(
  pages: readonly PaddleOcrVlPageProjectionResult[],
  identity: PaddleOcrVlLessonIdentity,
): PaddleOcrVlLessonProjectionResult {
  if (!isSha256(identity.lessonIdentityHash) || !Number.isSafeInteger(identity.pageStart)
    || !Number.isSafeInteger(identity.pageEnd) || identity.pageStart < 1 || identity.pageEnd < identity.pageStart) {
    throw new Error("paddle_vl_lesson_identity_invalid");
  }
  const expectedPageCount = identity.pageEnd - identity.pageStart + 1;
  const pageNumbers = pages.map((page) => page.pageNumber);
  const uniqueNumbers = new Set(pageNumbers);
  let reasonCode: PaddleOcrVlLessonProjectionResult["reasonCode"] = null;
  if (pages.length !== expectedPageCount || uniqueNumbers.size !== expectedPageCount
    || Array.from({ length: expectedPageCount }, (_, index) => identity.pageStart + index)
      .some((pageNumber) => !uniqueNumbers.has(pageNumber))) {
    reasonCode = "paddle_vl_lesson_page_incomplete";
  } else if (pages.some((page) => !page.accepted)) {
    reasonCode = "paddle_vl_lesson_page_rejected";
  }
  const acceptedPages = pages.filter((page): page is Extract<PaddleOcrVlPageProjectionResult, { accepted: true }> => page.accepted);
  const acceptedCharacters = acceptedPages.reduce((sum, page) => sum + page.acceptedProseCharacterCount, 0);
  const currentCharacters = acceptedPages.reduce((sum, page) => sum + page.currentCharacterCount, 0);
  const coverage = currentCharacters > 0 ? Math.min(1, acceptedCharacters / currentCharacters) : 0;
  if (reasonCode === null && coverage < MIN_PAGE_COVERAGE) reasonCode = "paddle_vl_lesson_coverage_insufficient";
  const coverageBucket = coverage === 0 ? "none" as const : coverage < 0.25 ? "sparse" as const
    : coverage < 0.5 ? "partial" as const : coverage < 0.8 ? "substantial" as const : "high" as const;
  const withoutHash = {
    lessonIdentityHash: identity.lessonIdentityHash,
    eligible: reasonCode === null,
    completedPageCount: acceptedPages.length,
    expectedPageCount,
    coverageBucket,
    reasonCode,
  };
  return { ...withoutHash, evidenceHash: sha256(stableJson(withoutHash)) };
}

function validIdentity(identity: PaddleOcrVlPageIdentity): boolean {
  return [identity.expectedRenderImageSha256, identity.expectedCurrentPageContentHash,
    identity.expectedEngineHash, identity.expectedModelManifestHash,
    identity.expectedConfigHash].every(isSha256)
    && Number.isSafeInteger(identity.pageNumber) && identity.pageNumber > 0
    && Number.isSafeInteger(identity.pageWidth) && identity.pageWidth > 0
    && Number.isSafeInteger(identity.pageHeight) && identity.pageHeight > 0;
}

function validPassHeader(pass: PaddleOcrVlPass): boolean {
  return !!pass && typeof pass === "object" && !Array.isArray(pass)
    && Object.keys(pass).every((key) => ["renderImageSha256", "currentPageContentHash", "engineHash",
      "modelManifestHash", "configHash", "blocks"].includes(key))
    && [pass.renderImageSha256, pass.currentPageContentHash, pass.engineHash,
      pass.modelManifestHash, pass.configHash].every(isSha256)
    && Array.isArray(pass.blocks);
}

function validBlocks(blocks: readonly PaddleOcrVlBlock[], identity: PaddleOcrVlPageIdentity): boolean {
  return blocks.length >= 1 && blocks.length <= MAX_BLOCKS && blocks.every((block) =>
    !!block && typeof block === "object" && !Array.isArray(block)
    && Object.keys(block).every((key) => ["label", "bbox", "layoutConfidence", "text"].includes(key))
    && ALL_LABELS.has(block.label) && typeof block.text === "string" && block.text.length <= 100_000
    && Number.isFinite(block.layoutConfidence) && block.layoutConfidence >= 0 && block.layoutConfidence <= 1
    && validBbox(block.bbox, identity.pageWidth, identity.pageHeight));
}

function normalizedBlocks(blocks: readonly PaddleOcrVlBlock[]) {
  return blocks.map((block) => ({
    label: block.label,
    bbox: [...block.bbox],
    layoutConfidence: block.layoutConfidence,
    text: normalizeText(block.text),
  }));
}

function validBbox(value: readonly number[], width: number, height: number): boolean {
  return Array.isArray(value) && value.length === 4 && value.every(Number.isFinite)
    && value[0]! >= 0 && value[1]! >= 0 && value[2]! > value[0]! && value[3]! > value[1]!
    && value[2]! <= width && value[3]! <= height;
}

function hasOverlap(blocks: readonly PaddleOcrVlBlock[]): boolean {
  const sorted = [...blocks].sort((a, b) => a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0]);
  for (let index = 0; index < sorted.length; index += 1) {
    const first = sorted[index]!;
    for (let otherIndex = index + 1; otherIndex < sorted.length; otherIndex += 1) {
      const second = sorted[otherIndex]!;
      if (second.bbox[1] >= first.bbox[3]) break;
      const overlapWidth = Math.max(0, Math.min(first.bbox[2], second.bbox[2]) - Math.max(first.bbox[0], second.bbox[0]));
      const overlapHeight = Math.max(0, Math.min(first.bbox[3], second.bbox[3]) - Math.max(first.bbox[1], second.bbox[1]));
      const firstArea = (first.bbox[2] - first.bbox[0]) * (first.bbox[3] - first.bbox[1]);
      const secondArea = (second.bbox[2] - second.bbox[0]) * (second.bbox[3] - second.bbox[1]);
      if (overlapWidth * overlapHeight / Math.min(firstArea, secondArea) > 0.5) return true;
    }
  }
  return false;
}

function sameBbox(first: readonly number[], second: readonly number[]): boolean {
  return first.length === 4 && second.length === 4 && first.every((value, index) => value === second[index]);
}

function uniquePhraseMatch(authority: string, phrase: string): boolean {
  if (!authority || !phrase) return false;
  const first = authority.indexOf(phrase);
  return first >= 0 && authority.indexOf(phrase, first + phrase.length) < 0;
}

function normalizeText(value: string): string {
  return typeof value === "string" ? value.normalize("NFKC").toLocaleLowerCase("vi")
    .replace(/\s+/gu, " ").trim() : "";
}

function numericTokens(value: string): string[] {
  return value.match(/\p{N}+(?:[.,]\p{N}+)*/gu) ?? [];
}

function isSha256(value: unknown): value is string {
  return typeof value === "string" && SHA256.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function safeHash(value: unknown): string | null {
  return isSha256(value) ? value : null;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
