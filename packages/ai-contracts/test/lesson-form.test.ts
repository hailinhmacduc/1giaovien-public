import { describe, expect, it } from "vitest";
import {
  buildCustomPlanFillInput,
  cloneLessonFormNodes,
  createCustomPlanFromForm,
  createFakeGateway,
  createRepeatItem,
  materializeLessonFormDraft,
  mergeCustomPlanFill,
  parseLessonFormV1,
  parseLessonPlanCustomV1,
  repairInfoTableDump,
  fillImagePlaceholders,
  renameCustomPlanNodes,
  type LessonFormRepeat,
  type LessonFormV1,
} from "../src/index.js";

function sequentialIds() {
  let n = 0;
  return () => `id${++n}`;
}

const SAMPLE_DRAFT = {
  name: "Mẫu KHBD 5512",
  nodes: [
    { type: "field", label: "Tên bài dạy", bind: "title", multiline: true },
    { type: "field", label: "Thời gian thực hiện", bind: "duration" },
    {
      type: "section",
      title: "I. MỤC TIÊU",
      children: [
        { type: "field", label: "1. Về kiến thức", hint: "Nhận biết tia số" },
        { type: "field", label: "2. Về năng lực" },
      ],
    },
    {
      type: "section",
      title: "III. TIẾN TRÌNH DẠY HỌC",
      children: [
        {
          type: "repeat",
          itemLabel: "Hoạt động",
          itemTitles: ["Hoạt động 1: Khởi động", "Hoạt động 2: Hình thành kiến thức"],
          template: [
            { type: "field", label: "a) Mục tiêu" },
            {
              type: "table",
              label: "d) Tổ chức thực hiện",
              columns: [{ title: "Hoạt động của GV" }, { title: "Hoạt động của HS" }],
            },
          ],
        },
      ],
    },
    { type: "banana", title: "ignored" },
  ],
};

describe("materializeLessonFormDraft", () => {
  it("builds a valid form with ids, repeat items cloned from the template and bindings kept", () => {
    const result = materializeLessonFormDraft(SAMPLE_DRAFT, { fallbackName: "x", newId: sequentialIds() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const form = result.value;
    expect(form.name).toBe("Mẫu KHBD 5512");
    expect(form.nodes).toHaveLength(4);
    const title = form.nodes[0]!;
    expect(title.kind === "field" && title.bind === "title" && title.multiline === false).toBe(true);
    const process = form.nodes[3]!;
    expect(process.kind).toBe("section");
    if (process.kind !== "section") return;
    const repeat = process.children[0] as LessonFormRepeat;
    expect(repeat.kind).toBe("repeat");
    expect(repeat.items.map((item) => item.title)).toEqual(["Hoạt động 1: Khởi động", "Hoạt động 2: Hình thành kiến thức"]);
    expect(repeat.items[0]!.children[0]!.id).not.toBe(repeat.items[1]!.children[0]!.id);
    const table = repeat.items[0]!.children[1]!;
    expect(table.kind === "table" && table.allowAddRows && table.rows.length === 1 && table.rows[0]!.cells.length === 2).toBe(true);
  });

  it("flattens nested repeats and gives an empty heading a place to write", () => {
    const result = materializeLessonFormDraft({
      nodes: [
        { type: "section", title: "Ghi chú", children: [] },
        {
          type: "repeat",
          itemLabel: "Hoạt động",
          itemTitles: ["HĐ 1"],
          template: [{ type: "repeat", itemLabel: "Bước", itemTitles: ["B1"], template: [{ type: "field", label: "Bước" }] }],
        },
      ],
    }, { fallbackName: "giao-an.docx" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.name).toBe("giao-an.docx");
    const [note, repeat] = result.value.nodes;
    expect(note!.kind === "section" && note!.children[0]!.kind === "field").toBe(true);
    expect(repeat!.kind === "repeat" && repeat!.template[0]!.kind === "field").toBe(true);
  });

  it("rejects a draft with nothing to fill", () => {
    const result = materializeLessonFormDraft({ nodes: [{ type: "unknown" }] }, { fallbackName: "x" });
    expect(result.ok).toBe(false);
  });
});

describe("lesson form schema", () => {
  it("rejects duplicate ids and ragged table rows", () => {
    const form: LessonFormV1 = {
      schemaVersion: "lesson-form-v1",
      name: "x",
      nodes: [
        { kind: "field", id: "a", label: "", hint: "", value: "", multiline: true, bind: null },
        {
          kind: "table",
          id: "a",
          label: "",
          columns: [{ id: "c1", title: "A", hint: "" }],
          rows: [{ id: "r1", label: null, cells: ["", ""] }],
          allowAddRows: true,
        },
      ],
    };
    const parsed = parseLessonFormV1(form);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors.join("\n")).toMatch(/duplicate id a/);
    expect(parsed.errors.join("\n")).toMatch(/expected 1 cells, got 2/);
  });
});

describe("custom plan from form + AI fill", () => {
  function buildPlan() {
    const form = materializeLessonFormDraft(SAMPLE_DRAFT, { fallbackName: "x", newId: sequentialIds() });
    if (!form.ok) throw new Error(form.errors.join("; "));
    return createCustomPlanFromForm({
      form: form.value,
      formId: "0f8fad5b-d9cb-469f-a165-70867728950e",
      metadata: { title: "Tia số", grade: 3, subject: "Toán", durationMinutes: 35 },
    });
  }

  it("prefills bound info lines and validates", () => {
    const plan = buildPlan();
    expect(parseLessonPlanCustomV1(plan).ok).toBe(true);
    const [title, duration] = plan.nodes;
    expect(title!.kind === "field" && title!.value).toBe("Tia số");
    expect(duration!.kind === "field" && duration!.value).toBe("35 phút");
  });

  it("merges the fake writer output without changing the tree shape", async () => {
    const plan = buildPlan();
    const gateway = createFakeGateway();
    const raw = await gateway.generateStructured("writer", buildCustomPlanFillInput({ plan, description: "Bài tia số" }), {});
    const merged = mergeCustomPlanFill(plan, raw, sequentialIds());
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.filledRatio).toBe(1);
    expect(JSON.stringify(merged.value.nodes.map((node) => node.id))).toBe(JSON.stringify(plan.nodes.map((node) => node.id)));
    const objectives = merged.value.nodes[2]!;
    expect(objectives.kind === "section" && objectives.children[0]!.kind === "field" && objectives.children[0]!.value.length > 0).toBe(true);
  });

  it("fails when the model leaves most slots empty and ignores unknown ids", () => {
    const plan = buildPlan();
    const merged = mergeCustomPlanFill(plan, { fields: { nope: "x" }, tables: {}, items: {} });
    expect(merged.ok).toBe(false);
    expect(merged.filledRatio).toBe(0);
  });

  it("appends extra rows only for free tables", () => {
    const plan = buildPlan();
    const process = plan.nodes[3]!;
    if (process.kind !== "section") throw new Error("shape");
    const repeat = process.children[0] as LessonFormRepeat;
    const table = repeat.items[0]!.children[1]!;
    const fill = {
      fields: Object.fromEntries(collectIds(plan.nodes, "field").map((id) => [id, "nội dung"])),
      tables: { [table.id]: [["GV 1", "HS 1"], ["GV 2", "HS 2"], ["GV 3"]] },
      items: {},
    };
    const rowIds = sequentialIds();
    const merged = mergeCustomPlanFill(plan, fill, () => `row-${rowIds()}`);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    const mergedProcess = merged.value.nodes[3]!;
    if (mergedProcess.kind !== "section") throw new Error("shape");
    const mergedTable = (mergedProcess.children[0] as LessonFormRepeat).items[0]!.children[1]!;
    expect(mergedTable.kind === "table" && mergedTable.rows.map((row) => row.cells)).toEqual([["GV 1", "HS 1"], ["GV 2", "HS 2"], ["GV 3", ""]]);
  });
});

describe("clone helpers", () => {
  it("createRepeatItem and cloneLessonFormNodes produce fresh ids with empty values", () => {
    const form = materializeLessonFormDraft(SAMPLE_DRAFT, { fallbackName: "x", newId: sequentialIds() });
    if (!form.ok) throw new Error("form");
    const process = form.value.nodes[3]!;
    if (process.kind !== "section") throw new Error("shape");
    const repeat = process.children[0] as LessonFormRepeat;
    const ids = sequentialIds();
    const item = createRepeatItem(repeat, "Hoạt động 3", () => `new-${ids()}`);
    expect(item.children.every((child) => child.id.startsWith("new-"))).toBe(true);
    const copy = cloneLessonFormNodes([{ kind: "field", id: "f", label: "", hint: "", value: "abc", multiline: true, bind: null }], () => "g", true);
    expect(copy[0]).toMatchObject({ id: "g", value: "abc" });
  });
});

function collectIds(nodes: readonly any[], kind: string): string[] {
  const out: string[] = [];
  for (const node of nodes) {
    if (node.kind === kind && !(node.bind && node.value)) out.push(node.id);
    if (node.kind === "section") out.push(...collectIds(node.children, kind));
    if (node.kind === "repeat") for (const item of node.items) out.push(...collectIds(item.children, kind));
  }
  return out;
}

describe("editor assistant contracts", () => {
  async function plan() {
    const { materializeLessonFormDraft: materialize, createCustomPlanFromForm: create } = await import("../src/index.js");
    const form = materialize({ ...SAMPLE_DRAFT, lessonInfo: { subject: "Toán", grade: 6 } }, { fallbackName: "x", newId: sequentialIds() });
    if (!form.ok) throw new Error("form");
    expect(form.value.detected).toMatchObject({ subject: "Toán", grade: 6 });
    return create({ form: form.value, formId: null, metadata: { title: "Tia số", grade: 3, subject: "Toán", durationMinutes: 35 } });
  }

  it("builds a suggestion prompt for one slot and validates field/table answers", async () => {
    const { buildFormSuggestionInput, parseFormSuggestion } = await import("../src/index.js");
    const p = await plan();
    const objectives = p.nodes[2]!;
    if (objectives.kind !== "section") throw new Error("shape");
    const knowledge = objectives.children[0]!;
    const input = buildFormSuggestionInput({ plan: p, nodeId: knowledge.id });
    expect(input?.target).toMatchObject({ kind: "field", label: "1. Về kiến thức", trail: ["I. MỤC TIÊU"] });
    expect(input?.plan).toContain(`[id=${knowledge.id}]`);
    expect(buildFormSuggestionInput({ plan: p, nodeId: "missing" })).toBeNull();
    expect(parseFormSuggestion(p, knowledge.id, { text: "  - HS nhận biết tia số  " })).toMatchObject({ kind: "field", text: "- HS nhận biết tia số" });
    expect(parseFormSuggestion(p, knowledge.id, { text: "" })).toBeNull();

    const process = p.nodes[3]!;
    if (process.kind !== "section") throw new Error("shape");
    const table = (process.children[0] as LessonFormRepeat).items[0]!.children[1]!;
    expect(parseFormSuggestion(p, table.id, { rows: [["GV", "HS", "thừa"], ["", ""], ["GV2"]] })).toMatchObject({ kind: "table", rows: [["GV", "HS"], ["GV2", ""]] });
  });

  it("keeps only known node ids in a review and lists empty slots deterministically", async () => {
    const { parseFormReview, createFakeGateway: fake, buildFormReviewInput } = await import("../src/index.js");
    const p = await plan();
    const raw = { summary: "Ổn", issues: [{ nodeId: "bogus", severity: "fatal", message: "X" }, { nodeId: p.nodes[2]!.id, severity: "error", message: "Mục tiêu chưa đo được", suggestion: "Dùng động từ đo được" }, { message: "" }] };
    const review = parseFormReview(p, raw);
    expect(review.issues.filter((issue) => issue.source === "ai")).toEqual([
      { nodeId: null, severity: "tip", message: "X", suggestion: null, source: "ai" },
      { nodeId: p.nodes[2]!.id, severity: "error", message: "Mục tiêu chưa đo được", suggestion: "Dùng động từ đo được", source: "ai" },
    ]);
    expect(review.issues.filter((issue) => issue.source === "check").length).toBeGreaterThan(0);
    const fakeReview = await fake().generateStructured("planner", buildFormReviewInput(p), {});
    expect(parseFormReview(p, fakeReview).summary).toBeTruthy();
  });
});

describe("plain-text normalization", () => {
  it("strips markdown emphasis and headings from AI text", async () => {
    const { parseFormSuggestion, createCustomPlanFromForm: create, materializeLessonFormDraft: materialize } = await import("../src/index.js");
    const form = materialize(SAMPLE_DRAFT, { fallbackName: "x", newId: sequentialIds() });
    if (!form.ok) throw new Error("form");
    const p = create({ form: form.value, formId: null, metadata: { title: "Tia số", grade: 3, subject: "Toán", durationMinutes: 35 } });
    const section = p.nodes[2]!;
    if (section.kind !== "section") throw new Error("shape");
    expect(parseFormSuggestion(p, section.children[0]!.id, { text: "## Mục tiêu\n**Chuyển giao:** GV __giao__ việc" }))
      .toMatchObject({ text: "Mục tiêu\nChuyển giao: GV giao việc" });
  });
});

describe("content-preserving analysis", () => {
  it("copies sample content verbatim from source ranges, strips repeated labels and fills tables and repeat blocks", async () => {
    const { materializeLessonFormDraft: materialize, createCustomPlanFromForm: create } = await import("../src/index.js");
    const document = [
      { kind: "para" as const, text: "Tên bài dạy: Dãy tỉ số bằng nhau", tag: null },
      { kind: "para" as const, text: "I. MỤC TIÊU", tag: "H1" },
      { kind: "para" as const, text: "1. Về kiến thức:", tag: "B" },
      { kind: "para" as const, text: "- HS phát biểu được tính chất.", tag: null },
      { kind: "para" as const, text: "- HS vận dụng giải toán.", tag: null },
      { kind: "para" as const, text: "Hoạt động 1: Mở đầu", tag: "B" },
      { kind: "para" as const, text: "a) Mục tiêu: Gợi hứng thú.", tag: null },
      { kind: "table" as const, rows: [["Hoạt động của GV", "Hoạt động của HS"], ["Chiếu tranh", "Quan sát\ntrả lời"]] },
      { kind: "para" as const, text: "Hoạt động 2: Hình thành kiến thức", tag: "B" },
      { kind: "para" as const, text: "a) Mục tiêu: Phát hiện tính chất.", tag: null },
    ];
    const draft = {
      name: "KHBD Toán 7",
      lessonInfo: { subject: "Toán", grade: 7, title: "Dãy tỉ số bằng nhau", periods: 2 },
      nodes: [
        { type: "field", label: "Tên bài dạy", bind: "title", source: [0, 0] },
        { type: "section", title: "I. MỤC TIÊU", children: [{ type: "field", label: "1. Về kiến thức", source: [3, 4] }] },
        { type: "repeat", itemLabel: "Hoạt động", items: [
          { title: "Hoạt động 1: Mở đầu", nodes: [
            { type: "field", label: "a) Mục tiêu", source: [6, 6] },
            { type: "table", columns: [{ title: "Hoạt động của GV" }, { title: "Hoạt động của HS" }], source: 7, headerRows: 1 },
          ] },
          { title: "Hoạt động 2: Hình thành kiến thức", nodes: [{ type: "field", label: "a) Mục tiêu", source: [9, 9] }] },
        ] },
      ],
    };
    const form = materialize(draft, { fallbackName: "x", newId: sequentialIds(), document });
    expect(form.ok).toBe(true);
    if (!form.ok) return;
    expect(form.value.detected).toEqual({ subject: "Toán", grade: 7, title: "Dãy tỉ số bằng nhau", periods: 2 });
    const [title, objectives, repeat] = form.value.nodes;
    expect(title!.kind === "field" && title!.value).toBe("Dãy tỉ số bằng nhau");
    expect(objectives!.kind === "section" && (objectives!.children[0] as { value: string }).value).toBe("- HS phát biểu được tính chất.\n- HS vận dụng giải toán.");
    if (!repeat || repeat.kind !== "repeat") throw new Error("shape");
    expect(repeat.items.map((item) => (item.children[0] as { value: string }).value)).toEqual(["Gợi hứng thú.", "Phát hiện tính chất."]);
    const table = repeat.items[0]!.children[1]!;
    expect(table.kind === "table" && table.rows.map((row) => row.cells)).toEqual([["Chiếu tranh", "Quan sát\ntrả lời"]]);
    expect(repeat.template.every((node) => node.kind !== "field" || node.value === "")).toBe(true);

    const plan = create({ form: form.value, formId: null, metadata: { title: "Dãy tỉ số bằng nhau", grade: 7, subject: "Toán", durationMinutes: 90 }, keepValues: true });
    const planRepeat = plan.nodes[2]!;
    expect(planRepeat.kind === "repeat" && (planRepeat.items[1]!.children[0] as { value: string }).value).toBe("Phát hiện tính chất.");
    const blank = create({ form: form.value, formId: null, metadata: { title: "Bài khác", grade: 7, subject: "Toán", durationMinutes: 45 } });
    expect(blank.nodes[0]!.kind === "field" && (blank.nodes[0] as { value: string }).value).toBe("Bài khác");
  });
});

describe("repairInfoTableDump", () => {
  const dump = "Lớp | 7 | Tên bài học | Bài mẫu | Môn học | Toán\nGV | Cô A | Tuần học | 15 | Năm học | 2025-2026";
  const field = (id: string, label: string, bind: "title" | "subject" | "grade" | "teacher") =>
    ({ kind: "field" as const, id, label, hint: "", multiline: false, bind, value: dump });

  it("thay dãy ô gắn nhãn cùng chép nguyên bảng bằng đúng một bảng thông tin", () => {
    const nodes = repairInfoTableDump([
      field("f1", "Tên bài học", "title"),
      field("f2", "Môn học", "subject"),
      field("f3", "Lớp", "grade"),
      field("f4", "Giáo viên", "teacher"),
      { kind: "section", id: "s1", title: "I. THÔNG TIN CHUNG", children: [] },
    ]);
    expect(nodes.map((node) => node.kind)).toEqual(["table", "section"]);
    const table = nodes[0]!;
    if (table.kind !== "table") throw new Error("phải là bảng");
    expect(table.rows.map((row) => row.cells)).toEqual([
      ["Lớp", "7", "Tên bài học", "Bài mẫu", "Môn học", "Toán"],
      ["GV", "Cô A", "Tuần học", "15", "Năm học", "2025-2026"],
    ]);
    // Số ô mỗi hàng phải bằng số cột, không thì schema giáo án từ chối lưu.
    expect(table.rows.every((row) => row.cells.length === table.columns.length)).toBe(true);
  });

  it("bảng bị dồn thành một dòng thì tách nhãn dính và xếp lại ba cặp mỗi dòng", () => {
    const dump = "Lớp | 7 | Tên bài học | Bài 21 | Môn học | Toán THCS GV | Lê Gia Thao | Tuần học | 15 | Năm học | 2025-2026";
    const [table] = repairInfoTableDump([
      { kind: "field", id: "a", label: "Tên bài học", hint: "", multiline: false, bind: "title", value: dump },
      { kind: "field", id: "b", label: "Môn học", hint: "", multiline: false, bind: "subject", value: dump },
    ]);
    expect(table!.kind === "table" && table!.rows.map((row) => row.cells)).toEqual([
      ["Lớp", "7", "Tên bài học", "Bài 21", "Môn học", "Toán THCS"],
      ["GV", "Lê Gia Thao", "Tuần học", "15", "Năm học", "2025-2026"],
    ]);
  });

  it("không đụng tới ô gắn nhãn có giá trị bình thường", () => {
    const nodes = [
      { kind: "field" as const, id: "a", label: "Tên bài học", hint: "", multiline: false, bind: "title" as const, value: "Bài 21" },
      { kind: "field" as const, id: "b", label: "Môn học", hint: "", multiline: false, bind: "subject" as const, value: "Toán" },
    ];
    expect(repairInfoTableDump(nodes)).toEqual(nodes);
  });

  it("giáo án tạo theo kiểu giữ nội dung ra bảng hợp lệ, lưu được", () => {
    const plan = createCustomPlanFromForm({
      form: { schemaVersion: "lesson-form-v1", name: "Mẫu", nodes: [field("f1", "Tên bài học", "title"), field("f2", "Môn học", "subject")] },
      formId: null,
      keepValues: true,
      metadata: { title: "Bài mẫu", grade: 7, subject: "Toán", durationMinutes: 45 },
    });
    expect(plan.nodes[0]!.kind).toBe("table");
    expect(parseLessonPlanCustomV1(plan).ok).toBe(true);
  });
});

describe("fillImagePlaceholders", () => {
  const nodes = [
    { kind: "field" as const, id: "a", label: "", hint: "", multiline: true, bind: null, value: "Bài toán [hình]" },
    { kind: "table" as const, id: "t", label: "", allowAddRows: true, columns: [{ id: "c", title: "", hint: "" }], rows: [{ id: "r", label: null, cells: ["Làm bài: [hình]"] }] },
  ];

  it("thay lần lượt từng [hình] bằng dấu có tên tệp", () => {
    const filled = fillImagePlaceholders(nodes, ["[hình:image1.jpeg:157x153]", ""]);
    expect(filled?.[0]).toMatchObject({ value: "Bài toán [hình:image1.jpeg:157x153]" });
    expect(filled?.[1]).toMatchObject({ rows: [{ cells: ["Làm bài: "] }] });
  });

  it("không vá khi số hình lệch với file gốc", () => {
    expect(fillImagePlaceholders(nodes, ["[hình:image1.jpeg:157x153]"])).toBeNull();
  });
});

describe("renameCustomPlanNodes", () => {
  it("đổi ô tên bài và ô bảng thông tin đang ghi tên cũ, giữ nguyên chữ giáo viên tự viết", () => {
    const nodes = [
      { kind: "field" as const, id: "t", label: "Tên bài", hint: "", multiline: false, bind: "title" as const, value: "Bài 21" },
      { kind: "field" as const, id: "n", label: "Ghi chú", hint: "", multiline: true, bind: null, value: "Bài 21" },
      { kind: "table" as const, id: "i", label: "", allowAddRows: false, columns: [{ id: "c0", title: "", hint: "" }, { id: "c1", title: "", hint: "" }], rows: [{ id: "r", label: null, cells: ["Tên bài học", "Bài 21"] }] },
    ];
    const renamed = renameCustomPlanNodes(nodes, "Bài 21", "Bài 22");
    expect(renamed[0]).toMatchObject({ value: "Bài 22" });
    expect(renamed[1]).toMatchObject({ value: "Bài 21" });
    expect(renamed[2]).toMatchObject({ rows: [{ cells: ["Tên bài học", "Bài 22"] }] });
  });
});
