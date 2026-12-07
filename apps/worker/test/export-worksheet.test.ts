import { describe, expect, it } from "vitest";
import { exportWorksheet, projectWorksheetForExport } from "../src/jobs/export-worksheet.js";

const document = {
  version: "1.0" as const,
  metadata: { title: "Phân số", subject: "Toán", grade: 4, worksheet_type: "PRACTICE" as const, target_minutes: 15, variant: null },
  sections: [{ id: "s1", title: "Luyện tập", purpose: "Củng cố", questions: [{ id: "q1", type: "short_answer" as const, prompt: "Tính", answer: "1/2", explanation: "Chia tử cho mẫu", difficulty: "APPLY" as const, estimated_seconds: 30, learning_outcome_ids: ["LO-1"], points: 1, source_refs: [] }] }],
  layout: { paper: "A4" as const, target_pages: 1, student_name_field: true, class_field: true, show_vietnamese_ornament: true },
};

function mockDb() {
  const calls = new Map<string, number>();
  const updates: Array<{ table: string; value: Record<string, unknown> }> = [];
  const uploads: Array<{ path: string; body: Buffer }> = [];
  const db: any = {
    updates,
    uploads,
    from(table: string) {
      const call = (calls.get(table) ?? 0) + 1;
      calls.set(table, call);
      const chain: any = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.update = (value: Record<string, unknown>) => { updates.push({ table, value }); return chain; };
      chain.maybeSingle = async () => {
        if (table === "worksheet_exports") {
          if (call === 1) return { data: { id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", worksheet_id: "66666666-6666-4666-8666-666666666666", revision_id: "77777777-7777-4777-8777-777777777777", view: "STUDENT", status: "QUEUED" }, error: null };
          return { data: { id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }, error: null };
        }
        if (table === "worksheets") return { data: { organization_id: "55555555-5555-4555-8555-555555555555" }, error: null };
        if (table === "worksheet_revisions") return { data: { id: "77777777-7777-4777-8777-777777777777", worksheet_id: "66666666-6666-4666-8666-666666666666", document }, error: null };
        return { data: null, error: null };
      };
      return chain;
    },
    storage: {
      getBucket: async () => ({ data: { public: false }, error: null }),
      createBucket: async () => ({ data: null, error: null }),
      from: () => ({ upload: async (path: string, body: Buffer) => { uploads.push({ path, body }); return { data: { path }, error: null }; } }),
    },
  };
  return db;
}

describe("worksheet export worker", () => {
  it("keeps answers out of student projections and uses a private scoped path", async () => {
    const student = projectWorksheetForExport(document, "STUDENT");
    const teacher = projectWorksheetForExport(document, "TEACHER");
    expect(student.sections[0]!.questions[0]).not.toHaveProperty("answer");
    expect(teacher.sections[0]!.questions[0]).toHaveProperty("answer", "1/2");

    const db = mockDb();
    await exportWorksheet({ exportId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", worksheetId: "66666666-6666-4666-8666-666666666666", revisionId: "77777777-7777-4777-8777-777777777777", view: "STUDENT" }, { db });
    expect(db.uploads[0].path).toBe("55555555-5555-4555-8555-555555555555/66666666-6666-4666-8666-666666666666/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/student.docx");
    expect(db.updates).toContainEqual({ table: "worksheet_exports", value: { status: "READY", storage_path: db.uploads[0].path, error_code: null } });
  });
});
