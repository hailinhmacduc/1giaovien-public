import { describe, it, expect } from "vitest";
import type { LessonPlanV2 } from "@soanday/ai-contracts";
import {
  toDocumentModelV2,
  toDocumentModelForVersion,
  toDocumentModel,
  type DocHeader,
  type DocTable,
  type DocSubheading,
} from "../src/export/document-model.js";

// Inline fixture (mirrors the `valid` sample in
// packages/ai-contracts/test/lesson-plan-v2.test.ts) rather than a shared
// JSON fixture file, since ai-contracts doesn't have one for v2 yet.
const sample: LessonPlanV2 = {
  schemaVersion: "lesson-plan-v2",
  metadata: { title: "Phương trình đường thẳng", grade: 12, subject: "Toán", durationMinutes: 90 },
  objectives: {
    knowledge: ["Nêu được khái niệm vectơ chỉ phương.", "Viết được phương trình tham số của đường thẳng."],
    competencies: {
      general: [{ name: "Tự chủ và tự học", text: "Chủ động ôn lại kiến thức nền." }],
      specific: [{ name: "Tư duy và lập luận toán học", text: "Lập luận các bước viết phương trình." }],
    },
    qualities: [{ name: "Chăm chỉ", text: "Kiên trì hoàn thành bài tập." }],
  },
  materials: { teacher: ["SGK, máy chiếu"], students: ["SGK, vở ghi"] },
  activities: [
    {
      id: "a1",
      title: "Hoạt động 1: Khởi động",
      phase: "khoi_dong",
      durationMinutes: 5,
      objective: ["Gợi động cơ học tập."],
      content: ["Tình huống thực tiễn về đường thẳng."],
      product: ["HS nêu được nhu cầu biểu diễn đường thẳng."],
      organization: {
        transfer: ["GV nêu tình huống."],
        perform: ["HS suy nghĩ cá nhân."],
        report: ["HS phát biểu."],
        conclude: ["GV dẫn vào bài."],
      },
      sourceRefs: [],
    },
    {
      id: "a2",
      title: "Hoạt động 2: Hình thành kiến thức",
      phase: "hinh_thanh",
      durationMinutes: 20,
      objective: ["Nêu được khái niệm vectơ chỉ phương."],
      content: ["Định nghĩa vectơ chỉ phương và phương trình tham số."],
      product: ["HS phát biểu được định nghĩa."],
      organization: {
        transfer: ["GV chuyển giao nhiệm vụ đọc SGK."],
        perform: ["HS thực hiện theo nhóm."],
        report: ["Đại diện nhóm báo cáo."],
        conclude: ["GV kết luận và chuẩn hoá kiến thức."],
      },
      sourceRefs: ["src-1"],
    },
  ],
  citations: [],
  assumptions: [],
};

const header: DocHeader = {
  schoolName: "Trường THPT Chu Văn An",
  teacherName: "Nguyễn Thị Lan",
  subject: sample.metadata.subject,
  grade: sample.metadata.grade,
  title: sample.metadata.title,
  durationMinutes: sample.metadata.durationMinutes,
};

describe("toDocumentModelV2", () => {
  const model = toDocumentModelV2(sample, header);

  it("orders sections I → II → III (5512 headings)", () => {
    expect(model.sections.map((s) => s.heading)).toEqual([
      "I. MỤC TIÊU",
      "II. THIẾT BỊ DẠY HỌC VÀ HỌC LIỆU",
      "III. TIẾN TRÌNH DẠY HỌC",
    ]);
  });

  it("section I contains the three objective subheadings in order", () => {
    const section = model.sections[0]!;
    const subheadings = section.blocks
      .filter((b): b is DocSubheading => b.kind === "subheading")
      .map((b) => b.text);
    expect(subheadings).toEqual(["1. Về kiến thức", "2. Về năng lực", "3. Về phẩm chất"]);
  });

  it("section I contains every knowledge/competency/quality text", () => {
    const section = model.sections[0]!;
    const text = JSON.stringify(section.blocks);
    for (const k of sample.objectives.knowledge) expect(text).toContain(k);
    for (const c of [...sample.objectives.competencies.general, ...sample.objectives.competencies.specific]) {
      expect(text).toContain(c.text);
    }
    for (const q of sample.objectives.qualities) expect(text).toContain(q.text);
  });

  it("section I labels 'Năng lực chung' and 'Năng lực đặc thù' separately, each with its own items", () => {
    const section = model.sections[0]!;
    const paragraphs = section.blocks.filter((b) => b.kind === "paragraph").map((b) => (b as { text: string }).text);
    expect(paragraphs).toContain("Năng lực chung:");
    expect(paragraphs).toContain("Năng lực đặc thù:");

    const generalIndex = section.blocks.findIndex((b) => b.kind === "paragraph" && (b as { text: string }).text === "Năng lực chung:");
    const generalList = section.blocks[generalIndex + 1] as { kind: "list"; items: string[] };
    expect(generalList.kind).toBe("list");
    const generalItem = sample.objectives.competencies.general[0]!;
    expect(generalList.items.some((i) => i.includes(generalItem.name) && i.includes(generalItem.text))).toBe(true);

    const specificIndex = section.blocks.findIndex((b) => b.kind === "paragraph" && (b as { text: string }).text === "Năng lực đặc thù:");
    const specificList = section.blocks[specificIndex + 1] as { kind: "list"; items: string[] };
    expect(specificList.kind).toBe("list");
    const specificItem = sample.objectives.competencies.specific[0]!;
    expect(specificList.items.some((i) => i.includes(specificItem.name) && i.includes(specificItem.text))).toBe(true);
  });

  it("section II contains materials.teacher and materials.students items", () => {
    const section = model.sections[1]!;
    const text = JSON.stringify(section.blocks);
    for (const item of [...sample.materials.teacher, ...sample.materials.students]) {
      expect(text).toContain(item);
    }
  });

  it("section III emits a subheading + a 4-row table per activity", () => {
    const section = model.sections[2]!;
    const subheadings = section.blocks
      .filter((b): b is DocSubheading => b.kind === "subheading")
      .map((b) => b.text);
    expect(subheadings).toEqual(sample.activities.map((a) => a.title));

    const tables = section.blocks.filter((b): b is DocTable => b.kind === "table");
    expect(tables.length).toBe(sample.activities.length);

    tables.forEach((table, i) => {
      const activity = sample.activities[i]!;
      expect(table.rows.map((r) => r.label)).toEqual([
        "a) Mục tiêu",
        "b) Nội dung",
        "c) Sản phẩm",
        "d) Tổ chức thực hiện",
      ]);

      const objRow = table.rows.find((r) => r.label === "a) Mục tiêu")!;
      for (const o of activity.objective) expect(objRow.lines.join("\n")).toContain(o);

      const contentRow = table.rows.find((r) => r.label === "b) Nội dung")!;
      for (const c of activity.content) expect(contentRow.lines.join("\n")).toContain(c);

      const productRow = table.rows.find((r) => r.label === "c) Sản phẩm")!;
      for (const p of activity.product) expect(productRow.lines.join("\n")).toContain(p);

      const orgRow = table.rows.find((r) => r.label === "d) Tổ chức thực hiện")!;
      const orgText = orgRow.lines.join("\n");
      expect(orgText).toContain(`Chuyển giao nhiệm vụ:`);
      expect(orgText).toContain(`Thực hiện nhiệm vụ:`);
      expect(orgText).toContain(`Báo cáo, thảo luận:`);
      expect(orgText).toContain(`Kết luận, nhận định:`);
      for (const t of activity.organization.transfer) {
        expect(orgRow.lines.some((l) => l.startsWith("Chuyển giao nhiệm vụ:") && l.includes(t))).toBe(true);
      }
      for (const p of activity.organization.perform) {
        expect(orgRow.lines.some((l) => l.startsWith("Thực hiện nhiệm vụ:") && l.includes(p))).toBe(true);
      }
      for (const r of activity.organization.report) {
        expect(orgRow.lines.some((l) => l.startsWith("Báo cáo, thảo luận:") && l.includes(r))).toBe(true);
      }
      for (const c of activity.organization.conclude) {
        expect(orgRow.lines.some((l) => l.startsWith("Kết luận, nhận định:") && l.includes(c))).toBe(true);
      }
    });
  });

  it("includes header metadata lines, same as v1", () => {
    const joined = model.headerLines.join("\n");
    expect(joined).toContain(header.schoolName!);
    expect(joined).toContain(header.title);
  });

  it("is deterministic", () => {
    expect(toDocumentModelV2(sample, header)).toEqual(model);
  });
});

describe("toDocumentModelForVersion", () => {
  it("dispatches lesson-plan-v2 to the v2 mapping", () => {
    const dispatched = toDocumentModelForVersion(sample, header);
    expect(dispatched).toEqual(toDocumentModelV2(sample, header));
  });

  it("dispatches a v1 plan to the v1 mapping", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const { dirname, join } = await import("node:path");
    const __dirname = dirname(fileURLToPath(import.meta.url));
    const v1Sample = JSON.parse(
      readFileSync(join(__dirname, "../../ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8")
    );
    const v1Header: DocHeader = {
      subject: v1Sample.metadata.subject,
      grade: v1Sample.metadata.grade,
      title: v1Sample.metadata.title,
      durationMinutes: v1Sample.metadata.durationMinutes,
    };
    expect(toDocumentModelForVersion(v1Sample, v1Header)).toEqual(toDocumentModel(v1Sample, v1Header));
  });
});

describe("toDocumentModelCustom (teacher sample form)", () => {
  it("keeps form order, renders info lines inline, tables as grids and repeat items as subheadings", async () => {
    const { toDocumentModelForVersion } = await import("../src/export/document-model.js");
    const model = toDocumentModelForVersion({
      schemaVersion: "lesson-plan-custom-v1",
      metadata: { title: "Tia số", grade: 3, subject: "Toán", durationMinutes: 35 },
      form: { id: null, name: "Mẫu" },
      nodes: [
        { kind: "field", id: "t", label: "Tên bài dạy", hint: "", value: "Tia số", multiline: false, bind: "title" },
        { kind: "section", id: "s1", title: "I. MỤC TIÊU", children: [
          { kind: "field", id: "k", label: "1. Kiến thức", hint: "", value: "Dòng 1\nDòng 2", multiline: true, bind: null },
        ] },
        { kind: "section", id: "s3", title: "III. TIẾN TRÌNH", children: [
          { kind: "repeat", id: "r", label: "", itemLabel: "Hoạt động", template: [], items: [
            { id: "i1", title: "Hoạt động 1: Khởi động", children: [
              { kind: "table", id: "tb", label: "", columns: [{ id: "c1", title: "GV", hint: "" }, { id: "c2", title: "HS", hint: "" }],
                rows: [{ id: "r1", label: null, cells: ["Giao việc", "Làm bài"] }], allowAddRows: true },
            ] },
          ] },
        ] },
      ],
    }, { subject: "Toán", grade: 3, title: "Tia số", durationMinutes: 35 });
    expect(model.headerLines).toEqual([]);
    expect(model.sections.map((section) => section.heading)).toEqual(["", "I. MỤC TIÊU", "III. TIẾN TRÌNH"]);
    expect(model.sections[0]!.blocks).toEqual([{ kind: "paragraph", text: "Tên bài dạy: Tia số" }]);
    expect(model.sections[1]!.blocks).toEqual([
      { kind: "paragraph", text: "1. Kiến thức", bold: true },
      { kind: "paragraph", text: "Dòng 1" },
      { kind: "paragraph", text: "Dòng 2" },
    ]);
    expect(model.sections[2]!.blocks).toEqual([
      { kind: "subheading", text: "Hoạt động 1: Khởi động" },
      { kind: "grid", header: ["GV", "HS"], rows: [["Giao việc", "Làm bài"]] },
    ]);
  });
});
