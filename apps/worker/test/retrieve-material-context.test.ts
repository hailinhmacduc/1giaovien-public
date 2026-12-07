import { describe, expect, it, vi } from "vitest";
import { retrieveMaterialContext, rankMaterialChunks, MATERIAL_CONTEXT_LIMITS } from "../src/rag/retrieve-material-context.js";

describe("rankMaterialChunks", () => {
  it("orders matching chunks deterministically and keeps ties stable", () => {
    const chunks = [
      { id: "a", text: "Bài học về phép cộng trong phạm vi 10" },
      { id: "b", text: "Một đoạn không liên quan" },
      { id: "c", text: "Phép cộng và phép trừ qua đồ vật" },
    ];
    expect(rankMaterialChunks(chunks, "phép cộng").map((chunk) => chunk.id)).toEqual(["a", "c", "b"]);
  });

  it("returns original order when there are no query terms", () => {
    const chunks = [{ id: "a", text: "Một" }, { id: "b", text: "Hai" }];
    expect(rankMaterialChunks(chunks, "").map((chunk) => chunk.id)).toEqual(["a", "b"]);
  });

  it("bounds the source-chunk rows read before ranking", async () => {
    const limitCalls: number[] = [];
    const documents = Array.from({ length: 12 }, (_value, index) => ({ id: `doc-${index}`, filename: `Nguồn ${index}.pdf` }));
    const builder = (resultFactory: (sourceId: string | null) => { data: unknown; error: null }) => {
      let sourceId: string | null = null;
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn(() => chain);
      chain.eq = vi.fn((field: string, value: string) => {
        if (field === "source_document_id") sourceId = value;
        return chain;
      });
      for (const method of ["or", "in", "order"]) chain[method] = vi.fn(() => chain);
      chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(resultFactory(sourceId)).then(resolve, reject);
      chain.limit = vi.fn((value: number) => {
        limitCalls.push(value);
        return Promise.resolve(resultFactory(sourceId));
      });
      return chain;
    };
    const db = {
      from: vi.fn((table: string) => table === "source_documents"
        ? builder(() => ({ data: documents, error: null }))
        : builder((sourceId) => ({
          data: Array.from({ length: 1_000 }, (_value, index) => ({
            id: `chunk-${sourceId}-${index}`,
            source_document_id: sourceId,
            text: `Nội dung của ${sourceId} tại đoạn ${index}`,
            page_start: 1,
            page_end: 1,
          })),
          error: null,
        }))),
    };

    const result = await retrieveMaterialContext(db as never, {
      organizationId: "org-1",
      gradeId: 3,
      subjectId: "subject-1",
      sourceDocumentIds: documents.map((document) => document.id),
      query: "nội dung",
    });

    expect(limitCalls).toHaveLength(12);
    expect(limitCalls.every((value) => value === 32)).toBe(true);
    expect(result.sourceIds).toEqual(documents.map((document) => document.id));
  });

  it("fails closed before reading when the selected source contract is oversized", async () => {
    const db = { from: vi.fn() };
    const sourceDocumentIds = Array.from(
      { length: MATERIAL_CONTEXT_LIMITS.maxSourceDocuments + 1 },
      (_value, index) => `doc-${index}`,
    );

    await expect(retrieveMaterialContext(db as never, {
      organizationId: "org-1",
      gradeId: 3,
      subjectId: "subject-1",
      sourceDocumentIds,
      query: "phép cộng",
    })).rejects.toThrow("source_documents_limit_exceeded:max=12");
    expect(db.from).not.toHaveBeenCalled();
  });
});
