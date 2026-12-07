import { describe, expect, it } from "vitest";
import {
  computeTextbookCatalogSubjectEvidenceHash,
  parseTextbookCatalogSubjectManifest,
} from "../scripts/assign-textbook-catalog-subjects.js";

const row = {
  textbookId: "11111111-1111-4111-8111-111111111111",
  sourceSubjectId: "22222222-2222-4222-8222-222222222222",
  canonicalSubjectId: "33333333-3333-4333-8333-333333333333",
  evidenceKind: "source_and_catalog" as const,
  evidenceHash: "a".repeat(64),
};

describe("textbook catalog subject assignment operator", () => {
  it("rejects malformed and duplicate manifest identities", () => {
    expect(() => parseTextbookCatalogSubjectManifest([{ ...row, textbookId: "bad" }]))
      .toThrow("catalog_subject_manifest_invalid");
    expect(() => parseTextbookCatalogSubjectManifest([row, row]))
      .toThrow("catalog_subject_manifest_duplicate_textbook");
    expect(() => parseTextbookCatalogSubjectManifest([{ ...row, evidenceHash: "bad" }]))
      .toThrow("catalog_subject_manifest_invalid");
  });

  it("accepts legacy PostgreSQL UUID subject identities", () => {
    expect(parseTextbookCatalogSubjectManifest([{
      ...row,
      canonicalSubjectId: "11111111-1111-1111-1111-111111111111",
    }])).toHaveLength(1);
  });

  it("binds the evidence hash to source identity, canonical subject and ordered lesson catalog", () => {
    const input = {
      textbookId: row.textbookId,
      sourceSubjectId: row.sourceSubjectId,
      canonicalSubjectId: row.canonicalSubjectId,
      evidenceKind: row.evidenceKind,
      gradeId: 9,
      title: "Khoa học tự nhiên 9",
      lessons: [
        { code: "Bài 1", title: "Năng lượng và cuộc sống", sortOrder: 1 },
        { code: "Bài 2", title: "Cơ năng", sortOrder: 2 },
      ],
    };
    const hash = computeTextbookCatalogSubjectEvidenceHash(input);
    expect(hash).toMatch(/^[a-f0-9]{64}$/u);
    expect(computeTextbookCatalogSubjectEvidenceHash(input)).toBe(hash);
    expect(computeTextbookCatalogSubjectEvidenceHash({
      ...input,
      canonicalSubjectId: "44444444-4444-4444-8444-444444444444",
    })).not.toBe(hash);
    expect(computeTextbookCatalogSubjectEvidenceHash({
      ...input,
      lessons: [...input.lessons].reverse(),
    })).not.toBe(hash);
  });
});
