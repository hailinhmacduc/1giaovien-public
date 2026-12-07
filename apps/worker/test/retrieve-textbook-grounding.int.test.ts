import { describe, expect, it } from "vitest";
import { admin } from "../../../packages/db/test/helpers.js";
import { retrieveTextbookContext } from "../src/rag/retrieve-textbook-context.js";

describe("strict textbook retrieval boundary", () => {
  it("requires an exact selected edition and textbook lesson instead of falling back by grade and subject", async () => {
    await expect(retrieveTextbookContext(admin, {
      scope: {
        gradeId: 12,
        subjectId: "11111111-1111-1111-1111-111111111111",
        editionId: "22222222-2222-4222-8222-222222222222",
        textbookLessonId: "33333333-3333-4333-8333-333333333333",
      },
      query: "tích phân",
      requiredTerms: ["tích", "phân"],
    })).rejects.toMatchObject({ code: "scope_mismatch" });
  });
});
