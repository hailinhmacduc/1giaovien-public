import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  FORMULA_MODEL_SHA256,
  FORMULA_TOKENIZER_SHA256,
  LAYOUT_MODEL_SHA256,
  buildOpenSourceVisualValidationVersion,
  type OpenSourceVisualResult,
} from "../src/textbooks/open-source-visual-ocr.js";
import { buildSystemEvidence } from "../src/textbooks/system-evidence.js";
import {
  assertLocalRemediationDatabaseTarget,
  assertLocalRemediationSupabaseTarget,
  assertNoProtectedSgkPageState,
  buildRemediationCheckpointKey,
  loadRemediationCheckpoint,
  parseSystemRemediationArgs,
  writeRemediationCheckpoint,
  type RemediationQueryClient,
} from "../src/textbooks/system-remediation.js";

const pageHash = "a".repeat(64);
const renderHash = "b".repeat(64);
const chunkHash = createHash("sha256").update("Định nghĩa tích phân").digest("hex");
const preparationRunId = "00000000-0000-4000-8000-000000000003";
const sourceFingerprint = "c".repeat(64);
const expectedSource = { preparationRunId, sourceFingerprint };

const page = {
  id: "p1",
  pageNumber: 12,
  contentHash: pageHash,
  renderedImageSha256: renderHash,
};

const chunk = {
  id: "c1",
  preparationRunId,
  sourceFingerprint,
  sourcePageId: page.id,
  sourcePageContentHash: pageHash,
  contentHash: chunkHash,
  content: "Định nghĩa tích phân",
  qualityStatus: "needs_review" as const,
  qualityReasons: ["formula_source_unreviewed"],
  retrievalEligible: true,
  duplicateOfChunkIndex: null,
};

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => `${JSON.stringify(key)}:${stableJson(nested)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function persistedAssets(result: OpenSourceVisualResult): unknown[] {
  return result.assets.map((asset) => {
    const modelHashes = {
      layout: result.layoutModelSha256,
      ...(result.formulaModelSha256 === null ? {} : { formula: result.formulaModelSha256 }),
      ...(result.formulaTokenizerSha256 === null ? {} : { formulaTokenizer: result.formulaTokenizerSha256 }),
    };
    const provenance = {
      engine: result.engine,
      engineVersion: result.engineVersion,
      formulaCrop: result.formulaCrop,
      inferenceMode: result.inferenceMode,
      inputPngSha256: result.inputPngSha256,
      pipelineVariant: result.pipelineVariant,
      sourcePageContentHash: pageHash,
      version: result.version,
    };
    const identity = { ...asset, modelHashes, provenance };
    return { ...identity, contentHash: sha256(stableJson(identity)) };
  });
}

function resultWith(
  asset: OpenSourceVisualResult["assets"][number],
  options: { formula?: boolean } = {},
): OpenSourceVisualResult {
  const formula = options.formula === true;
  return {
    version: "sgk-open-source-visual-v1",
    engine: "oar-ocr",
    engineVersion: "0.9.0",
    layoutModelSha256: LAYOUT_MODEL_SHA256,
    formulaModelSha256: formula ? FORMULA_MODEL_SHA256 : null,
    formulaTokenizerSha256: formula ? FORMULA_TOKENIZER_SHA256 : null,
    inferenceMode: "page",
    pipelineVariant: "structure",
    inputPngSha256: renderHash,
    formulaCrop: null,
    status: "complete",
    assets: [asset],
  };
}

function validation(result: OpenSourceVisualResult, overrides: Record<string, unknown> = {}) {
  return {
    id: "v1",
    pageId: page.id,
    sourcePageContentHash: pageHash,
    sourceRenderedImageSha256: renderHash,
    status: "verified" as const,
    validationVersion: buildOpenSourceVisualValidationVersion(result),
    validationHash: "d".repeat(64),
    assets: persistedAssets(result),
    ...overrides,
  };
}

describe("system certification evidence", () => {
  it("keeps trusted text carrying only non-text review debt", () => {
    const result = buildSystemEvidence({ expected: expectedSource, pages: [page], chunks: [chunk], validations: [] });

    expect(result).toEqual({
      chunks: [{ preparedChunkId: chunk.id, sourcePageId: page.id,
        sourcePageContentHash: pageHash, evidenceKind: "text", contentHash: chunkHash }],
      assets: [],
      capabilities: ["text"],
      blockedReasons: {},
    });
  });

  it.each([
    ["low OCR", { qualityReasons: ["low_ocr_confidence"], retrievalEligible: true, duplicateOfChunkIndex: null }],
    ["duplicate", { qualityReasons: ["duplicate_text"], retrievalEligible: true, duplicateOfChunkIndex: 0 }],
  ])("excludes %s prepared text", (_label, overrides) => {
    const result = buildSystemEvidence({ expected: expectedSource, pages: [page], chunks: [{ ...chunk, ...overrides }], validations: [] });

    expect(result.chunks).toEqual([]);
    expect(result.capabilities).toEqual([]);
    expect(Object.values(result.blockedReasons)).toEqual([1]);
  });

  it("accepts a page-bound duplicate only through an exact trusted canonical alias", () => {
    const local = {
      ...chunk,
      id: "00000000-0000-4000-8000-000000000011",
      qualityStatus: "needs_review" as const,
      qualityReasons: ["duplicate_text"],
      retrievalEligible: false,
      duplicateOfChunkIndex: 4,
      canonicalAlias: {
        preparedChunkId: "00000000-0000-4000-8000-000000000012",
        preparationRunId,
        sourceFingerprint,
        sourcePageId: "00000000-0000-4000-8000-000000000013",
        sourcePageContentHash: "d".repeat(64),
        currentPageContentHash: "d".repeat(64),
        chunkIndex: 4,
        contentHash: chunkHash,
        content: chunk.content,
        qualityStatus: "clean" as const,
        qualityReasons: [],
        retrievalEligible: true,
        duplicateOfChunkIndex: null,
      },
    };
    const result = buildSystemEvidence({ expected: expectedSource, pages: [page], chunks: [local], validations: [] });

    expect(result.chunks).toEqual([{
      preparedChunkId: local.id,
      sourcePageId: page.id,
      sourcePageContentHash: page.contentHash,
      evidenceKind: "text",
      contentHash: chunkHash,
      canonicalPreparedChunkId: local.canonicalAlias.preparedChunkId,
      canonicalSourcePageId: local.canonicalAlias.sourcePageId,
      canonicalSourcePageContentHash: local.canonicalAlias.sourcePageContentHash,
      canonicalContentHash: chunkHash,
    }]);
    expect(result).toMatchObject({ capabilities: ["text"], blockedReasons: {} });
  });

  it.each([
    ["canonical content", { contentHash: "e".repeat(64) }],
    ["canonical bytes", { content: "different canonical bytes" }],
    ["canonical current page", { currentPageContentHash: "e".repeat(64) }],
    ["canonical trust", { retrievalEligible: false }],
    ["canonical chain", { duplicateOfChunkIndex: 1 }],
    ["canonical index", { chunkIndex: 5 }],
  ])("rejects a duplicate alias with mismatched %s", (_label, canonicalOverrides) => {
    const local = {
      ...chunk,
      id: "00000000-0000-4000-8000-000000000011",
      qualityStatus: "needs_review" as const,
      qualityReasons: ["duplicate_text"],
      retrievalEligible: false,
      duplicateOfChunkIndex: 4,
      canonicalAlias: {
        preparedChunkId: "00000000-0000-4000-8000-000000000012",
        preparationRunId,
        sourceFingerprint,
        sourcePageId: "00000000-0000-4000-8000-000000000013",
        sourcePageContentHash: "d".repeat(64),
        currentPageContentHash: "d".repeat(64),
        chunkIndex: 4,
        contentHash: chunkHash,
        content: chunk.content,
        qualityStatus: "clean" as const,
        qualityReasons: [],
        retrievalEligible: true,
        duplicateOfChunkIndex: null,
        ...canonicalOverrides,
      },
    };
    const result = buildSystemEvidence({ expected: expectedSource, pages: [page], chunks: [local], validations: [] });

    expect(result.chunks).toEqual([]);
    expect(result.capabilities).toEqual([]);
    expect(result.blockedReasons).toEqual({ duplicate_alias_invalid: 1 });
  });

  it("adds formula capability only from a current source-bound pinned validation", () => {
    const formula = resultWith({
      assetType: "formula",
      text: "x^2 + y^2 = 1",
      confidence: 0,
      bbox: { x: 10, y: 12, width: 60, height: 15 },
    }, { formula: true });
    const expectedAsset = persistedAssets(formula)[0] as { contentHash: string };

    const result = buildSystemEvidence({ expected: expectedSource, pages: [page], chunks: [chunk], validations: [validation(formula)] });

    expect(result.capabilities).toEqual(["text", "formula"]);
    expect(result.assets).toEqual([{
      validationId: "v1",
      sourcePageId: page.id,
      evidenceKind: "formula",
      contentHash: expectedAsset.contentHash,
      validationVersion: buildOpenSourceVisualValidationVersion(formula),
    }]);
  });

  it.each([
    ["page hash", { sourcePageContentHash: "e".repeat(64) }],
    ["render hash", { sourceRenderedImageSha256: "e".repeat(64) }],
    ["validation version", { validationVersion: "stale-model-version" }],
  ])("excludes a validation with a mismatched %s", (_label, overrides) => {
    const formula = resultWith({
      assetType: "formula",
      text: "x = 1",
      confidence: 0.8,
      bbox: { x: 1, y: 2, width: 3, height: 4 },
    }, { formula: true });

    const result = buildSystemEvidence({ expected: expectedSource, pages: [page], chunks: [chunk], validations: [validation(formula, overrides)] });

    expect(result.assets).toEqual([]);
    expect(result.capabilities).toEqual(["text"]);
  });

  it("rejects stale model hashes even when the asset content hash is internally consistent", () => {
    const diagram = resultWith({
      assetType: "diagram",
      text: "diagram",
      confidence: 0.91,
      bbox: { x: 2, y: 3, width: 20, height: 30 },
    });
    const assets = persistedAssets(diagram) as Array<Record<string, unknown>>;
    const staleIdentity: Record<string, unknown> = {
      ...assets[0],
      modelHashes: { layout: "e".repeat(64) },
    };
    const { contentHash: _oldHash, ...identity } = staleIdentity;

    const result = buildSystemEvidence({
      expected: expectedSource, pages: [page],
      chunks: [chunk],
      validations: [validation(diagram, { assets: [{ ...identity, contentHash: sha256(stableJson(identity)) }] })],
    });

    expect(result.assets).toEqual([]);
    expect(result.capabilities).toEqual(["text"]);
  });

  it.each([
    ["unresolved result", { status: "unresolved", assets: [] }],
    ["empty formula transcript", {
      status: "verified",
      assets: [{
        ...(persistedAssets(resultWith({
          assetType: "formula", text: "x", confidence: 0.5, bbox: { x: 1, y: 1, width: 2, height: 2 },
        }, { formula: true }))[0] as Record<string, unknown>),
        text: " ",
      }],
    }],
  ])("does not promote %s to formula evidence", (_label, overrides) => {
    const formula = resultWith({
      assetType: "formula",
      text: "x",
      confidence: 0.5,
      bbox: { x: 1, y: 1, width: 2, height: 2 },
    }, { formula: true });
    const result = buildSystemEvidence({ expected: expectedSource, pages: [page], chunks: [chunk], validations: [validation(formula, overrides)] });

    expect(result.assets).toEqual([]);
    expect(result.capabilities).toEqual(["text"]);
  });

  it("keeps a visual locator but rejects any invented image caption", () => {
    const image = resultWith({
      assetType: "image",
      text: "image",
      confidence: 0.9,
      bbox: { x: 4, y: 5, width: 20, height: 25 },
    });
    const captioned = {
      ...(persistedAssets(image)[0] as Record<string, unknown>),
      text: "Hình minh họa tích phân",
    };

    const accepted = buildSystemEvidence({ expected: expectedSource, pages: [page], chunks: [chunk], validations: [validation(image)] });
    const rejected = buildSystemEvidence({
      expected: expectedSource, pages: [page], chunks: [chunk], validations: [validation(image, { id: "v2", assets: [captioned] })],
    });

    expect(accepted.capabilities).toEqual(["text", "visual"]);
    expect(JSON.stringify(accepted.assets)).not.toContain("Hình minh họa");
    expect(rejected.assets).toEqual([]);
    expect(rejected.capabilities).toEqual(["text"]);
  });

  it("maps a verified deterministic table locator to table capability", () => {
    const table = resultWith({
      assetType: "table",
      text: "table",
      confidence: 0.88,
      bbox: { x: 7, y: 8, width: 50, height: 40 },
    });

    const result = buildSystemEvidence({ expected: expectedSource, pages: [page], chunks: [chunk], validations: [validation(table)] });

    expect(result.capabilities).toEqual(["text", "table"]);
    expect(result.assets).toHaveLength(1);
    expect(result.assets[0]?.evidenceKind).toBe("table");
  });

  it.each([
    ["preparation run", { preparationRunId: "00000000-0000-4000-8000-000000000004" }],
    ["source fingerprint", { sourceFingerprint: "e".repeat(64) }],
  ])("rejects a chunk with a stale %s even when page and text hashes are identical", (_label, overrides) => {
    const result = buildSystemEvidence({
      expected: expectedSource,
      pages: [page],
      chunks: [{ ...chunk, ...overrides }],
      validations: [],
    });

    expect(result.chunks).toEqual([]);
    expect(result.capabilities).toEqual([]);
    expect(result.blockedReasons).toEqual({ chunk_source_identity_mismatch: 1 });
  });

  it("rejects absent chunk identity and never synthesizes a missing source page content hash", () => {
    const { preparationRunId: _preparationRunId, sourceFingerprint: _fingerprint,
      sourcePageContentHash: _pageContentHash, ...identityMissing } = chunk;
    const result = buildSystemEvidence({
      expected: expectedSource,
      pages: [page],
      chunks: [identityMissing as unknown as typeof chunk],
      validations: [],
    });

    expect(result.chunks).toEqual([]);
    expect(result.capabilities).toEqual([]);
    expect(result.blockedReasons).toEqual({ chunk_source_identity_mismatch: 1 });
  });

  it("rejects a missing source page content hash instead of filling it from the page", () => {
    const { sourcePageContentHash: _pageContentHash, ...pageHashMissing } = chunk;
    const result = buildSystemEvidence({
      expected: expectedSource,
      pages: [page],
      chunks: [pageHashMissing as unknown as typeof chunk],
      validations: [],
    });

    expect(result.chunks).toEqual([]);
    expect(result.capabilities).toEqual([]);
    expect(result.blockedReasons).toEqual({ chunk_source_hash_mismatch: 1 });
  });
});

describe("system remediation operator safety", () => {
  const editionId = "00000000-0000-4000-8000-000000000001";
  const ingestionRunId = "00000000-0000-4000-8000-000000000002";
  const fingerprint = "f".repeat(64);

  it("defaults both remediation operators to bounded dry-run batches", () => {
    expect(parseSystemRemediationArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`, "--pages=4,2,4",
    ], "native-ocr")).toMatchObject({ mode: "dry-run", limit: 25, pageNumbers: [2, 4] });
    expect(parseSystemRemediationArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`, "--from-page=3", "--to-page=30",
    ], "visual-validation")).toMatchObject({ mode: "dry-run", limit: 25, fromPage: 3, toPage: 30 });
  });

  it("requires exact fingerprint and checkpoint for apply and enforces the hard batch ceiling", () => {
    expect(() => parseSystemRemediationArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`, "--pages=2", "--mode=apply",
    ], "native-ocr")).toThrow("remediation_apply_requires_fingerprint_and_checkpoint");
    expect(() => parseSystemRemediationArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`, "--pages=2", "--limit=101",
    ], "native-ocr")).toThrow("remediation_limit_invalid");
  });

  it("keys and persists checkpoints by operation, edition, run and source fingerprint", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-remediation-checkpoint-")));
    const path = join(root, "checkpoint.json");
    const key = buildRemediationCheckpointKey("native-ocr", editionId, ingestionRunId, fingerprint);
    try {
      expect(key).not.toBe(buildRemediationCheckpointKey("visual-validation", editionId, ingestionRunId, fingerprint));
      await writeRemediationCheckpoint(path, {
        key,
        operation: "native-ocr",
        editionId,
        ingestionRunId,
        sourceFingerprint: fingerprint,
        completedPageNumbers: [7, 2, 7],
      });
      await expect(loadRemediationCheckpoint(path, {
        operation: "native-ocr", editionId, ingestionRunId, sourceFingerprint: fingerprint,
      })).resolves.toMatchObject({ key, completedPageNumbers: [2, 7] });
      expect(JSON.parse(await readFile(path, "utf8"))).not.toHaveProperty("sourceText");
      await expect(loadRemediationCheckpoint(path, {
        operation: "native-ocr", editionId, ingestionRunId, sourceFingerprint: "e".repeat(64),
      })).rejects.toThrow("remediation_checkpoint_scope_mismatch");
      expect((await stat(root)).mode & 0o777).toBe(0o700);
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("binds catalog checkpoints to source, extractor, OCR model and deterministic result hashes", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-catalog-checkpoint-")));
    const path = join(root, "checkpoint.json");
    const evidence = {
      sourceFileSha256: "1".repeat(64),
      extractorVersionHash: "2".repeat(64),
      modelSha256: "3".repeat(64),
      rendererVersionHash: "5".repeat(64),
      matcherVersionHash: "7".repeat(64),
      renderedPageEvidenceHash: "6".repeat(64),
      resultHash: "4".repeat(64),
      reasonCode: null,
      acceptedRangeCount: 2,
    };
    const key = buildRemediationCheckpointKey("catalog-remediate", editionId, ingestionRunId, fingerprint);
    try {
      await writeRemediationCheckpoint(path, {
        key, operation: "catalog-remediate", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        completedPageNumbers: [], evidence,
      });
      await expect(loadRemediationCheckpoint(path, {
        operation: "catalog-remediate", editionId, ingestionRunId, sourceFingerprint: fingerprint, evidence,
      })).resolves.toMatchObject({ evidence });
      await expect(loadRemediationCheckpoint(path, {
        operation: "catalog-remediate", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        evidence: { ...evidence, resultHash: "5".repeat(64) },
      })).rejects.toThrow("remediation_checkpoint_scope_mismatch");
      await expect(loadRemediationCheckpoint(path, {
        operation: "catalog-remediate", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        evidence: { ...evidence, rendererVersionHash: "7".repeat(64) },
      })).rejects.toThrow("remediation_checkpoint_scope_mismatch");
      await expect(loadRemediationCheckpoint(path, {
        operation: "catalog-remediate", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        evidence: { ...evidence, matcherVersionHash: "8".repeat(64) },
      })).rejects.toThrow("remediation_checkpoint_scope_mismatch");
      const persisted = JSON.parse(await readFile(path, "utf8"));
      expect(persisted).not.toHaveProperty("sourceText");
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("resumes only content-free sequential catalog scan evidence under unchanged tool identity", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-catalog-resume-checkpoint-")));
    const path = join(root, "checkpoint.json");
    const evidence = {
      sourceFileSha256: "1".repeat(64), extractorVersionHash: "2".repeat(64),
      modelSha256: "3".repeat(64), rendererVersionHash: "4".repeat(64),
      matcherVersionHash: "e".repeat(64),
      renderedPageEvidenceHash: "5".repeat(64), resultHash: "6".repeat(64),
      reasonCode: "lesson_locator_missing", acceptedRangeCount: 0,
    };
    const catalogScanEvidence = {
      version: 1 as const,
      pages: [{ pageNumber: 1, pageId: "00000000-0000-4000-8000-000000000010",
        pageContentHash: "7".repeat(64), imageSha256: "8".repeat(64) }],
      locatorEvidence: {
        version: 1 as const,
        lessons: [{ lessonId: "00000000-0000-4000-8000-000000000011", titleHash: "9".repeat(64),
          matches: [{ page: 1, kind: "native_ocr_heading" as const, scoreBucket: "exact" as const }] }],
        terminalMarkers: [{ page: 2, markerHash: "a".repeat(64), source: "native_ocr" as const }],
        tocCandidates: [{
          lessonId: "00000000-0000-4000-8000-000000000011", tocPage: 1, printedPage: 2,
          kind: "native_ocr_toc" as const, scoreBucket: "exact" as const,
          rowHash: createHash("sha256").update(
            "00000000-0000-4000-8000-000000000011|1|2|native_ocr_toc|exact",
          ).digest("hex"),
        }],
        printedPageAnchors: [{
          physicalPageNumber: 1, pageId: "00000000-0000-4000-8000-000000000010",
          pageContentHash: "7".repeat(64), renderImageSha256: "8".repeat(64), printedPage: 1,
          confidenceBucket: "high" as const, cropBand: "footer_right" as const,
          cropSha256: "b".repeat(64), cropperVersionHash: "c".repeat(64), ocrModelSha256: "3".repeat(64),
        }],
        printedPageAnchorDiagnostics: [{
          physicalPageNumber: 1, pageId: "00000000-0000-4000-8000-000000000010",
          pageContentHash: "7".repeat(64), renderImageSha256: "8".repeat(64),
          candidates: [{ printedPage: 1, confidenceBucket: "very_high" as const,
            band: "footer_right" as const, cropSha256: "b".repeat(64), profileHash: "d".repeat(64) }],
          rejectReasonCounts: { no_token: 29, low_conf: 0, ambiguous: 0, out_of_range: 0, profile_conflict: 0 },
          acceptedAnchor: {
            physicalPageNumber: 1, pageId: "00000000-0000-4000-8000-000000000010",
            pageContentHash: "7".repeat(64), renderImageSha256: "8".repeat(64), printedPage: 1,
            confidenceBucket: "high" as const, cropBand: "footer_right" as const,
            cropSha256: "b".repeat(64), cropperVersionHash: "c".repeat(64), ocrModelSha256: "3".repeat(64),
          },
        }],
        matcherDiagnostics: {
          version: 1 as const,
          lessons: [{
            lessonId: "00000000-0000-4000-8000-000000000011",
            titleHash: "9".repeat(64),
            bestCandidate: {
              page: 1, reasonCode: "toc_or_multi_title_page" as const,
              editCountBucket: "0" as const, editRatioBucket: "0" as const,
              tokenCoverageBucket: "complete" as const, numericTokenMatch: true,
              yBucket: "top" as const, confidenceBucket: "high" as const,
              lineHeightBucket: "prominent" as const, lineCount: 1 as const,
              structuralPrefixKind: "lesson_code" as const,
            },
          }],
        },
      },
    };
    const key = buildRemediationCheckpointKey("catalog-remediate", editionId, ingestionRunId, fingerprint);
    try {
      await writeRemediationCheckpoint(path, {
        key, operation: "catalog-remediate", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        completedPageNumbers: [1], evidence, catalogScanEvidence,
      });
      await expect(loadRemediationCheckpoint(path, {
        operation: "catalog-remediate", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        evidence: { ...evidence, renderedPageEvidenceHash: "b".repeat(64), resultHash: "c".repeat(64) },
      }, { resumeCatalogScan: true })).resolves.toMatchObject({ completedPageNumbers: [1], catalogScanEvidence });
      await expect(loadRemediationCheckpoint(path, {
        operation: "catalog-remediate", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        evidence: { ...evidence, rendererVersionHash: "d".repeat(64) },
      }, { resumeCatalogScan: true })).rejects.toThrow("remediation_checkpoint_scope_mismatch");
      await expect(writeRemediationCheckpoint(path, {
        key, operation: "catalog-remediate", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        completedPageNumbers: [1], evidence,
        catalogScanEvidence: {
          ...catalogScanEvidence,
          locatorEvidence: {
            ...catalogScanEvidence.locatorEvidence,
            matcherDiagnostics: {
              ...catalogScanEvidence.locatorEvidence.matcherDiagnostics,
              lessons: catalogScanEvidence.locatorEvidence.matcherDiagnostics.lessons.map((lesson) => ({
                ...lesson,
                bestCandidate: lesson.bestCandidate ? { ...lesson.bestCandidate, page: 2 } : null,
              })),
            },
          },
        },
      })).rejects.toThrow("remediation_checkpoint_invalid");
      await expect(writeRemediationCheckpoint(path, {
        key, operation: "catalog-remediate", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        completedPageNumbers: [1], evidence,
        catalogScanEvidence: {
          ...catalogScanEvidence,
          locatorEvidence: {
            ...catalogScanEvidence.locatorEvidence,
            printedPageAnchors: catalogScanEvidence.locatorEvidence.printedPageAnchors.map((anchor) => ({
              ...anchor, pageId: "00000000-0000-4000-8000-000000000099",
            })),
          },
        },
      })).rejects.toThrow("remediation_checkpoint_invalid");
      const raw = JSON.parse(await readFile(path, "utf8"));
      expect(JSON.stringify(raw)).not.toMatch(/sourceText|ocrText|imageBytes|candidateText|rawText/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses a relative checkpoint path and an existing public checkpoint directory", async () => {
    expect(() => parseSystemRemediationArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`, "--pages=2", "--mode=apply",
      `--expected-source-fingerprint=${fingerprint}`, "--checkpoint-file=relative.json",
    ], "native-ocr")).toThrow("remediation_checkpoint_path_unsafe");

    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-remediation-public-checkpoint-")));
    const path = join(root, "checkpoint.json");
    try {
      await chmod(root, 0o755);
      await expect(writeRemediationCheckpoint(path, {
        key: buildRemediationCheckpointKey("native-ocr", editionId, ingestionRunId, fingerprint),
        operation: "native-ocr", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        completedPageNumbers: [2],
      })).rejects.toThrow("remediation_checkpoint_directory_unsafe");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses checkpoint symlinks without changing their target", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-remediation-symlink-checkpoint-")));
    const path = join(root, "checkpoint.json");
    const victim = join(root, "victim.json");
    try {
      await writeFile(victim, "unchanged\n", { mode: 0o600 });
      await symlink(victim, path);
      await expect(loadRemediationCheckpoint(path, {
        operation: "native-ocr", editionId, ingestionRunId, sourceFingerprint: fingerprint,
      })).rejects.toThrow("remediation_checkpoint_path_unsafe");
      await expect(writeRemediationCheckpoint(path, {
        key: buildRemediationCheckpointKey("native-ocr", editionId, ingestionRunId, fingerprint),
        operation: "native-ocr", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        completedPageNumbers: [2],
      })).rejects.toThrow("remediation_checkpoint_path_unsafe");
      expect(await readFile(victim, "utf8")).toBe("unchanged\n");
      expect((await lstat(path)).isSymbolicLink()).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses a checkpoint directory reached through a symlink", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-remediation-parent-symlink-")));
    const privateDirectory = join(root, "private");
    const linkedDirectory = join(root, "linked");
    try {
      await mkdir(privateDirectory, { mode: 0o700 });
      await symlink(privateDirectory, linkedDirectory);
      await expect(writeRemediationCheckpoint(join(linkedDirectory, "checkpoint.json"), {
        key: buildRemediationCheckpointKey("native-ocr", editionId, ingestionRunId, fingerprint),
        operation: "native-ocr", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        completedPageNumbers: [2],
      })).rejects.toThrow("remediation_checkpoint_path_unsafe");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not follow the old predictable PID temp symlink", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-remediation-temp-checkpoint-")));
    const path = join(root, "checkpoint.json");
    const victim = join(root, "victim.json");
    const predictableTemporary = `${path}.tmp-${process.pid}`;
    try {
      await writeFile(victim, "unchanged\n", { mode: 0o600 });
      await symlink(victim, predictableTemporary);
      await writeRemediationCheckpoint(path, {
        key: buildRemediationCheckpointKey("native-ocr", editionId, ingestionRunId, fingerprint),
        operation: "native-ocr", editionId, ingestionRunId, sourceFingerprint: fingerprint,
        completedPageNumbers: [2],
      });
      expect(await readFile(victim, "utf8")).toBe("unchanged\n");
      expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({ completedPageNumbers: [2] });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses human review, publication and certified-package page state", async () => {
    const statements: string[] = [];
    const client = {
      async query(statement: string) {
        statements.push(statement);
        return { rows: [{ blocked: "1" }], rowCount: 1 };
      },
    } as unknown as RemediationQueryClient;
    await expect(assertNoProtectedSgkPageState(client, editionId, ingestionRunId, [page.id]))
      .rejects.toThrow("remediation_protected_state_exists");
    expect(statements.join("\n")).toMatch(/textbook_lesson_scope_reviews/u);
    expect(statements.join("\n")).toMatch(/textbook_page_asset_reviews/u);
    expect(statements.join("\n")).toMatch(/textbook_lesson_publications/u);
    expect(statements.join("\n")).toMatch(/textbook_system_certification_pages/u);
  });

  it("allows only loopback PostgreSQL targets", () => {
    expect(() => assertLocalRemediationDatabaseTarget("postgresql://postgres:postgres@127.0.0.1:54322/postgres"))
      .not.toThrow();
    expect(() => assertLocalRemediationDatabaseTarget("postgresql://postgres:postgres@db.example.com:5432/postgres"))
      .toThrow();
  });

  it("allows only the loopback Supabase storage API", () => {
    expect(() => assertLocalRemediationSupabaseTarget("http://127.0.0.1:54321"))
      .not.toThrow();
    expect(() => assertLocalRemediationSupabaseTarget("https://project.supabase.co"))
      .toThrow();
  });
});
