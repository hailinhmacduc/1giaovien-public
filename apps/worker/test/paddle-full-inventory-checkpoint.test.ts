import { chmod, mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  appendPaddleFullInventoryBatch,
  buildPaddleFullInventoryOperatorVersionHash,
  buildPaddleFullInventoryManifest,
  createPaddleFullInventoryCheckpoint,
  finalizePaddleFullInventoryCheckpoint,
  finalizePaddleFullInventoryCheckpointAfterRevalidation,
  listPaddleFullInventoryScopes,
  loadPaddleFullInventoryCheckpoint,
  PADDLE_FULL_INVENTORY_LOGIC_VERSION,
  persistPaddleFullInventoryCheckpointAfterRevalidation,
  recordPaddleFullInventoryFailure,
  selectPaddleFullInventoryBatch,
  summarizePaddleFullInventoryDiagnostic,
  withPaddleFullInventoryCheckpointLock,
  writePaddleFullInventoryCheckpoint,
  type PaddleFullInventorySourceInput,
} from "../src/textbooks/paddle-full-inventory-checkpoint.js";
import { PADDLE_PRINTED_PAGE_LINE_ANCHOR_VERSION_HASH } from "../src/textbooks/paddle-layout-ocr-adapter.js";

const hash = (digit: string) => digit.repeat(64);
const uuid = (digit: string) => `00000000-0000-4000-8000-00000000000${digit}`;
const roots: string[] = [];

function source(index: 1 | 2, pageCount = index === 1 ? 3 : 2): PaddleFullInventorySourceInput {
  return {
    editionId: uuid(String(index)),
    fileId: uuid(String(index + 2)),
    ingestionRunId: uuid(String(index + 4)),
    preparationRunId: uuid(String(index + 6)),
    sourceFingerprint: hash(String(index)),
    sourceFileSha256: hash(String(index + 2)),
    sourceFileSizeBytes: String(1000 + index),
    pageCount,
    pages: Array.from({ length: pageCount }, (_, offset) => ({
      pageNumber: offset + 1,
      pageId: `10000000-0000-4000-8000-0900000000${index}${offset + 1}`,
      pageContentHash: hash(String(index + offset + 4)),
    })),
  };
}

function locator(sourceIndex: 0 | 1, pages: number[]) {
  return {
    version: 1 as const,
    lessons: [{
      lessonId: `20000000-0000-4000-8000-00000000000${sourceIndex + 1}`,
      titleHash: hash(String(sourceIndex + 7)),
      matches: pages.map((page) => ({ page, kind: "native_ocr_heading" as const, scoreBucket: "exact" as const })),
    }],
    terminalMarkers: [],
  };
}

function scope() {
  const manifest = buildPaddleFullInventoryManifest([source(2), source(1)]);
  return {
    expectedAuditFingerprint: hash("a"),
    expectedSourceCount: 2,
    expectedSourceManifestHash: manifest.sourceManifestHash,
    manifest,
    engineHash: hash("b"),
    modelManifestHash: hash("c"),
    configHash: hash("d"),
    rendererVersionHash: hash("e"),
    operatorVersionHash: buildPaddleFullInventoryOperatorVersionHash({
      headingMatcherVersionHash: hash("8"), printedPageLineAnchorVersionHash: hash("9"),
    }),
  };
}

function pages(sourceIndex: 0 | 1, pageNumbers: number[]) {
  const manifestSource = scope().manifest.sources[sourceIndex]!;
  return pageNumbers.map((pageNumber) => {
    const page = manifestSource.pages[pageNumber - 1]!;
    return { ...page, imageSha256: hash(String(sourceIndex + pageNumber + 1)) };
  });
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("Paddle full-inventory checkpoint", () => {
  it("freezes every source/file/run/preparation/file/page identity in canonical order and hashes it", () => {
    const manifest = buildPaddleFullInventoryManifest([source(2), source(1)]);
    expect(manifest.sources.map((item) => item.editionId)).toEqual([uuid("1"), uuid("2")]);
    expect(manifest.sources[0]).toEqual({ ...source(1), pageInventoryHash: expect.stringMatching(/^[a-f0-9]{64}$/u) });
    expect(manifest.sourceCount).toBe(2);
    expect(manifest.sourceManifestHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(buildPaddleFullInventoryManifest([source(1), source(2)]).sourceManifestHash)
      .toBe(manifest.sourceManifestHash);
    expect(buildPaddleFullInventoryManifest([{ ...source(1), sourceFileSizeBytes: "1002" }, source(2)])
      .sourceManifestHash).not.toBe(manifest.sourceManifestHash);
    expect(buildPaddleFullInventoryManifest([{ ...source(1), pages: source(1).pages.map((page) => ({ ...page,
      pageContentHash: page.pageNumber === 2 ? hash("f") : page.pageContentHash })) }, source(2)])
      .sources[0]!.pageInventoryHash).not.toBe(manifest.sources[0]!.pageInventoryHash);
    expect(() => buildPaddleFullInventoryManifest([{ ...source(1), pages: source(1).pages.slice(1) }, source(2)]))
      .toThrow("paddle_full_inventory_manifest_invalid");
  });

  it("requires exact expected source count/hash and binds the OCR/render identities", () => {
    expect(createPaddleFullInventoryCheckpoint(scope())).toMatchObject({
      version: 1,
      operation: "paddle-full-inventory",
      nextSourceIndex: 0,
      engineHash: hash("b"),
      modelManifestHash: hash("c"),
      configHash: hash("d"),
      rendererVersionHash: hash("e"),
      operatorVersionHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      sources: [],
      failures: [],
    });
    expect(() => createPaddleFullInventoryCheckpoint({ ...scope(), expectedSourceCount: 1 }))
      .toThrow("paddle_full_inventory_expected_manifest_changed");
    expect(() => createPaddleFullInventoryCheckpoint({ ...scope(), expectedSourceManifestHash: hash("f") }))
      .toThrow("paddle_full_inventory_expected_manifest_changed");
  });

  it("records content-free page failures atomically and applies an exact two-attempt retry policy", () => {
    const initial = createPaddleFullInventoryCheckpoint(scope());
    const diagnostic = summarizePaddleFullInventoryDiagnostic({
      width: 100, height: 200, imageContentHashBucket: "ab", entropyBucket: "medium",
      inkCoverageBucket: "moderate", rawLayoutBoxCount: 3, rawLayoutClassCount: 2,
      rawLayoutClassHash: hash("1"), selectedLayoutBoxCount: 2,
      selectedLayoutAboveAcceptanceCount: 1, rawTextDetectorBoxCount: 4,
      recognizerResultCount: 4, ocrResultKeyCount: 5, ocrResultKeyHash: hash("2"),
      finalPolygonCount: 4, finalBoxCount: 4, finalTextCount: 4, finalScoreCount: 4,
      layoutConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 1, half_to_high: 1, high: 1 },
      detectorConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 2, high: 2 },
      recognizerConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 1, high: 3 },
    });
    const first = recordPaddleFullInventoryFailure(initial, {
      sourceIndex: 0, page: pages(0, [1])[0]!,
      failureCode: "paddle_runner_ocr_shape_invalid", diagnostic,
    });
    expect(first.failures).toEqual([{ sourceIndex: 0, pageNumber: 1,
      pageId: pages(0, [1])[0]!.pageId, pageContentHash: pages(0, [1])[0]!.pageContentHash,
      imageSha256: pages(0, [1])[0]!.imageSha256, attempt: 1,
      outcome: "failed", failureCode: "paddle_runner_ocr_shape_invalid", diagnostic }]);
    expect(JSON.stringify(first.failures)).not.toMatch(/rawText|ocrText|bbox|coordinate|storagePath/iu);
    expect(selectPaddleFullInventoryBatch(first, 25)).toEqual({ sourceIndex: 0, pageNumbers: [1] });
    expect(() => recordPaddleFullInventoryFailure(initial, {
      sourceIndex: 0, page: pages(0, [2])[0]!, failureCode: "paddle_runner_failed", diagnostic,
    })).toThrow("paddle_full_inventory_resume_not_sequential");
    expect(() => recordPaddleFullInventoryFailure(initial, {
      sourceIndex: 0, page: pages(0, [1])[0]!, failureCode: "paddle_secret_provider_error", diagnostic,
    })).toThrow("paddle_full_inventory_failure_invalid");
    expect(() => recordPaddleFullInventoryFailure(initial, {
      sourceIndex: 0, page: pages(0, [1])[0]!, failureCode: "paddle_runner_failed",
      diagnostic: { ...diagnostic, layoutBoxCount: diagnostic.layoutBoxCount + 1 },
    })).toThrow("paddle_full_inventory_failure_invalid");
    const second = recordPaddleFullInventoryFailure(first, {
      sourceIndex: 0, page: pages(0, [1])[0]!,
      failureCode: "paddle_runner_ocr_shape_invalid", diagnostic,
    });
    expect(() => selectPaddleFullInventoryBatch(second, 25))
      .toThrow("paddle_full_inventory_page_failure_terminal");
    const recovered = appendPaddleFullInventoryBatch(first, {
      sourceIndex: 0, pages: pages(0, [1]), locatorEvidence: locator(0, [1]),
    });
    expect(recovered.failures).toHaveLength(1);
    expect(selectPaddleFullInventoryBatch(recovered, 25)).toEqual({ sourceIndex: 0, pageNumbers: [2, 3] });
  });

  it("lists only exact unclassified eligible sources for the 109-source remediation cohort", async () => {
    let statement = "";
    const unclassified = { ...source(2), classificationSourceFingerprint: null,
      sourceStoragePath: "private/source-2.pdf", inventoryTotal: "109" };
    const result = await listPaddleFullInventoryScopes({
      query: async (sql: string) => {
        statement = sql;
        return { rows: [unclassified], rowCount: 1 } as never;
      },
    }, { offset: 0, limit: 25 });
    expect(result.total).toBe(109);
    expect(result.scopes).toHaveLength(1);
    expect(result.scopes[0]!.classificationSourceFingerprint).toBeNull();
    expect(statement).toContain("classification.id is null");
    expect(statement).not.toContain("preparation.source_fingerprint = any");
    await expect(listPaddleFullInventoryScopes({
      query: async () => ({ rows: [{ ...unclassified,
        classificationSourceFingerprint: unclassified.sourceFingerprint }], rowCount: 1 }) as never,
    }, { offset: 0, limit: 25 })).rejects.toThrow("paddle_full_inventory_source_inventory_invalid");
  });

  it("selects only the next contiguous <=25-page batch and never crosses a source boundary", () => {
    const checkpoint = createPaddleFullInventoryCheckpoint(scope());
    expect(selectPaddleFullInventoryBatch(checkpoint, 2)).toEqual({ sourceIndex: 0, pageNumbers: [1, 2] });
    expect(() => selectPaddleFullInventoryBatch(checkpoint, 0)).toThrow("paddle_full_inventory_limit_invalid");
    expect(() => selectPaddleFullInventoryBatch(checkpoint, 26)).toThrow("paddle_full_inventory_limit_invalid");
  });

  it("resumes pages then sources strictly and merges cross-batch locator evidence", () => {
    const initial = createPaddleFullInventoryCheckpoint(scope());
    const first = appendPaddleFullInventoryBatch(initial, {
      sourceIndex: 0,
      pages: pages(0, [1, 2]),
      locatorEvidence: locator(0, [1, 2]),
    });
    expect(selectPaddleFullInventoryBatch(first, 25)).toEqual({ sourceIndex: 0, pageNumbers: [3] });
    const sourceOneDone = appendPaddleFullInventoryBatch(first, {
      sourceIndex: 0,
      pages: pages(0, [3]),
      locatorEvidence: locator(0, [3]),
    });
    expect(sourceOneDone.nextSourceIndex).toBe(1);
    expect(sourceOneDone.sources[0]?.locatorEvidence.lessons[0]?.matches.map((match) => match.page))
      .toEqual([1, 2, 3]);
    expect(selectPaddleFullInventoryBatch(sourceOneDone, 25)).toEqual({ sourceIndex: 1, pageNumbers: [1, 2] });
    expect(() => appendPaddleFullInventoryBatch(initial, {
      sourceIndex: 1, pages: pages(1, [1]), locatorEvidence: locator(1, [1]),
    })).toThrow("paddle_full_inventory_resume_not_sequential");
    expect(() => appendPaddleFullInventoryBatch(first, {
      sourceIndex: 0, pages: pages(0, [2, 3]), locatorEvidence: locator(0, [2, 3]),
    })).toThrow("paddle_full_inventory_resume_not_sequential");
  });

  it("persists printed-page anchors so a <=25-page TOC batch resolves against a later batch", () => {
    const large = source(1, 30);
    large.pages = Array.from({ length: 30 }, (_, offset) => ({
      pageNumber: offset + 1,
      pageId: `10000000-0000-4000-8000-${String(offset + 1).padStart(12, "0")}`,
      pageContentHash: createHash("sha256").update(`page-${offset + 1}`).digest("hex"),
    }));
    const manifest = buildPaddleFullInventoryManifest([large]);
    const localScope = { ...scope(), expectedSourceCount: 1,
      expectedSourceManifestHash: manifest.sourceManifestHash, manifest };
    const firstPages = manifest.sources[0]!.pages.slice(0, 25).map((page) => ({ ...page,
      imageSha256: createHash("sha256").update(`image-${page.pageNumber}`).digest("hex") }));
    const lessonId = "20000000-0000-4000-8000-000000000001";
    const tocPage = 2;
    const printedPage = 5;
    const kind = "native_ocr_toc" as const;
    const scoreBucket = "exact" as const;
    const first = appendPaddleFullInventoryBatch(createPaddleFullInventoryCheckpoint(localScope), {
      sourceIndex: 0, pages: firstPages,
      locatorEvidence: { version: 1, lessons: [{ lessonId, titleHash: hash("7"), matches: [] }],
        terminalMarkers: [], tocCandidates: [{ lessonId, tocPage, printedPage, kind, scoreBucket,
          rowHash: createHash("sha256").update(`${lessonId}|${tocPage}|${printedPage}|${kind}|${scoreBucket}`).digest("hex") }] },
    });
    const laterPages = manifest.sources[0]!.pages.slice(25).map((page) => ({ ...page,
      imageSha256: createHash("sha256").update(`image-${page.pageNumber}`).digest("hex") }));
    const anchoredPage = laterPages[1]!;
    const complete = appendPaddleFullInventoryBatch(first, { sourceIndex: 0, pages: laterPages,
      locatorEvidence: { version: 1, lessons: [{ lessonId, titleHash: hash("7"), matches: [] }],
        terminalMarkers: [], paddlePrintedPageLineAnchors: [{ physicalPageNumber: 27, pageId: anchoredPage.pageId,
          pageContentHash: anchoredPage.pageContentHash, renderImageSha256: anchoredPage.imageSha256,
          printedPage, confidenceBucket: "high", lineBand: "bottom", lineEvidenceHash: hash("4"),
          lineAnchorVersionHash: hash("5"), ocrModelManifestHash: hash("6") }] },
    });
    expect(complete.sources[0]!.locatorEvidence.lessons[0]!.matches).toEqual([
      { page: 27, kind: "native_ocr_toc", scoreBucket: "exact" },
    ]);
    expect(complete.sources[0]!.locatorEvidence.paddlePrintedPageLineAnchors).toHaveLength(1);
    // Two different physical pages claiming the same printed page is an ambiguity, not a fatal
    // error: both anchors are kept as evidence, but the printed page resolves to neither (fail-closed).
    const ambiguous = appendPaddleFullInventoryBatch(first, { sourceIndex: 0, pages: laterPages,
      locatorEvidence: { version: 1, lessons: [{ lessonId, titleHash: hash("7"), matches: [] }],
        terminalMarkers: [], paddlePrintedPageLineAnchors: [26, 27].map((physicalPageNumber) => {
          const page = laterPages[physicalPageNumber - 26]!;
          return { physicalPageNumber, pageId: page.pageId, pageContentHash: page.pageContentHash,
            renderImageSha256: page.imageSha256, printedPage, confidenceBucket: "high" as const,
            lineBand: "bottom" as const, lineEvidenceHash: hash(String(physicalPageNumber - 20)),
            lineAnchorVersionHash: hash("5"), ocrModelManifestHash: hash("6") };
        }) },
    });
    expect(ambiguous.sources[0]!.locatorEvidence.lessons[0]!.matches).toEqual([]);
    expect(ambiguous.sources[0]!.locatorEvidence.paddlePrintedPageLineAnchors).toHaveLength(2);
  });

  it("rejects page/source drift, duplicates, missing pages and raw evidence", () => {
    const checkpoint = createPaddleFullInventoryCheckpoint(scope());
    expect(() => appendPaddleFullInventoryBatch(checkpoint, {
      sourceIndex: 0,
      pages: [{ ...pages(0, [1])[0]!, pageContentHash: hash("f") }],
      locatorEvidence: locator(0, [1]),
    })).toThrow("paddle_full_inventory_page_identity_changed");
    expect(() => appendPaddleFullInventoryBatch(checkpoint, {
      sourceIndex: 0,
      pages: [pages(0, [1])[0]!, pages(0, [1])[0]!],
      locatorEvidence: locator(0, [1]),
    })).toThrow("paddle_full_inventory_resume_not_sequential");
    expect(() => appendPaddleFullInventoryBatch(checkpoint, {
      sourceIndex: 0,
      pages: pages(0, [1]),
      locatorEvidence: { ...locator(0, [1]), rawText: "must never persist" } as never,
    })).toThrow("paddle_full_inventory_evidence_invalid");
  });

  it("emits final content-free evidence only for the exact complete source/page range", () => {
    let checkpoint = createPaddleFullInventoryCheckpoint(scope());
    expect(() => finalizePaddleFullInventoryCheckpoint(checkpoint))
      .toThrow("paddle_full_inventory_incomplete");
    checkpoint = appendPaddleFullInventoryBatch(checkpoint, {
      sourceIndex: 0, pages: pages(0, [1, 2, 3]), locatorEvidence: locator(0, [1, 2, 3]),
    });
    checkpoint = appendPaddleFullInventoryBatch(checkpoint, {
      sourceIndex: 1, pages: pages(1, [1, 2]), locatorEvidence: locator(1, [1, 2]),
    });
    const final = finalizePaddleFullInventoryCheckpoint(checkpoint);
    expect(final).toMatchObject({ complete: true, sourceCount: 2, completedSourceCount: 2, pageCount: 5 });
    expect(JSON.stringify(final)).not.toMatch(/raw|text|storagePath|title|png|bbox|coordinate/iu);
  });

  it("writes atomically as 0600 under 0700, reloads exact scope, rejects drift and concurrent writers", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "paddle-full-inventory-")));
    roots.push(root);
    await chmod(root, 0o700);
    const path = join(root, "inventory.json");
    const checkpoint = createPaddleFullInventoryCheckpoint(scope());
    await expect(writePaddleFullInventoryCheckpoint(path, checkpoint))
      .rejects.toThrow("paddle_full_inventory_checkpoint_lock_required");
    await withPaddleFullInventoryCheckpointLock(path, async () => {
      await writePaddleFullInventoryCheckpoint(path, checkpoint);
    });
    expect((await stat(root)).mode & 0o777).toBe(0o700);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await loadPaddleFullInventoryCheckpoint(path, scope())).toEqual(checkpoint);
    const serialized = await readFile(path, "utf8");
    expect(() => JSON.parse(serialized)).not.toThrow();
    await expect(loadPaddleFullInventoryCheckpoint(path, { ...scope(), configHash: hash("f") }))
      .rejects.toThrow("paddle_full_inventory_checkpoint_scope_mismatch");
    await expect(loadPaddleFullInventoryCheckpoint(path, { ...scope(), operatorVersionHash: hash("f") }))
      .rejects.toThrow("paddle_full_inventory_checkpoint_scope_mismatch");

    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const first = withPaddleFullInventoryCheckpointLock(path, async () => held);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await expect(withPaddleFullInventoryCheckpointLock(path, async () => undefined))
      .rejects.toThrow("paddle_full_inventory_checkpoint_locked");
    release();
    await first;
  });

  it("rejects a v5 checkpoint after image policy changes config, anchor and operator hashes", async () => {
    expect(PADDLE_FULL_INVENTORY_LOGIC_VERSION)
      .toBe("paddle-full-inventory-checkpoint-v6-image-fallback-filter");
    const oldAnchorHash = createHash("sha256")
      .update("paddle-printed-page-line-anchor-v1:strict-top-bottom:unique-line:full-render-bound")
      .digest("hex");
    const oldOperatorHash = createHash("sha256").update(JSON.stringify({
      headingMatcherVersionHash: hash("8"),
      logicVersion: "paddle-full-inventory-checkpoint-v5-strict-first",
      printedPageLineAnchorVersionHash: oldAnchorHash,
    })).digest("hex");
    const currentOperatorHash = buildPaddleFullInventoryOperatorVersionHash({
      headingMatcherVersionHash: hash("8"),
      printedPageLineAnchorVersionHash: PADDLE_PRINTED_PAGE_LINE_ANCHOR_VERSION_HASH,
    });
    expect(currentOperatorHash).not.toBe(oldOperatorHash);
    expect(PADDLE_PRINTED_PAGE_LINE_ANCHOR_VERSION_HASH).not.toBe(oldAnchorHash);

    const root = await realpath(await mkdtemp(join(tmpdir(), "paddle-full-inventory-v5-")));
    roots.push(root);
    await chmod(root, 0o700);
    const path = join(root, "inventory-v5.json");
    const oldScope = { ...scope(), configHash: hash("0"), operatorVersionHash: oldOperatorHash };
    await withPaddleFullInventoryCheckpointLock(path, async () => {
      await writePaddleFullInventoryCheckpoint(path, createPaddleFullInventoryCheckpoint(oldScope));
    });
    await expect(loadPaddleFullInventoryCheckpoint(path, {
      ...scope(), operatorVersionHash: currentOperatorHash,
    })).rejects.toThrow("paddle_full_inventory_checkpoint_scope_mismatch");
  });

  it("revalidates immediately before persistence and leaves no checkpoint on drift", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "paddle-full-inventory-")));
    roots.push(root);
    await chmod(root, 0o700);
    const path = join(root, "inventory.json");
    await withPaddleFullInventoryCheckpointLock(path, async () => {
      await expect(persistPaddleFullInventoryCheckpointAfterRevalidation(path,
        createPaddleFullInventoryCheckpoint(scope()), async () => {
          throw new Error("paddle_full_inventory_source_identity_changed");
        })).rejects.toThrow("paddle_full_inventory_source_identity_changed");
    });
    await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("revalidates a no-work complete invocation before returning final evidence", async () => {
    await expect(finalizePaddleFullInventoryCheckpointAfterRevalidation(
      createPaddleFullInventoryCheckpoint(scope()), async () => {
        throw new Error("paddle_full_inventory_source_manifest_changed");
      },
    )).rejects.toThrow("paddle_full_inventory_source_manifest_changed");
  });

  it("rejects non-private directories before reading or writing", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "paddle-full-inventory-")));
    roots.push(root);
    await chmod(root, 0o755);
    const path = join(root, "inventory.json");
    await expect(withPaddleFullInventoryCheckpointLock(path, async () => {
      await writePaddleFullInventoryCheckpoint(path, createPaddleFullInventoryCheckpoint(scope()));
    })).rejects.toThrow("paddle_full_inventory_checkpoint_directory_unsafe");
  });
});
