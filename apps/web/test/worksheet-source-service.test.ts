import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServiceSupabase: vi.fn(),
  resolveGroundingPack: vi.fn(),
}));

vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("@soanday/db", () => ({ resolveGroundingPack: mocks.resolveGroundingPack }));

import { resolveWorksheetSourceForSettings } from "../lib/worksheets/worksheet-service.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const SUBJECT_ID = "33333333-3333-4333-8333-333333333333";
const EDITION_ID = "44444444-4444-4444-8444-444444444444";
const LESSON_ID = "55555555-5555-4555-8555-555555555555";
const DOCUMENT_ID = "66666666-6666-4666-8666-666666666666";

const common = {
  lessonPlanVersionId: null,
  worksheetType: "PRACTICE" as const,
  targetMinutes: 15,
  questionRange: { min: 2, max: 4 },
  difficulty: "STANDARD" as const,
  variantMode: "SINGLE" as const,
  includeTeacherAnswer: true,
};

function queryResult(data: unknown) {
  const chain: any = {};
  chain.select = vi.fn(() => chain);
  chain.eq = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.order = vi.fn(() => chain);
  chain.maybeSingle = vi.fn(async () => ({ data, error: null }));
  return chain;
}

function dbFor(source: "TEXTBOOK" | "MATERIAL" | "FREE_TEXT") {
  return {
    from: vi.fn((table: string) => {
      if (table === "organization_members") return queryResult({ organization_id: ORG_ID });
      if (source === "MATERIAL" && table === "source_documents") return queryResult({
        id: DOCUMENT_ID,
        organization_id: ORG_ID,
        filename: "tai-lieu.pdf",
        status: "ready",
        grade_id: 7,
        subject_id: SUBJECT_ID,
        extracted_text: "Nội dung tài liệu dùng để tạo phiếu học tập.",
      });
      if (source === "MATERIAL" && table === "subjects") return queryResult({ name_vi: "Toán" });
      throw new Error(`unexpected table ${table}`);
    }),
  } as any;
}

beforeEach(() => {
  mocks.createServiceSupabase.mockReset();
  mocks.resolveGroundingPack.mockReset();
});

describe("worksheet source resolution", () => {
  it("freezes a reviewed SGK grounding pack as a textbook source", async () => {
    const db = dbFor("TEXTBOOK");
    mocks.createServiceSupabase.mockReturnValue({});
    mocks.resolveGroundingPack.mockResolvedValue({
      textbookLabel: "Toán 12 · Kết nối tri thức",
      lessonTitle: "Đường tiệm cận",
      evidence: [{ ref: "T1", pageStart: 42, pageEnd: 43, text: "Nội dung SGK", kind: "text" }],
    });
    const resolved = await resolveWorksheetSourceForSettings(db, USER_ID, {
      ...common,
      sourceType: "TEXTBOOK",
      textbookScope: { gradeId: 12, subjectId: SUBJECT_ID, editionId: EDITION_ID, textbookLessonId: LESSON_ID },
    });
    expect(resolved.source).toMatchObject({ sourceType: "TEXTBOOK", title: "Đường tiệm cận", lessonPlanVersionId: `TEXTBOOK:${LESSON_ID}` });
    expect(resolved.sourceSnapshot.sourceType).toBe("TEXTBOOK");
    expect(mocks.resolveGroundingPack).toHaveBeenCalledOnce();
  });

  it("rejects uploaded materials because the library is storage-only", async () => {
    await expect(resolveWorksheetSourceForSettings(dbFor("MATERIAL"), USER_ID, {
      ...common,
      sourceType: "MATERIAL",
      sourceDocumentId: DOCUMENT_ID,
    })).rejects.toMatchObject({ code: "source_invalid" });
  });

  it("creates a deterministic identity for a teacher free description", async () => {
    const settings = {
      ...common,
      sourceType: "FREE_TEXT" as const,
      freeTitle: "Đường tiệm cận",
      freeGrade: 12,
      freeSubject: "Toán",
      freeText: "Học sinh nhận biết và tính tiệm cận ngang, tiệm cận đứng của đồ thị hàm số.",
    };
    const first = await resolveWorksheetSourceForSettings(dbFor("FREE_TEXT"), USER_ID, settings);
    const second = await resolveWorksheetSourceForSettings(dbFor("FREE_TEXT"), USER_ID, settings);
    expect(first.source.lessonPlanVersionId).toMatch(/^FREE_TEXT:[a-f0-9]{24}$/u);
    expect(first.source.lessonPlanVersionId).toBe(second.source.lessonPlanVersionId);
    expect(first.sourceSnapshot.sourceType).toBe("FREE_TEXT");
  });
});
