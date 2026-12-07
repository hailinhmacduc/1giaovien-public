import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { LessonPlanV1 } from "@soanday/ai-contracts";
import { toDocumentModel, type DocHeader, type DocTable } from "../src/export/document-model.js";

// Reuse the ai-contracts fixture (same pattern as normalize.test.ts) rather
// than duplicating a sample lesson plan here.
const __dirname = dirname(fileURLToPath(import.meta.url));
const sample: LessonPlanV1 = JSON.parse(
  readFileSync(join(__dirname, "../../ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8")
);

const header: DocHeader = {
  schoolName: "Trường Tiểu học Kim Đồng",
  teacherName: "Nguyễn Thị Lan",
  subject: sample.metadata.subject,
  grade: sample.metadata.grade,
  title: sample.metadata.title,
  durationMinutes: sample.metadata.durationMinutes,
};

describe("toDocumentModel", () => {
  const model = toDocumentModel(sample, header);

  it("orders sections I → II → III → IV", () => {
    expect(model.sections.map((s) => s.heading)).toEqual([
      "I. Yêu cầu cần đạt",
      "II. Đồ dùng dạy học",
      "III. Tiến trình bài dạy",
      "IV. Đánh giá",
    ]);
  });

  it("includes a header metadata block with the Vietnamese header fields, preserved exactly", () => {
    const joined = model.headerLines.join("\n");
    expect(joined).toContain(header.schoolName!);
    expect(joined).toContain(header.teacherName!);
    expect(joined).toContain(header.subject);
    expect(joined).toContain(header.title);
    expect(joined).toContain(String(header.grade));
    expect(joined).toContain(String(header.durationMinutes));
  });

  it("omits school/teacher lines entirely when not provided", () => {
    const minimal = toDocumentModel(sample, {
      subject: header.subject,
      grade: header.grade,
      title: header.title,
      durationMinutes: header.durationMinutes,
    });
    expect(minimal.headerLines.join("\n")).not.toMatch(/Trường:|Giáo viên:/);
  });

  it("section I (Yêu cầu cần đạt) contains every objective's exact Vietnamese text", () => {
    const section = model.sections[0]!;
    const text = section.blocks
      .filter((b) => b.kind === "paragraph")
      .map((b) => b.text)
      .join("\n");
    for (const objective of sample.objectives) {
      expect(text).toContain(objective.text);
    }
  });

  it("section II (Đồ dùng dạy học) contains preparation.teacher and preparation.students items", () => {
    const section = model.sections[1]!;
    const text = section.blocks
      .filter((b) => b.kind === "paragraph")
      .map((b) => b.text)
      .join("\n");
    for (const item of [...sample.preparation.teacher, ...sample.preparation.students]) {
      expect(text).toContain(item);
    }
  });

  it("section III (Tiến trình bài dạy) has one table per activity with the four required rows", () => {
    const section = model.sections[2]!;
    const tables = section.blocks.filter((b): b is DocTable => b.kind === "table");
    expect(tables.length).toBe(sample.activities.length);

    tables.forEach((table, i) => {
      const activity = sample.activities[i]!;
      const labels = table.rows.map((r) => r.label);
      expect(labels).toEqual([
        "Hoạt động của giáo viên",
        "Hoạt động của học sinh",
        "Sản phẩm",
        "Đánh giá",
      ]);

      const teacherRow = table.rows.find((r) => r.label === "Hoạt động của giáo viên")!;
      for (const action of activity.teacherActions) {
        expect(teacherRow.lines.join("\n")).toContain(action);
      }
      const studentRow = table.rows.find((r) => r.label === "Hoạt động của học sinh")!;
      for (const action of activity.studentActions) {
        expect(studentRow.lines.join("\n")).toContain(action);
      }
      const productRow = table.rows.find((r) => r.label === "Sản phẩm")!;
      for (const product of activity.expectedProducts) {
        expect(productRow.lines.join("\n")).toContain(product);
      }
      const assessmentRow = table.rows.find((r) => r.label === "Đánh giá")!;
      for (const method of activity.assessment.method) {
        expect(assessmentRow.lines.join("\n")).toContain(method);
      }
      for (const evidence of activity.assessment.evidence) {
        expect(assessmentRow.lines.join("\n")).toContain(evidence);
      }
    });

    // The activity title + duration precede its table as a paragraph.
    const firstActivity = sample.activities[0]!;
    const preamble = section.blocks
      .filter((b) => b.kind === "paragraph")
      .map((b) => b.text)
      .join("\n");
    expect(preamble).toContain(firstActivity.title);
    expect(preamble).toContain(String(firstActivity.durationMinutes));
  });

  it("section IV (Đánh giá) contains the top-level assessment.duringLesson and afterLesson items", () => {
    const section = model.sections[3]!;
    const text = section.blocks
      .filter((b) => b.kind === "paragraph")
      .map((b) => b.text)
      .join("\n");
    for (const item of [...sample.assessment.duringLesson, ...sample.assessment.afterLesson]) {
      expect(text).toContain(item);
    }
  });

  it("is deterministic: calling it twice on the same input produces the same structure", () => {
    const again = toDocumentModel(sample, header);
    expect(again).toEqual(model);
  });
});
