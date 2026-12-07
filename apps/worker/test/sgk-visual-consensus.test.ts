import { describe, expect, it } from "vitest";

import {
  persistOpenSourceVisualValidation,
} from "../src/textbooks/open-source-visual-ocr.js";

const visualPersistenceScope = {
  editionId: "44444444-4444-4444-8444-444444444444",
  ingestionRunId: "55555555-5555-4555-8555-555555555555",
  preparationRunId: "66666666-6666-4666-8666-666666666666",
  sourceFingerprint: "f".repeat(64),
};
const visualFileId = "33333333-3333-4333-8333-333333333333";

function currentUnprotectedScope(text: string) {
  if (/for update of edition, file, run, preparation/u.test(text)) {
    return { rowCount: 1, rows: [{ fileId: visualFileId }] };
  }
  if (/textbook_lesson_scope_reviews/u.test(text)) return { rowCount: 1, rows: [{ blocked: "0" }] };
  return undefined;
}

describe("open-source machine visual validation persistence", () => {
  it("refuses protection added while OCR was running and inserts no machine validation", async () => {
    const queries: string[] = [];
    const db = {
      async query(text: string) {
        queries.push(text);
        if (/for update of edition, file, run, preparation/u.test(text)) {
          return { rowCount: 1, rows: [{ fileId: visualFileId }] };
        }
        if (/select page\.content_hash/u.test(text)) {
          return { rowCount: 1, rows: [{ fileId: visualFileId, contentHash: "a".repeat(64), renderedImageSha256: "b".repeat(64) }] };
        }
        if (/textbook_lesson_scope_reviews/u.test(text)) return { rowCount: 1, rows: [{ blocked: "1" }] };
        if (/insert into textbook_machine_visual_validations/u.test(text)) {
          return { rowCount: 1, rows: [{ id: crypto.randomUUID(), status: "verified", validationHash: "c".repeat(64) }] };
        }
        return { rowCount: null, rows: [] };
      },
    };

    await expect(persistOpenSourceVisualValidation(db, {
      ...visualPersistenceScope,
      pageId: "22222222-2222-4222-8222-222222222222",
      sourcePageContentHash: "a".repeat(64),
      sourceRenderedImageSha256: "b".repeat(64),
      result: { ...layoutOnlyPersistenceResult, assets: [] },
    })).rejects.toThrow("remediation_protected_state_exists");
    expect(queries.some((text) => /insert into textbook_machine_visual_validations/u.test(text))).toBe(false);
    expect(queries.at(-1)).toBe("rollback");
  });

  it("locks the current source hashes and writes only the immutable machine staging table", async () => {
    const queries: Array<{ text: string; values?: unknown[] }> = [];
    const currentPage = { fileId: visualFileId, contentHash: "a".repeat(64), renderedImageSha256: "b".repeat(64) };
    const db = {
      async query(text: string, values?: unknown[]) {
        queries.push({ text, values });
        const scope = currentUnprotectedScope(text);
        if (scope) return scope;
        if (/select page\.content_hash/u.test(text)) return { rowCount: 1, rows: [currentPage] };
        if (/insert into textbook_machine_visual_validations/u.test(text)) {
          return { rowCount: 1, rows: [{ id: "11111111-1111-4111-8111-111111111111", status: "verified", validationHash: "c".repeat(64) }] };
        }
        return { rowCount: null, rows: [] };
      },
    };

    await expect(persistOpenSourceVisualValidation(db, {
      ...visualPersistenceScope,
      pageId: "22222222-2222-4222-8222-222222222222",
      sourcePageContentHash: currentPage.contentHash,
      sourceRenderedImageSha256: currentPage.renderedImageSha256,
      result: {
        version: "sgk-open-source-visual-v1",
        engine: "oar-ocr",
        engineVersion: "0.9.0",
        layoutModelSha256: "c2336493a0a13cd9b9b457ca68aea370b327c362a4a7da4917c2bba96029bceb",
        formulaModelSha256: null,
        formulaTokenizerSha256: null,
        inferenceMode: "page",
        pipelineVariant: "structure",
        inputPngSha256: currentPage.renderedImageSha256,
        formulaCrop: null,
        status: "complete",
        assets: [{ assetType: "diagram", text: "diagram", confidence: 0.9, bbox: { x: 1, y: 2, width: 3, height: 4 } }],
      },
    })).resolves.toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      status: "verified",
      validationHash: "c".repeat(64),
      reused: false,
    });

    const statements = queries.map(({ text }) => text.toLowerCase()).join("\n");
    expect(statements).toContain("insert into textbook_machine_visual_validations");
    expect(statements).not.toMatch(/(?:insert|update|delete)\s+(?:into\s+|from\s+)?textbook_page_asset_reviews/u);
    expect(statements).not.toMatch(/(?:insert|update|delete)\s+(?:into\s+|from\s+)?textbook_lesson_publication/u);
    const persistedValues = queries.find(({ text }) => /insert into textbook_machine_visual_validations/u.test(text))?.values;
    expect(persistedValues?.slice(0, 5)).toEqual([
        "22222222-2222-4222-8222-222222222222",
        expect.stringMatching(/^sgk-oar-ocr-0\.9\.0-asset-v2-source-[a-f0-9]{64}$/u),
        currentPage.contentHash,
        currentPage.renderedImageSha256,
        "verified",
      ]);
    expect(JSON.parse(String(persistedValues?.[5]))).toEqual([expect.objectContaining({
      assetType: "diagram",
      text: "diagram",
      confidence: 0.9,
      bbox: { x: 1, y: 2, width: 3, height: 4 },
      modelHashes: { layout: "c2336493a0a13cd9b9b457ca68aea370b327c362a4a7da4917c2bba96029bceb" },
      provenance: expect.objectContaining({
        inputPngSha256: currentPage.renderedImageSha256,
        sourcePageContentHash: currentPage.contentHash,
      }),
      contentHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
    })]);
    expect(persistedValues?.[6]).toBe("0".repeat(64));
  });

  it("persists an unresolved parent and accepted distinct crops under separate durable identities", async () => {
    const versions: string[] = [];
    let insertId = 0;
    const db = {
      async query(text: string, values?: unknown[]) {
        const scope = currentUnprotectedScope(text);
        if (scope) return scope;
        if (/select page\.content_hash/u.test(text)) {
          return { rowCount: 1, rows: [{ fileId: visualFileId, contentHash: "a".repeat(64), renderedImageSha256: "b".repeat(64) }] };
        }
        if (/insert into textbook_machine_visual_validations/u.test(text)) {
          versions.push(String(values?.[1]));
          insertId += 1;
          return {
            rowCount: 1,
            rows: [{ id: `11111111-1111-4111-8111-${String(insertId).padStart(12, "0")}`, status: values?.[4], validationHash: "c".repeat(64) }],
          };
        }
        return { rowCount: null, rows: [] };
      },
    };
    const base = {
      ...visualPersistenceScope,
      pageId: "22222222-2222-4222-8222-222222222222",
      sourcePageContentHash: "a".repeat(64),
      sourceRenderedImageSha256: "b".repeat(64),
    };
    const parent = {
      ...layoutOnlyPersistenceResult,
      inputPngSha256: base.sourceRenderedImageSha256,
      status: "unresolved" as const,
      assets: [],
    };
    const crop = {
      ...parent,
      formulaModelSha256: "0ee32c7bfbd9e586364f89f71860476ccb5334e35674a61f3df5e0553d6a6dcc",
      formulaTokenizerSha256: "2811d82701ec97c192fa256aa2b4516929373870ae660326cc5b1dc879b95ff2",
      inferenceMode: "formula_crop" as const,
      pipelineVariant: "formula_crop" as const,
      formulaCrop: { bbox: { x: 472, y: 1470, width: 360, height: 66 }, rgbSha256: "d".repeat(64) },
      status: "complete" as const,
      assets: [{ assetType: "formula" as const, text: "x^2", confidence: 0, bbox: { x: 39, y: 87, width: 30, height: 3 } }],
    };

    await persistOpenSourceVisualValidation(db, { ...base, result: parent });
    await persistOpenSourceVisualValidation(db, { ...base, result: crop });
    await persistOpenSourceVisualValidation(db, {
      ...base,
      result: { ...crop, formulaCrop: { ...crop.formulaCrop, bbox: { ...crop.formulaCrop.bbox, x: 473 } } },
    });

    expect(versions).toHaveLength(3);
    expect(new Set(versions).size).toBe(3);
  });

  it("reuses semantically identical jsonb assets regardless of returned key order and rejects changed assets", async () => {
    const result = {
      ...layoutOnlyPersistenceResult,
      assets: [{ assetType: "diagram" as const, text: "diagram", confidence: 0.9, bbox: { x: 1, y: 2, width: 3, height: 4 } }],
    };
    let semanticMatch = true;
    const db = {
      async query(text: string) {
        const scope = currentUnprotectedScope(text);
        if (scope) return scope;
        if (/select page\.content_hash/u.test(text)) {
          return { rowCount: 1, rows: [{ fileId: visualFileId, contentHash: "a".repeat(64), renderedImageSha256: "b".repeat(64) }] };
        }
        if (/insert into textbook_machine_visual_validations/u.test(text)) return { rowCount: 0, rows: [] };
        if (/from textbook_machine_visual_validations/u.test(text)) {
          return semanticMatch
            ? { rowCount: 1, rows: [{ id: "11111111-1111-4111-8111-111111111111", status: "verified", validationHash: "c".repeat(64) }] }
            : { rowCount: 0, rows: [] };
        }
        return { rowCount: null, rows: [] };
      },
    };
    const input = {
      ...visualPersistenceScope,
      pageId: "22222222-2222-4222-8222-222222222222",
      sourcePageContentHash: "a".repeat(64),
      sourceRenderedImageSha256: "b".repeat(64),
      result,
    };

    await expect(persistOpenSourceVisualValidation(db, input)).resolves.toMatchObject({ reused: true });
    semanticMatch = false;
    await expect(persistOpenSourceVisualValidation(db, input))
      .rejects.toMatchObject({ code: "open_source_visual_persist_conflict" });
  });

  it("rolls back before staging when the current page or image hash changed", async () => {
    const queries: string[] = [];
    const db = {
      async query(text: string) {
        queries.push(text);
        const scope = currentUnprotectedScope(text);
        if (scope) return scope;
        if (/select page\.content_hash/u.test(text)) {
          return { rowCount: 1, rows: [{ fileId: visualFileId, contentHash: "d".repeat(64), renderedImageSha256: "e".repeat(64) }] };
        }
        return { rowCount: null, rows: [] };
      },
    };

    await expect(persistOpenSourceVisualValidation(db, {
      ...visualPersistenceScope,
      pageId: "22222222-2222-4222-8222-222222222222",
      sourcePageContentHash: "a".repeat(64),
      sourceRenderedImageSha256: "b".repeat(64),
      result: {
        ...layoutOnlyPersistenceResult,
        status: "unresolved",
        assets: [],
      },
    })).rejects.toMatchObject({ code: "open_source_visual_source_stale" });
    expect(queries.some((text) => /insert into textbook_machine_visual_validations/u.test(text))).toBe(false);
    expect(queries.at(-1)).toBe("rollback");
  });
});

const layoutOnlyPersistenceResult = {
  version: "sgk-open-source-visual-v1" as const,
  engine: "oar-ocr" as const,
  engineVersion: "0.9.0" as const,
  layoutModelSha256: "c2336493a0a13cd9b9b457ca68aea370b327c362a4a7da4917c2bba96029bceb",
  formulaModelSha256: null,
  formulaTokenizerSha256: null,
  inferenceMode: "page" as const,
  pipelineVariant: "structure" as const,
  inputPngSha256: "b".repeat(64),
  formulaCrop: null,
  status: "complete" as const,
  assets: [],
};
