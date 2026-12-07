import { describe, expect, it } from "vitest";
import {
  TEMPLATE_METADATA_JSON_SCHEMA,
  templateMetadataSuggestionSchema,
} from "../src/lesson-template-library.js";

const metadata = {
  educationLevel: "PRIMARY",
  grade: 4,
  subjectId: "subject-toan",
  title: "Phép cộng phân số",
  topic: "Cộng hai phân số khác mẫu số",
  durationMinutes: 45,
  curriculumVersion: "2018",
  textbookSeries: "Kết nối tri thức",
  summary: "Học sinh thực hiện phép cộng phân số qua hoạt động nhóm.",
  tags: ["phân số", "toán 4"],
};

describe("lesson template metadata contracts", () => {
  it("strictly parses a complete metadata suggestion", () => {
    expect(templateMetadataSuggestionSchema.parse(metadata)).toMatchObject(metadata);
  });

  it.each([
    ["an unknown key", { ...metadata, organizationId: "org-1" }],
    ["a grade outside 1..12", { ...metadata, grade: 13 }],
    ["a non-positive duration", { ...metadata, durationMinutes: 0 }],
    ["a missing title", { ...metadata, title: "" }],
  ])("rejects %s", (_label, input) => {
    expect(() => templateMetadataSuggestionSchema.parse(input)).toThrow();
  });

  it("accepts nullable curriculum and textbook fields while keeping tags bounded", () => {
    expect(templateMetadataSuggestionSchema.parse({
      ...metadata,
      curriculumVersion: null,
      textbookSeries: null,
      tags: Array.from({ length: 20 }, (_, index) => `tag-${index}`),
    })).toMatchObject({ curriculumVersion: null, textbookSeries: null });
    expect(() => templateMetadataSuggestionSchema.parse({
      ...metadata,
      tags: Array.from({ length: 21 }, (_, index) => `tag-${index}`),
    })).toThrow();
  });

  it("publishes a strict metadata JSON schema for the contribution form", () => {
    expect(TEMPLATE_METADATA_JSON_SCHEMA).toMatchObject({
      $id: "https://soanday.example/schemas/lesson-template-metadata-v1.json",
      type: "object",
      additionalProperties: false,
    });
  });
});
