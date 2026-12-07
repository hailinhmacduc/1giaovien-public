import {
  SYSTEM_EVIDENCE_CAPABILITIES,
  isTrustedSystemTextChunk,
  type SystemEvidenceCapability,
} from "@soanday/domain";

import { isCurrentSgkAiPreparedChunk } from "./ai-preparation.js";
import {
  buildOpenSourceVisualValidationVersion,
  parsePersistedOpenSourceVisualAsset,
  type OpenSourceVisualAssetType,
} from "./open-source-visual-ocr.js";

export type SystemEvidencePage = {
  id: string;
  pageNumber: number;
  contentHash: string;
  renderedImageSha256: string | null;
};

export type SystemEvidenceChunkInput = {
  id: string;
  preparationRunId: string;
  sourceFingerprint: string;
  sourcePageId: string;
  sourcePageContentHash: string;
  contentHash: string;
  content: string;
  qualityStatus: "clean" | "needs_review";
  qualityReasons: string[];
  retrievalEligible: boolean;
  duplicateOfChunkIndex?: number | null;
  canonicalAlias?: {
    preparedChunkId: string;
    preparationRunId: string;
    sourceFingerprint: string;
    sourcePageId: string;
    sourcePageContentHash: string;
    currentPageContentHash: string;
    chunkIndex: number;
    contentHash: string;
    content: string;
    qualityStatus: "clean" | "needs_review";
    qualityReasons: string[];
    retrievalEligible: boolean;
    duplicateOfChunkIndex: number | null;
  };
};

export type SystemEvidenceValidationInput = {
  id: string;
  pageId: string;
  validationVersion: string;
  sourcePageContentHash: string;
  sourceRenderedImageSha256: string;
  status: "verified" | "unresolved";
  validationHash: string;
  assets: unknown;
};

export type SystemEvidenceResult = {
  chunks: Array<{
    preparedChunkId: string;
    sourcePageId: string;
    sourcePageContentHash: string;
    evidenceKind: "text" | "formula";
    contentHash: string;
    canonicalPreparedChunkId?: string;
    canonicalSourcePageId?: string;
    canonicalSourcePageContentHash?: string;
    canonicalContentHash?: string;
  }>;
  assets: Array<{
    validationId: string;
    sourcePageId: string;
    evidenceKind: "formula" | "image" | "table" | "diagram";
    contentHash: string;
    validationVersion: string;
  }>;
  capabilities: SystemEvidenceCapability[];
  blockedReasons: Record<string, number>;
};

export function buildSystemEvidence(input: {
  expected: {
    preparationRunId: string;
    sourceFingerprint: string;
  };
  pages: SystemEvidencePage[];
  chunks: SystemEvidenceChunkInput[];
  validations: SystemEvidenceValidationInput[];
}): SystemEvidenceResult {
  const blockedReasons: Record<string, number> = {};
  const pageCounts = new Map<string, number>();
  for (const page of input.pages) pageCounts.set(page.id, (pageCounts.get(page.id) ?? 0) + 1);
  const pages = new Map(input.pages
    .filter((page) => pageCounts.get(page.id) === 1 && isSha256(page.contentHash)
      && (page.renderedImageSha256 === null || isSha256(page.renderedImageSha256)))
    .map((page) => [page.id, page]));

  const chunks: SystemEvidenceResult["chunks"] = [];
  for (const chunk of input.chunks) {
    if (!isUuid(input.expected.preparationRunId) || !isSha256(input.expected.sourceFingerprint)
      || chunk.preparationRunId !== input.expected.preparationRunId
      || chunk.sourceFingerprint !== input.expected.sourceFingerprint) {
      increment(blockedReasons, "chunk_source_identity_mismatch");
      continue;
    }
    const page = pages.get(chunk.sourcePageId);
    if (!page) {
      increment(blockedReasons, "chunk_source_page_invalid");
      continue;
    }
    if (!isSha256(chunk.contentHash) || !isCurrentSgkAiPreparedChunk(chunk, {
      id: page.id,
      contentHash: page.contentHash,
    })) {
      increment(blockedReasons, "chunk_source_hash_mismatch");
      continue;
    }
    if (chunk.duplicateOfChunkIndex !== undefined && chunk.duplicateOfChunkIndex !== null) {
      if (!validDuplicateAlias(chunk, input.expected)) {
        increment(blockedReasons, chunk.canonicalAlias ? "duplicate_alias_invalid" : "duplicate_chunk");
        continue;
      }
      chunks.push({
        preparedChunkId: chunk.id,
        sourcePageId: chunk.sourcePageId,
        sourcePageContentHash: chunk.sourcePageContentHash,
        evidenceKind: "text",
        contentHash: chunk.contentHash,
        canonicalPreparedChunkId: chunk.canonicalAlias!.preparedChunkId,
        canonicalSourcePageId: chunk.canonicalAlias!.sourcePageId,
        canonicalSourcePageContentHash: chunk.canonicalAlias!.sourcePageContentHash,
        canonicalContentHash: chunk.canonicalAlias!.contentHash,
      });
      continue;
    }
    if (!isTrustedSystemTextChunk(chunk)) {
      increment(blockedReasons, "untrusted_text_chunk");
      continue;
    }
    chunks.push({
      preparedChunkId: chunk.id,
      sourcePageId: chunk.sourcePageId,
      sourcePageContentHash: chunk.sourcePageContentHash,
      evidenceKind: "text",
      contentHash: chunk.contentHash,
    });
  }

  const assets: SystemEvidenceResult["assets"] = [];
  for (const validation of input.validations) {
    const page = pages.get(validation.pageId);
    if (validation.status !== "verified") {
      increment(blockedReasons, "machine_validation_unverified");
      continue;
    }
    if (!page || page.contentHash !== validation.sourcePageContentHash) {
      increment(blockedReasons, "machine_validation_page_stale");
      continue;
    }
    if (page.renderedImageSha256 === null
      || page.renderedImageSha256 !== validation.sourceRenderedImageSha256) {
      increment(blockedReasons, "machine_validation_render_stale");
      continue;
    }
    if (!isSha256(validation.validationHash) || !Array.isArray(validation.assets)) {
      increment(blockedReasons, "machine_validation_invalid");
      continue;
    }
    try {
      const accepted = validation.assets.map((candidate) => parsePersistedOpenSourceVisualAsset(candidate, {
        sourcePageContentHash: page.contentHash,
        sourceRenderedImageSha256: page.renderedImageSha256!,
      }));
      if (accepted.some(({ result }) => buildOpenSourceVisualValidationVersion(result) !== validation.validationVersion)) {
        throw new Error("machine_validation_version_mismatch");
      }
      for (const { asset } of accepted) {
        assets.push({
          validationId: validation.id,
          sourcePageId: validation.pageId,
          evidenceKind: asset.assetType,
          contentHash: asset.contentHash,
          validationVersion: validation.validationVersion,
        });
      }
    } catch {
      increment(blockedReasons, "machine_validation_invalid");
    }
  }

  const present = new Set<SystemEvidenceCapability>();
  if (chunks.length > 0) present.add("text");
  for (const asset of assets) present.add(capabilityForAsset(asset.evidenceKind));
  const capabilities = SYSTEM_EVIDENCE_CAPABILITIES.filter((capability) => present.has(capability));
  return { chunks, assets, capabilities, blockedReasons };
}

function validDuplicateAlias(
  chunk: SystemEvidenceChunkInput,
  expected: { preparationRunId: string; sourceFingerprint: string },
): boolean {
  const alias = chunk.canonicalAlias;
  if (!alias || chunk.retrievalEligible || !Number.isSafeInteger(chunk.duplicateOfChunkIndex)
    || chunk.duplicateOfChunkIndex! < 0 || alias.chunkIndex !== chunk.duplicateOfChunkIndex
    || !isUuid(chunk.id) || !isUuid(alias.preparedChunkId) || !isUuid(alias.sourcePageId)
    || alias.preparedChunkId === chunk.id || alias.preparationRunId !== expected.preparationRunId
    || alias.sourceFingerprint !== expected.sourceFingerprint
    || alias.sourcePageContentHash !== alias.currentPageContentHash
    || !isSha256(alias.sourcePageContentHash) || alias.contentHash !== chunk.contentHash
    || alias.content !== chunk.content || alias.duplicateOfChunkIndex !== null
    || !isCurrentSgkAiPreparedChunk({ sourcePageId: alias.sourcePageId,
      sourcePageContentHash: alias.sourcePageContentHash, content: alias.content,
      contentHash: alias.contentHash }, { id: alias.sourcePageId, contentHash: alias.currentPageContentHash })
    || !isTrustedSystemTextChunk(alias)) return false;
  const localReasons = chunk.qualityReasons.filter((reason) => reason !== "duplicate_text");
  return chunk.qualityReasons.filter((reason) => reason === "duplicate_text").length === 1
    && isTrustedSystemTextChunk({ qualityStatus: chunk.qualityStatus,
      qualityReasons: localReasons, retrievalEligible: true });
}

function capabilityForAsset(assetType: OpenSourceVisualAssetType): SystemEvidenceCapability {
  if (assetType === "formula") return "formula";
  if (assetType === "table") return "table";
  return "visual";
}

function increment(reasons: Record<string, number>, reason: string): void {
  reasons[reason] = (reasons[reason] ?? 0) + 1;
}

function isSha256(value: string): boolean {
  return /^[a-f0-9]{64}$/u.test(value);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}
