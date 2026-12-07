import { z } from "zod";

/**
 * "Soạn theo form giáo án mẫu" — a teacher uploads their own sample giáo án and
 * the system rebuilds its STRUCTURE (sections, labelled fields, tables, repeated
 * activity blocks) as an editable tree. The same node tree is used twice:
 *
 * - `lesson-form-v1`: the reusable skeleton saved in "Form của tôi"
 *   (`lesson_forms.structure`). Values are empty; hints carry a short summary
 *   of what the sample wrote there.
 * - `lesson-plan-custom-v1`: a lesson plan authored on that skeleton. It embeds
 *   a full COPY of the tree, so editing or deleting the form later never
 *   changes a lesson that was already written with it.
 *
 * This module must stay free of Node built-ins: the web editor imports its
 * runtime helpers directly (`@soanday/ai-contracts/src/lesson-form.js`).
 */

export const LESSON_FORM_SCHEMA_VERSION = "lesson-form-v1" as const;
export const LESSON_PLAN_CUSTOM_SCHEMA_VERSION = "lesson-plan-custom-v1" as const;

export const LESSON_FORM_LIMITS = Object.freeze({
  nodes: 600,
  depth: 6,
  columns: 8,
  rows: 60,
  items: 20,
  titleChars: 300,
  hintChars: 1_000,
  valueChars: 20_000,
  cellChars: 8_000,
  nameChars: 120,
});

export const LESSON_FORM_BINDINGS = ["title", "subject", "grade", "duration", "teacher", "school"] as const;
export type LessonFormBinding = (typeof LESSON_FORM_BINDINGS)[number];

export interface LessonFormField {
  kind: "field";
  id: string;
  label: string;
  hint: string;
  value: string;
  multiline: boolean;
  bind: LessonFormBinding | null;
}

export interface LessonFormTableColumn {
  id: string;
  title: string;
  hint: string;
}

export interface LessonFormTableRow {
  id: string;
  /** Fixed row header taken from the sample (first column), or null for a free row. */
  label: string | null;
  cells: string[];
}

export interface LessonFormTable {
  kind: "table";
  id: string;
  label: string;
  columns: LessonFormTableColumn[];
  rows: LessonFormTableRow[];
  allowAddRows: boolean;
}

export interface LessonFormSection {
  kind: "section";
  id: string;
  title: string;
  children: LessonFormNode[];
}

export interface LessonFormRepeatItem {
  id: string;
  title: string;
  children: LessonFormNode[];
}

/** A block the sample repeats with the same inner shape, e.g. "Hoạt động 1..4". */
export interface LessonFormRepeat {
  kind: "repeat";
  id: string;
  label: string;
  itemLabel: string;
  template: LessonFormNode[];
  items: LessonFormRepeatItem[];
}

export type LessonFormNode = LessonFormSection | LessonFormField | LessonFormTable | LessonFormRepeat;

/** Lesson info read from the sample itself ("Môn học: Toán", "Lớp: 6"), used to prefill a new lesson. */
export interface LessonFormDetectedInfo {
  subject: string | null;
  grade: number | null;
  /** Lesson title of the sample ("Tên bài dạy: …" / "BÀI 21. …"). */
  title?: string | null;
  /** Number of tiết stated by the sample ("Thời gian thực hiện: 2 tiết"). */
  periods?: number | null;
}

export interface LessonFormV1 {
  schemaVersion: typeof LESSON_FORM_SCHEMA_VERSION;
  name: string;
  nodes: LessonFormNode[];
  detected?: LessonFormDetectedInfo;
}

export interface LessonPlanCustomV1 {
  schemaVersion: typeof LESSON_PLAN_CUSTOM_SCHEMA_VERSION;
  metadata: {
    title: string;
    grade: number;
    subject: string;
    durationMinutes: number;
    educationLevel?: "primary" | "lower_secondary" | "upper_secondary";
  };
  form: { id: string | null; name: string };
  nodes: LessonFormNode[];
}

const idSchema = z.string().min(1).max(80);
const titleSchema = z.string().max(LESSON_FORM_LIMITS.titleChars);
const hintSchema = z.string().max(LESSON_FORM_LIMITS.hintChars);

const nodeSchema: z.ZodType<LessonFormNode> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("section"),
      id: idSchema,
      title: titleSchema.min(1),
      children: z.array(nodeSchema),
    }).strict(),
    z.object({
      kind: z.literal("field"),
      id: idSchema,
      label: titleSchema,
      hint: hintSchema,
      value: z.string().max(LESSON_FORM_LIMITS.valueChars),
      multiline: z.boolean(),
      bind: z.enum(LESSON_FORM_BINDINGS).nullable(),
    }).strict(),
    z.object({
      kind: z.literal("table"),
      id: idSchema,
      label: titleSchema,
      columns: z.array(z.object({ id: idSchema, title: titleSchema, hint: hintSchema }).strict())
        .min(1)
        .max(LESSON_FORM_LIMITS.columns),
      rows: z.array(z.object({
        id: idSchema,
        label: titleSchema.nullable(),
        cells: z.array(z.string().max(LESSON_FORM_LIMITS.cellChars)),
      }).strict()).max(LESSON_FORM_LIMITS.rows),
      allowAddRows: z.boolean(),
    }).strict(),
    z.object({
      kind: z.literal("repeat"),
      id: idSchema,
      label: titleSchema,
      itemLabel: titleSchema.min(1),
      template: z.array(nodeSchema),
      items: z.array(z.object({ id: idSchema, title: titleSchema, children: z.array(nodeSchema) }).strict())
        .max(LESSON_FORM_LIMITS.items),
    }).strict(),
  ]) as unknown as z.ZodType<LessonFormNode>,
);

/** Structural rules zod cannot express per-node: unique ids, cell counts, depth, size, no nested repeat. */
export function lessonFormTreeErrors(nodes: readonly LessonFormNode[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  let count = 0;
  let hasContentSlot = false;

  const seen = (id: string, path: string) => {
    if (ids.has(id)) errors.push(`${path}: duplicate id ${id}`);
    ids.add(id);
  };

  const walk = (list: readonly LessonFormNode[], depth: number, insideRepeat: boolean, path: string) => {
    if (depth > LESSON_FORM_LIMITS.depth) {
      errors.push(`${path}: depth exceeds ${LESSON_FORM_LIMITS.depth}`);
      return;
    }
    list.forEach((node, index) => {
      const here = `${path}/${index}`;
      count += 1;
      seen(node.id, here);
      if (node.kind === "section") {
        walk(node.children, depth + 1, insideRepeat, `${here}/children`);
      } else if (node.kind === "field") {
        hasContentSlot = true;
      } else if (node.kind === "table") {
        hasContentSlot = true;
        node.columns.forEach((column) => seen(column.id, `${here}/columns`));
        node.rows.forEach((row, rowIndex) => {
          seen(row.id, `${here}/rows/${rowIndex}`);
          if (row.cells.length !== node.columns.length) {
            errors.push(`${here}/rows/${rowIndex}: expected ${node.columns.length} cells, got ${row.cells.length}`);
          }
        });
      } else {
        if (insideRepeat) errors.push(`${here}: repeat cannot be nested inside another repeat`);
        walk(node.template, depth + 1, true, `${here}/template`);
        node.items.forEach((item, itemIndex) => {
          count += 1;
          seen(item.id, `${here}/items/${itemIndex}`);
          walk(item.children, depth + 1, true, `${here}/items/${itemIndex}/children`);
        });
      }
    });
  };

  walk(nodes, 1, false, "nodes");
  if (count > LESSON_FORM_LIMITS.nodes) errors.push(`nodes: more than ${LESSON_FORM_LIMITS.nodes} nodes`);
  if (!hasContentSlot) errors.push("nodes: form has no field or table to fill");
  return errors;
}

const treeRefinement = (value: { nodes: LessonFormNode[] }, ctx: z.RefinementCtx) => {
  for (const message of lessonFormTreeErrors(value.nodes)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  }
};

const detectedInfoSchema = z.object({
  subject: z.string().max(LESSON_FORM_LIMITS.nameChars).nullable(),
  grade: z.number().int().min(1).max(12).nullable(),
  title: z.string().max(LESSON_FORM_LIMITS.titleChars).nullable().optional(),
  periods: z.number().int().min(1).max(20).nullable().optional(),
}).strict();

export const lessonFormV1Schema = z.object({
  schemaVersion: z.literal(LESSON_FORM_SCHEMA_VERSION),
  name: z.string().min(1).max(LESSON_FORM_LIMITS.nameChars),
  nodes: z.array(nodeSchema).min(1),
  detected: detectedInfoSchema.optional(),
}).strict().superRefine(treeRefinement) as unknown as z.ZodType<LessonFormV1>;

export const lessonPlanCustomV1Schema = z.object({
  schemaVersion: z.literal(LESSON_PLAN_CUSTOM_SCHEMA_VERSION),
  metadata: z.object({
    title: z.string().min(1),
    grade: z.number().int().min(1).max(12),
    subject: z.string().min(1),
    durationMinutes: z.number().int().min(1).max(600),
    educationLevel: z.enum(["primary", "lower_secondary", "upper_secondary"]).optional(),
  }).strict(),
  form: z.object({ id: z.string().uuid().nullable(), name: z.string().min(1).max(LESSON_FORM_LIMITS.nameChars) }).strict(),
  nodes: z.array(nodeSchema).min(1),
}).strict().superRefine(treeRefinement) as unknown as z.ZodType<LessonPlanCustomV1>;

type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

function toResult<T>(result: z.SafeParseReturnType<unknown, T>): ParseResult<T> {
  if (result.success) return { ok: true, value: result.data };
  return { ok: false, errors: result.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
}

export function parseLessonFormV1(input: unknown): ParseResult<LessonFormV1> {
  return toResult(lessonFormV1Schema.safeParse(input));
}

export function parseLessonPlanCustomV1(input: unknown): ParseResult<LessonPlanCustomV1> {
  return toResult(lessonPlanCustomV1Schema.safeParse(input));
}

export function isLessonPlanCustomV1(input: unknown): boolean {
  return typeof input === "object" && input !== null
    && (input as { schemaVersion?: unknown }).schemaVersion === LESSON_PLAN_CUSTOM_SCHEMA_VERSION;
}

// ---------------------------------------------------------------------------
// Ids and cloning
// ---------------------------------------------------------------------------

export type IdFactory = () => string;

export const defaultIdFactory: IdFactory = () => {
  const random = typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `n${random}`;
};

/**
 * Deep copy of a node list with every id replaced — used when a repeat block
 * gains a new item (template → item) so ids stay unique inside one tree.
 * `keepValues=false` clears field values and table cells.
 */
export function cloneLessonFormNodes(
  nodes: readonly LessonFormNode[],
  newId: IdFactory = defaultIdFactory,
  keepValues = false,
): LessonFormNode[] {
  return nodes.map((node) => cloneNode(node, newId, keepValues));
}

function cloneNode(node: LessonFormNode, newId: IdFactory, keepValues: boolean): LessonFormNode {
  switch (node.kind) {
    case "section":
      return { ...node, id: newId(), children: cloneLessonFormNodes(node.children, newId, keepValues) };
    case "field":
      return { ...node, id: newId(), value: keepValues ? node.value : "" };
    case "table":
      return {
        ...node,
        id: newId(),
        columns: node.columns.map((column) => ({ ...column, id: newId() })),
        rows: node.rows.map((row) => ({
          id: newId(),
          label: row.label,
          cells: keepValues ? [...row.cells] : row.cells.map(() => ""),
        })),
      };
    case "repeat":
      return {
        ...node,
        id: newId(),
        template: cloneLessonFormNodes(node.template, newId, false),
        items: node.items.map((item) => ({
          id: newId(),
          title: item.title,
          children: cloneLessonFormNodes(item.children, newId, keepValues),
        })),
      };
  }
}

/** A fresh repeat item built from the repeat's template. */
export function createRepeatItem(repeat: LessonFormRepeat, title: string, newId: IdFactory = defaultIdFactory): LessonFormRepeatItem {
  return { id: newId(), title, children: cloneLessonFormNodes(repeat.template, newId, false) };
}

/** A blank row for a table (one empty cell per column). */
export function createTableRow(table: LessonFormTable, newId: IdFactory = defaultIdFactory): LessonFormTableRow {
  return { id: newId(), label: null, cells: table.columns.map(() => "") };
}

// ---------------------------------------------------------------------------
// AI analysis output (draft form without ids) → materialized form
// ---------------------------------------------------------------------------

/** What the analyzer model (or the deterministic fallback) returns. Ids are assigned by `materializeLessonFormDraft`. */
export type LessonFormDraftNode =
  | { type: "section"; title: string; children: LessonFormDraftNode[] }
  | {
    type: "field";
    label: string;
    hint?: string;
    multiline?: boolean;
    bind?: LessonFormBinding | null;
    /** Inclusive range of source entry numbers (#n) holding the sample's content for this slot. */
    source?: [number, number] | number[] | null;
    /** Content given directly (deterministic fallback); `source` wins when both exist. */
    value?: string;
  }
  | {
    type: "table";
    label?: string;
    columns: { title: string; hint?: string }[];
    rows?: { label?: string | null }[];
    allowAddRows?: boolean;
    /** Source entry number (#n) of the sample table whose body fills this table. */
    source?: number | null;
    headerRows?: number;
  }
  | {
    type: "repeat";
    label?: string;
    itemLabel: string;
    /** Each block of the sample with its own content ranges; the first block is the template shape. */
    items?: { title: string; nodes: LessonFormDraftNode[] }[];
    itemTitles?: string[];
    template?: LessonFormDraftNode[];
  };

export interface LessonFormDraft {
  name: string;
  nodes: LessonFormDraftNode[];
  lessonInfo?: { subject?: string | null; grade?: number | null; title?: string | null; periods?: number | null };
}

/** One entry of the extracted sample, addressed as #index in the analyzer prompt. */
export type SampleSourceEntry =
  | { kind: "para"; text: string; tag: string | null }
  | { kind: "table"; rows: string[][] };

const draftNodeDefinition = {
  oneOf: [
    {
      type: "object",
      required: ["type", "title", "children"],
      properties: {
        type: { const: "section" },
        title: { type: "string", description: "Tiêu đề mục giữ nguyên cách đánh số của mẫu, vd 'I. MỤC TIÊU'" },
        children: { type: "array", items: { $ref: "#/$defs/node" } },
      },
    },
    {
      type: "object",
      required: ["type", "label"],
      properties: {
        type: { const: "field" },
        label: { type: "string" },
        hint: { type: "string", description: "Gợi ý ngắn ô này cần viết gì (≤ 120 ký tự)" },
        multiline: { type: "boolean" },
        bind: { enum: [...LESSON_FORM_BINDINGS, null] },
        source: {
          type: ["array", "null"],
          items: { type: "integer" },
          minItems: 2,
          maxItems: 2,
          description: "[#đầu, #cuối] các dòng nội dung của mẫu thuộc ô này (không gồm dòng tiêu đề mục); null nếu mẫu để trống",
        },
      },
    },
    {
      type: "object",
      required: ["type", "columns"],
      properties: {
        type: { const: "table" },
        label: { type: "string" },
        columns: {
          type: "array",
          minItems: 1,
          maxItems: LESSON_FORM_LIMITS.columns,
          items: { type: "object", required: ["title"], properties: { title: { type: "string" }, hint: { type: "string" } } },
        },
        rows: {
          type: "array",
          items: { type: "object", properties: { label: { type: ["string", "null"] } } },
        },
        allowAddRows: { type: "boolean" },
        source: { type: ["integer", "null"], description: "#số của [TABLE] trong mẫu" },
        headerRows: { type: "integer", minimum: 0, description: "Số hàng tiêu đề của bảng mẫu (thường 1)" },
      },
    },
    {
      type: "object",
      required: ["type", "itemLabel", "items"],
      properties: {
        type: { const: "repeat" },
        label: { type: "string" },
        itemLabel: { type: "string", description: "vd 'Hoạt động'" },
        items: {
          type: "array",
          items: {
            type: "object",
            required: ["title", "nodes"],
            properties: {
              title: { type: "string", description: "Tiêu đề khối đúng như mẫu, vd 'Hoạt động 1: Khởi động'" },
              nodes: { type: "array", items: { $ref: "#/$defs/node" } },
            },
          },
        },
      },
    },
  ],
};

export const LESSON_FORM_DRAFT_JSON_SCHEMA = {
  type: "object",
  required: ["name", "nodes"],
  properties: {
    name: { type: "string", description: "Tên ngắn cho form, vd 'Mẫu KHBD 5512 – Toán'" },
    nodes: { type: "array", minItems: 1, items: { $ref: "#/$defs/node" } },
    lessonInfo: {
      type: "object",
      description: "Thông tin bài dạy ghi trong giáo án mẫu (null nếu mẫu không ghi)",
      properties: {
        subject: { type: ["string", "null"] },
        grade: { type: ["integer", "null"], minimum: 1, maximum: 12 },
        title: { type: ["string", "null"], description: "Tên bài dạy của mẫu" },
        periods: { type: ["integer", "null"], minimum: 1, description: "Số tiết" },
      },
    },
  },
  $defs: { node: draftNodeDefinition },
} as const;

const LESSON_FORM_ANALYSIS_INSTRUCTIONS = [
  "Bạn nhận NỘI DUNG được trích tự động từ một giáo án mẫu của giáo viên Việt Nam, mỗi dòng có số thứ tự #n.",
  "Nhiệm vụ: bóc tách CẤU TRÚC giáo án theo các đầu đề của file và CHỈ RA vị trí nội dung của từng phần, để giáo viên chỉnh sửa trực tiếp trên nội dung đó. Bạn KHÔNG viết lại nội dung — hệ thống tự chép nguyên văn từ các dòng #n bạn chỉ ra.",
  "Ký hiệu: [H1]/[H2]… là heading, [B] là dòng in đậm, [L1]/[L2]… là dòng có đánh số tự động, #n [TABLE rows cols] … [/TABLE] là một bảng.",
  "Quy tắc:",
  "1. Đầu đề mục/tiểu mục (I., II., 1., 2., a), b), Hoạt động 1…) → type 'section'; title giữ nguyên chữ và cách đánh số của mẫu.",
  "2. Phần nội dung dưới một đầu đề → type 'field': label là nhãn ngắn của ô (thường là đầu đề nhỏ nhất chứa nó, vd 'Về kiến thức'); source = [#dòng nội dung đầu tiên, #dòng nội dung cuối cùng] thuộc ô đó, KHÔNG tính dòng đầu đề; mọi dòng nội dung của mẫu phải thuộc đúng một ô; dòng kiểu 'a) Mục tiêu: HS nêu được…' (nhãn và nội dung chung một dòng) → field label 'a) Mục tiêu', source trỏ vào chính dòng đó. multiline=true cho đoạn văn.",
  "3. Dòng thông tin chung 'Tên bài dạy', 'Môn học', 'Lớp', 'Thời gian thực hiện/Số tiết', 'Giáo viên', 'Trường' → type 'field' multiline=false với bind lần lượt title/subject/grade/duration/teacher/school, source trỏ vào dòng đó.",
  "4. Bảng → type 'table': source = #số của [TABLE]; columns là hàng tiêu đề; headerRows = số hàng tiêu đề (thường 1, 0 nếu bảng không có hàng tiêu đề); nếu cột đầu tiên là nhãn hàng cố định thì bỏ cột đó khỏi columns và ghi rows[].label; nếu không thì allowAddRows=true.",
  "5. Nhiều khối liên tiếp có CÙNG cấu trúc (vd các Hoạt động đều có a) Mục tiêu, b) Nội dung, c) Sản phẩm, d) Tổ chức thực hiện) → MỘT type 'repeat': itemLabel='Hoạt động', items = từng khối theo thứ tự {title: tiêu đề khối như mẫu, nodes: các field/table của khối đó với source riêng}. Không lồng repeat trong repeat.",
  "6. Bỏ qua quốc hiệu, tiêu ngữ, ngày tháng, chữ ký, số trang (không đưa vào ô nào).",
  "7. Không bịa mục không có trong mẫu. Mọi section phải có ít nhất một field, table hoặc section con.",
  "8. name: tên ngắn cho form (vd 'KHBD Toán 7 – Dãy tỉ số bằng nhau').",
  "9. lessonInfo: môn học, lớp (1–12), tên bài dạy và số tiết mà mẫu ghi; mẫu không ghi thì null, không đoán.",
  "Chỉ trả về một JSON object đúng schema."
].join("\n");

export function buildLessonFormAnalysisInput(args: { fileName: string; outline: string }) {
  return {
    task: "analyze_lesson_form" as const,
    instructions: LESSON_FORM_ANALYSIS_INSTRUCTIONS,
    fileName: args.fileName,
    outline: args.outline,
  };
}

const BINDING_SET = new Set<string>(LESSON_FORM_BINDINGS);

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export type MaterializeResult = { ok: true; value: LessonFormV1 } | { ok: false; errors: string[] };

function normalizeLabelKey(value: string): string {
  return value.normalize("NFC").toLowerCase().replace(/[:：.\s]+/g, " ").trim();
}

/** Text of source entries [start..end], with a leading "Label:" prefix removed when it repeats the field label. */
export function sourceRangeText(document: readonly SampleSourceEntry[], range: unknown, label: string, max = LESSON_FORM_LIMITS.valueChars): string {
  if (!Array.isArray(range) || range.length === 0) return "";
  const first = Number(range[0]);
  const last = Number(range.length > 1 ? range[1] : range[0]);
  if (!Number.isInteger(first) || !Number.isInteger(last)) return "";
  const start = Math.max(0, Math.min(first, last));
  const end = Math.min(document.length - 1, Math.max(first, last), start + 400);
  const lines: string[] = [];
  for (let index = start; index <= end; index += 1) {
    const entry = document[index];
    if (!entry) continue;
    if (entry.kind === "para") lines.push(entry.text);
    else lines.push(...entry.rows.map((row) => row.filter(Boolean).join(" | ")));
  }
  if (lines.length > 0 && label) {
    const key = normalizeLabelKey(label);
    const head = lines[0]!;
    const colon = head.search(/[:：]/);
    if (normalizeLabelKey(head) === key) lines.shift();
    else if (colon > 0 && normalizeLabelKey(head.slice(0, colon)) === key) lines[0] = head.slice(colon + 1).trim();
  }
  return normalizeMultiline(lines.join("\n"), max);
}

/**
 * Turns an untrusted draft (model output or the deterministic fallback) into a
 * valid `lesson-form-v1`. Lenient by design: unknown node types are dropped,
 * text is trimmed and truncated, over-deep children are flattened into their
 * parent and the tree stops growing at the node budget. The result is then
 * validated by the strict schema, so anything returned `ok` is safe to store.
 */
export function materializeLessonFormDraft(
  raw: unknown,
  options: {
    fallbackName: string;
    newId?: IdFactory;
    detected?: Partial<LessonFormDetectedInfo>;
    /** The extracted sample: when given, `source` ranges copy the sample's content into the form verbatim. */
    document?: readonly SampleSourceEntry[];
  },
): MaterializeResult {
  const document = options.document ?? [];
  const newId = options.newId ?? defaultIdFactory;
  const root = (typeof raw === "object" && raw !== null ? raw : {}) as { name?: unknown; nodes?: unknown };
  const budget = { remaining: LESSON_FORM_LIMITS.nodes };

  const convertList = (list: unknown, depth: number, insideRepeat: boolean): LessonFormNode[] => {
    if (!Array.isArray(list)) return [];
    const out: LessonFormNode[] = [];
    for (const entry of list) {
      if (budget.remaining <= 0) break;
      out.push(...convert(entry, depth, insideRepeat));
    }
    return out;
  };

  const convert = (entry: unknown, depth: number, insideRepeat: boolean): LessonFormNode[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const node = entry as Record<string, unknown>;
    const type = node.type ?? node.kind;

    if (type === "section") {
      const title = cleanText(node.title, LESSON_FORM_LIMITS.titleChars);
      if (depth >= LESSON_FORM_LIMITS.depth || !title) {
        // Too deep to nest (or untitled): keep its content, drop the wrapper.
        return convertList(node.children, depth, insideRepeat);
      }
      budget.remaining -= 1;
      const children = convertList(node.children, depth + 1, insideRepeat);
      // A heading with nothing under it still marks a place to write.
      const body: LessonFormNode[] = children.length > 0
        ? children
        : [{ kind: "field", id: newId(), label: "", hint: "", value: "", multiline: true, bind: null }];
      return [{ kind: "section", id: newId(), title, children: body }];
    }

    if (type === "field") {
      budget.remaining -= 1;
      const bind = typeof node.bind === "string" && BINDING_SET.has(node.bind) ? node.bind as LessonFormBinding : null;
      const label = cleanText(node.label, LESSON_FORM_LIMITS.titleChars);
      const multiline = bind ? false : node.multiline !== false;
      let value = document.length > 0 ? sourceRangeText(document, node.source, label) : "";
      if (!value && typeof node.value === "string") value = normalizeMultiline(node.value, LESSON_FORM_LIMITS.valueChars);
      if (!multiline) value = value.replace(/\s*\n\s*/g, " ").slice(0, LESSON_FORM_LIMITS.titleChars * 2);
      return [{
        kind: "field",
        id: newId(),
        label,
        hint: cleanText(node.hint, LESSON_FORM_LIMITS.hintChars),
        value,
        multiline,
        bind,
      }];
    }

    if (type === "table") {
      const columns = (Array.isArray(node.columns) ? node.columns : [])
        .slice(0, LESSON_FORM_LIMITS.columns)
        .map((column) => {
          const source = (typeof column === "string" ? { title: column } : column ?? {}) as Record<string, unknown>;
          return { id: newId(), title: cleanText(source.title, LESSON_FORM_LIMITS.titleChars), hint: cleanText(source.hint, LESSON_FORM_LIMITS.hintChars) };
        });
      if (columns.length === 0) return [];
      budget.remaining -= 1;
      const rawRows = Array.isArray(node.rows) ? node.rows.slice(0, LESSON_FORM_LIMITS.rows) : [];
      const rows = rawRows.map((row) => {
        const label = cleanText((row as { label?: unknown } | null)?.label, LESSON_FORM_LIMITS.titleChars);
        return { id: newId(), label: label || null, cells: columns.map(() => "") };
      });
      const hasFixedLabels = rows.some((row) => row.label !== null);
      const sourceEntry = typeof node.source === "number" ? document[node.source] : undefined;
      let filledRows = rows;
      if (sourceEntry?.kind === "table") {
        const headerRows = Math.max(0, Math.min(Number.isInteger(node.headerRows) ? Number(node.headerRows) : 1, sourceEntry.rows.length));
        const body = sourceEntry.rows.slice(headerRows).slice(0, LESSON_FORM_LIMITS.rows);
        const toCells = (row: string[]) => {
          const cells = row.length > columns.length ? row.slice(row.length - columns.length) : row;
          return columns.map((_, index) => normalizeMultiline(cells[index] ?? "", LESSON_FORM_LIMITS.cellChars));
        };
        if (hasFixedLabels) {
          filledRows = rows.map((row, index) => ({ ...row, cells: body[index] ? toCells(body[index]!) : row.cells }));
        } else if (body.length > 0) {
          filledRows = body.map((row) => ({ id: newId(), label: null, cells: toCells(row) }));
        }
      }
      return [{
        kind: "table",
        id: newId(),
        label: cleanText(node.label, LESSON_FORM_LIMITS.titleChars),
        columns,
        rows: filledRows.length > 0 ? filledRows : [{ id: newId(), label: null, cells: columns.map(() => "") }],
        allowAddRows: typeof node.allowAddRows === "boolean" ? node.allowAddRows : !hasFixedLabels,
      }];
    }

    if (type === "repeat") {
      const draftItems = (Array.isArray(node.items) ? node.items : [])
        .map((item) => (typeof item === "object" && item !== null ? item as Record<string, unknown> : null))
        .filter((item): item is Record<string, unknown> => item !== null && Array.isArray(item.nodes))
        .slice(0, LESSON_FORM_LIMITS.items);
      if (insideRepeat || depth >= LESSON_FORM_LIMITS.depth) {
        return draftItems.length > 0
          ? draftItems.flatMap((item) => {
            const title = cleanText(item.title, LESSON_FORM_LIMITS.titleChars);
            const children = convertList(item.nodes, depth + 1, insideRepeat);
            if (!title || depth >= LESSON_FORM_LIMITS.depth) return children;
            budget.remaining -= 1;
            return [{ kind: "section" as const, id: newId(), title, children }];
          })
          : convertList(node.template, depth, insideRepeat);
      }
      const itemLabel = cleanText(node.itemLabel, LESSON_FORM_LIMITS.titleChars) || "Hoạt động";
      if (draftItems.length > 0) {
        budget.remaining -= 1;
        const items: LessonFormRepeatItem[] = [];
        for (const [index, item] of draftItems.entries()) {
          if (budget.remaining <= 0) break;
          budget.remaining -= 1;
          const children = convertList(item.nodes, depth + 1, true);
          if (children.length === 0) continue;
          items.push({ id: newId(), title: cleanText(item.title, LESSON_FORM_LIMITS.titleChars) || `${itemLabel} ${index + 1}`, children });
        }
        if (items.length === 0) return [];
        return [{
          kind: "repeat",
          id: newId(),
          label: cleanText(node.label, LESSON_FORM_LIMITS.titleChars),
          itemLabel,
          template: cloneLessonFormNodes(items[0]!.children, newId, false),
          items,
        }];
      }
      budget.remaining -= 1;
      const template = convertList(node.template, depth + 1, true);
      if (template.length === 0) return [];
      const titles = (Array.isArray(node.itemTitles) ? node.itemTitles : [])
        .map((title) => cleanText(title, LESSON_FORM_LIMITS.titleChars))
        .filter(Boolean)
        .slice(0, LESSON_FORM_LIMITS.items);
      const itemTitles = titles.length > 0 ? titles : [`${itemLabel} 1`];
      const repeat: LessonFormRepeat = {
        kind: "repeat",
        id: newId(),
        label: cleanText(node.label, LESSON_FORM_LIMITS.titleChars),
        itemLabel,
        template,
        items: [],
      };
      const perItem = countNodes(template) + 1;
      for (const title of itemTitles) {
        if (repeat.items.length > 0 && budget.remaining < perItem) break;
        budget.remaining -= perItem;
        repeat.items.push(createRepeatItem(repeat, title, newId));
      }
      return [repeat];
    }

    return [];
  };

  const nodes = convertList(root.nodes, 1, false);
  const info = (typeof (root as { lessonInfo?: unknown }).lessonInfo === "object" && (root as { lessonInfo?: unknown }).lessonInfo !== null
    ? (root as { lessonInfo: Record<string, unknown> }).lessonInfo
    : {}) as Record<string, unknown>;
  const detectedSubject = cleanText(info.subject, LESSON_FORM_LIMITS.nameChars) || options.detected?.subject || null;
  const rawGrade = typeof info.grade === "number" ? info.grade : Number.parseInt(String(info.grade ?? ""), 10);
  const detectedGrade = Number.isInteger(rawGrade) && rawGrade >= 1 && rawGrade <= 12 ? rawGrade : options.detected?.grade ?? null;
  const detectedTitle = cleanText(info.title, LESSON_FORM_LIMITS.titleChars) || options.detected?.title || null;
  const rawPeriods = typeof info.periods === "number" ? info.periods : Number.parseInt(String(info.periods ?? ""), 10);
  const detectedPeriods = Number.isInteger(rawPeriods) && rawPeriods >= 1 && rawPeriods <= 20 ? rawPeriods : options.detected?.periods ?? null;
  const form = {
    schemaVersion: LESSON_FORM_SCHEMA_VERSION,
    name: cleanText(root.name, LESSON_FORM_LIMITS.nameChars) || cleanText(options.fallbackName, LESSON_FORM_LIMITS.nameChars) || "Form giáo án mẫu",
    nodes,
    ...(detectedSubject || detectedGrade || detectedTitle || detectedPeriods
      ? { detected: { subject: detectedSubject, grade: detectedGrade, title: detectedTitle, periods: detectedPeriods } }
      : {}),
  };
  return parseLessonFormV1(form);
}

function countNodes(nodes: readonly LessonFormNode[]): number {
  let total = 0;
  for (const node of nodes) {
    total += 1;
    if (node.kind === "section") total += countNodes(node.children);
    if (node.kind === "repeat") {
      total += countNodes(node.template);
      for (const item of node.items) total += 1 + countNodes(item.children);
    }
  }
  return total;
}

// ---------------------------------------------------------------------------
// Form → lesson plan
// ---------------------------------------------------------------------------

export interface CustomPlanBindings {
  teacher?: string | null;
  school?: string | null;
}

/** A blank lesson plan on `form`, with info-line fields (bind) prefilled from the lesson. */
/**
 * Gỡ lỗi "bảng thông tin bị chép vào từng ô".
 *
 * Khi giáo án mẫu mở đầu bằng một bảng kiểu `Lớp | 7 | Tên bài học | … | Môn học | …`,
 * bộ phân tích thường đoán ra nhiều ô gắn nhãn (`bind`) — Tên bài học, Môn học,
 * Lớp, Giáo viên — rồi chép **nguyên cả bảng** vào từng ô. Giáo viên mở ra thấy
 * bốn ô giống hệt nhau, còn các cặp như "Tuần học | 15" thì không thuộc ô nào.
 *
 * Nhận ra dấu hiệu đó (một dãy ô gắn nhãn liền nhau, cùng một giá trị có dấu
 * `|`) thì thay cả dãy bằng đúng một bảng dựng lại từ các dòng gốc. Chạy được
 * cả với form đã phân tích từ trước, không cần phân tích lại file.
 */
/** Nhãn hay gặp ở bảng thông tin đầu giáo án. */
const INFO_LABELS = ["Giáo viên", "GV", "Tuần học", "Tuần", "Năm học", "Tiết", "Trường", "Lớp", "Môn học", "Môn", "Tên bài học", "Ngày dạy", "Ngày soạn"];

/**
 * Bảng thông tin đôi khi bị dồn cả hai dòng thành một (mất dấu xuống dòng), kiểu
 * `… | Môn học | Toán THCS GV | Lê Gia Thao | …`. Tách nhãn bị dính ở cuối ô
 * rồi xếp lại thành từng dòng ba cặp "nhãn | giá trị" như bảng gốc.
 */
function regroupInfoRows(rows: string[][]): string[][] {
  if (rows.length !== 1 || rows[0]!.length <= 6) return rows;
  const cells: string[] = [];
  for (const cell of rows[0]!) {
    const label = INFO_LABELS.find((entry) => cell.length > entry.length && cell.endsWith(` ${entry}`));
    if (label && cells.length % 2 === 1) cells.push(cell.slice(0, -label.length).trim(), label);
    else cells.push(cell);
  }
  if (cells.length % 2 === 1) cells.push("");
  const out: string[][] = [];
  for (let index = 0; index < cells.length; index += 6) out.push(cells.slice(index, index + 6));
  return out;
}

export function repairInfoTableDump(nodes: readonly LessonFormNode[]): LessonFormNode[] {
  const result: LessonFormNode[] = [];
  let index = 0;
  while (index < nodes.length) {
    const node = nodes[index]!;
    const value = node.kind === "field" && node.bind ? node.value.trim() : "";
    if (!value.includes("|")) {
      result.push(node);
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < nodes.length) {
      const next = nodes[end]!;
      if (next.kind !== "field" || !next.bind || next.value.trim() !== value) break;
      end += 1;
    }
    if (end - index < 2) {
      result.push(node);
      index += 1;
      continue;
    }
    const rows = regroupInfoRows(value
      .split("\n")
      .map((line) => line.split("|").map((cell) => cell.trim()))
      .filter((cells) => cells.some(Boolean)));
    const width = Math.max(1, ...rows.map((cells) => cells.length));
    const table: LessonFormTable = {
      kind: "table",
      id: node.id,
      label: "",
      allowAddRows: false,
      columns: Array.from({ length: width }, (_, column) => ({ id: `${node.id}-c${column}`, title: "", hint: "" })),
      rows: rows.map((cells, row) => ({
        id: `${node.id}-r${row}`,
        label: null,
        cells: Array.from({ length: width }, (_, column) => cells[column] ?? ""),
      })),
    };
    result.push(table);
    index = end;
  }
  return result;
}

/**
 * Vá giáo án tạo trước khi dấu hình mang tên tệp: thay lần lượt từng `[hình]`
 * trần bằng dấu tương ứng lấy từ file .docx gốc (`listDocxDrawingTokens`).
 *
 * Chỉ vá khi số `[hình]` còn lại khớp đúng số hình trong file — lệch nhau
 * nghĩa là giáo viên đã xoá hoặc chép thêm, ghép theo thứ tự sẽ ra sai tranh,
 * thà để nguyên. Trả `null` khi không có gì để vá.
 */
export function fillImagePlaceholders(nodes: readonly LessonFormNode[], tokens: readonly string[]): LessonFormNode[] | null {
  const BARE = "[hình]";
  const count = (text: string) => text.split(BARE).length - 1;
  let total = 0;
  const walkCount = (list: readonly LessonFormNode[]) => {
    for (const node of list) {
      if (node.kind === "field") total += count(node.value);
      else if (node.kind === "table") node.rows.forEach((row) => row.cells.forEach((cell) => { total += count(cell); }));
      else if (node.kind === "section") walkCount(node.children);
      else node.items.forEach((item) => walkCount(item.children));
    }
  };
  walkCount(nodes);
  if (total === 0 || total !== tokens.length) return null;

  let next = 0;
  const fill = (text: string) => (text.includes(BARE) ? text.split(BARE).reduce((out, piece, index) => (index === 0 ? piece : `${out}${tokens[next++] ?? ""}${piece}`), "") : text);
  const walk = (list: readonly LessonFormNode[]): LessonFormNode[] => list.map((node) => {
    if (node.kind === "field") return { ...node, value: fill(node.value) };
    if (node.kind === "table") return { ...node, rows: node.rows.map((row) => ({ ...row, cells: row.cells.map(fill) })) };
    if (node.kind === "section") return { ...node, children: walk(node.children) };
    return { ...node, items: node.items.map((item) => ({ ...item, children: walk(item.children) })) };
  });
  return walk(nodes);
}

/**
 * Đổi tên bài trong nội dung giáo án: ô gắn nhãn "tên bài" (và ô bảng thông
 * tin) đang ghi đúng tên cũ thì đổi theo. Ô giáo viên đã tự ghi khác đi thì
 * giữ nguyên — không ghi đè chữ của giáo viên.
 */
export function renameCustomPlanNodes(nodes: readonly LessonFormNode[], oldTitle: string, newTitle: string): LessonFormNode[] {
  const before = oldTitle.trim();
  const swap = (text: string) => (before && text.trim() === before ? newTitle : text);
  const walk = (list: readonly LessonFormNode[]): LessonFormNode[] => list.map((node) => {
    if (node.kind === "field") return node.bind === "title" ? { ...node, value: swap(node.value) } : node;
    if (node.kind === "table") return { ...node, rows: node.rows.map((row) => ({ ...row, cells: row.cells.map(swap) })) };
    if (node.kind === "section") return { ...node, children: walk(node.children) };
    return { ...node, items: node.items.map((item) => ({ ...item, children: walk(item.children) })) };
  });
  return walk(nodes);
}

export function createCustomPlanFromForm(args: {
  form: LessonFormV1;
  formId: string | null;
  metadata: LessonPlanCustomV1["metadata"];
  gradeLabel?: string;
  bindings?: CustomPlanBindings;
  /** Keep the content copied from the sample (the teacher edits it) instead of starting blank. */
  keepValues?: boolean;
}): LessonPlanCustomV1 {
  const { metadata } = args;
  const bound: Record<LessonFormBinding, string> = {
    title: metadata.title,
    subject: metadata.subject,
    grade: args.gradeLabel ?? `Lớp ${metadata.grade}`,
    duration: `${metadata.durationMinutes} phút`,
    teacher: args.bindings?.teacher?.trim() ?? "",
    school: args.bindings?.school?.trim() ?? "",
  };
  const fill = (nodes: readonly LessonFormNode[]): LessonFormNode[] => nodes.map((node) => {
    switch (node.kind) {
      case "field":
        if (args.keepValues && node.value.trim()) return { ...node };
        return { ...node, value: node.bind ? bound[node.bind] : "" };
      case "section":
        return { ...node, children: fill(node.children) };
      case "table":
        return {
          ...node,
          columns: node.columns.map((column) => ({ ...column })),
          rows: node.rows.map((row) => ({ ...row, cells: args.keepValues ? [...row.cells] : row.cells.map(() => "") })),
        };
      case "repeat":
        return { ...node, template: fill(node.template), items: node.items.map((item) => ({ ...item, children: fill(item.children) })) };
    }
  });
  return {
    schemaVersion: LESSON_PLAN_CUSTOM_SCHEMA_VERSION,
    metadata,
    form: { id: args.formId, name: args.form.name },
    // Giữ nội dung thì phải gỡ bảng thông tin bị chép vào từng ô trước; để trống
    // thì không cần — các ô gắn nhãn sẽ nhận đúng tên bài, môn, lớp của bài mới.
    nodes: fill(args.keepValues ? repairInfoTableDump(args.form.nodes) : args.form.nodes),
  };
}

// ---------------------------------------------------------------------------
// AI fill (writer) — flat id → content map merged deterministically
// ---------------------------------------------------------------------------

export interface CustomPlanFill {
  fields: Record<string, string>;
  tables: Record<string, string[][]>;
  items: Record<string, string>;
}

export const CUSTOM_PLAN_FILL_JSON_SCHEMA = {
  type: "object",
  required: ["fields", "tables", "items"],
  properties: {
    fields: { type: "object", description: "id của field → nội dung", additionalProperties: { type: "string" } },
    tables: {
      type: "object",
      description: "id của table → mảng hàng; mỗi hàng là mảng ô theo đúng thứ tự cột",
      additionalProperties: { type: "array", items: { type: "array", items: { type: "string" } } },
    },
    items: { type: "object", description: "id của phần tử repeat → tiêu đề mới phù hợp bài", additionalProperties: { type: "string" } },
  },
} as const;

type SkeletonNode =
  | { id: string; kind: "section"; title: string; children: SkeletonNode[] }
  | { id: string; kind: "field"; label: string; hint?: string; prefilled?: string; infoLine?: LessonFormBinding }
  | { id: string; kind: "table"; label: string; columns: { title: string; hint?: string }[]; rowLabels: (string | null)[]; canAddRows: boolean }
  | { id: string; kind: "repeat"; itemLabel: string; items: { id: string; title: string; children: SkeletonNode[] }[] };

/** Compact, id-bearing view of the plan tree for the writer prompt. */
export function toCustomPlanSkeleton(nodes: readonly LessonFormNode[]): SkeletonNode[] {
  return nodes.map((node): SkeletonNode => {
    switch (node.kind) {
      case "section":
        return { id: node.id, kind: "section", title: node.title, children: toCustomPlanSkeleton(node.children) };
      case "field":
        return {
          id: node.id,
          kind: "field",
          label: node.label,
          ...(node.hint ? { hint: node.hint } : {}),
          ...(node.value ? { prefilled: node.value } : {}),
          ...(node.bind ? { infoLine: node.bind } : {}),
        };
      case "table":
        return {
          id: node.id,
          kind: "table",
          label: node.label,
          columns: node.columns.map((column) => ({ title: column.title, ...(column.hint ? { hint: column.hint } : {}) })),
          rowLabels: node.rows.map((row) => row.label),
          canAddRows: node.allowAddRows,
        };
      case "repeat":
        return {
          id: node.id,
          kind: "repeat",
          itemLabel: node.itemLabel,
          items: node.items.map((item) => ({ id: item.id, title: item.title, children: toCustomPlanSkeleton(item.children) })),
        };
    }
  });
}

const CUSTOM_PLAN_FILL_INSTRUCTIONS = [
  "Bạn là giáo viên giỏi, soạn kế hoạch bài dạy bằng tiếng Việt chuẩn sư phạm theo ĐÚNG khung (skeleton) giáo viên đã chọn.",
  "Trả về JSON gồm:",
  "- fields: với MỖI field trong skeleton (kể cả field lồng trong section và trong từng phần tử repeat) → nội dung cụ thể cho bài dạy này. Field có 'prefilled' thì giữ nguyên trừ khi cần sửa cho đúng. Nhiều ý thì xuống dòng bằng \\n, có thể dùng '- ' đầu dòng.",
  "- tables: với MỖI table → mảng hàng, mỗi hàng là mảng chuỗi đúng số cột theo thứ tự columns. Bảng có rowLabels cố định thì trả đúng số hàng đó; bảng canAddRows=true được trả nhiều hàng khi cần (tối đa 30).",
  "- items: với mỗi phần tử của repeat → tiêu đề phù hợp bài mới, giữ cách đánh số của khung (vd 'Hoạt động 2: Hình thành kiến thức – Khám phá tia số').",
  "Dùng label/hint để hiểu ô cần viết gì nhưng KHÔNG chép hint. Nội dung phải cụ thể cho bài, hoạt động có chuyển giao – thực hiện – báo cáo – kết luận khi khung có chỗ đó.",
  "Nếu khung có chỗ ghi thời lượng hoạt động thì tổng thời lượng bằng durationMinutes.",
  "Viết chữ thuần, KHÔNG dùng markdown (không **, #).",
  "Chỉ dùng id có trong skeleton. Không trả thêm khoá nào khác.",
].join("\n");

export function buildCustomPlanFillInput(args: {
  plan: LessonPlanCustomV1;
  description?: string | null;
  additionalRequirements?: string | null;
  difficultyLevel?: string | null;
  outcomes?: string[];
  advancedInstruction?: string | null;
  repair?: { errors: string[] };
}) {
  const { metadata } = args.plan;
  return {
    task: "fill_lesson_form" as const,
    instructions: CUSTOM_PLAN_FILL_INSTRUCTIONS,
    lesson: {
      title: metadata.title,
      subject: metadata.subject,
      grade: metadata.grade,
      durationMinutes: metadata.durationMinutes,
      ...(metadata.educationLevel ? { educationLevel: metadata.educationLevel } : {}),
      ...(args.description ? { description: args.description } : {}),
      ...(args.additionalRequirements ? { additionalRequirements: args.additionalRequirements } : {}),
      ...(args.difficultyLevel ? { classLevel: args.difficultyLevel } : {}),
      ...(args.outcomes && args.outcomes.length > 0 ? { outcomes: args.outcomes } : {}),
      ...(args.advancedInstruction ? { teachingSettings: args.advancedInstruction } : {}),
    },
    formName: args.plan.form.name,
    skeleton: toCustomPlanSkeleton(args.plan.nodes),
    ...(args.repair ? { repair: args.repair } : {}),
  };
}

export type MergeFillResult =
  | { ok: true; value: LessonPlanCustomV1; filledRatio: number }
  | { ok: false; errors: string[]; filledRatio: number };

/** Minimum share of fillable slots (fields + tables) the model must cover. */
export const CUSTOM_PLAN_MIN_FILLED_RATIO = 0.5;

/**
 * Merges the writer's flat id → content map into a COPY of `plan`. The tree
 * shape is never taken from the model: only values, table cells (plus extra
 * rows where the sample allows it) and repeat item titles can change, so the
 * teacher's form is preserved no matter what the model returns.
 */
export function mergeCustomPlanFill(
  plan: LessonPlanCustomV1,
  raw: unknown,
  newId: IdFactory = defaultIdFactory,
): MergeFillResult {
  const source = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const fields = asRecord(source.fields);
  const tables = asRecord(source.tables);
  const items = asRecord(source.items);
  let slots = 0;
  let filled = 0;

  const merge = (nodes: readonly LessonFormNode[]): LessonFormNode[] => nodes.map((node) => {
    switch (node.kind) {
      case "section":
        return { ...node, children: merge(node.children) };
      case "field": {
        const incoming = typeof fields[node.id] === "string" ? normalizeMultiline(fields[node.id] as string, LESSON_FORM_LIMITS.valueChars) : "";
        // Info lines prefilled from the lesson (tên bài, lớp…) are not the
        // model's job; they neither count as a slot nor get overwritten.
        if (node.bind) {
          // Info lines (tên bài, giáo viên…) are prefilled from the lesson; an
          // empty one (no profile) may be filled but never gates the ratio.
          return node.value.trim() || !incoming ? node : { ...node, value: incoming };
        }
        slots += 1;
        if (!incoming) return node;
        filled += 1;
        return { ...node, value: incoming };
      }
      case "table": {
        slots += 1;
        const incomingRows = Array.isArray(tables[node.id]) ? (tables[node.id] as unknown[]) : [];
        const normalizedRows = incomingRows
          .filter((row): row is unknown[] => Array.isArray(row))
          .map((row) => node.columns.map((_, index) => normalizeMultiline(typeof row[index] === "string" ? row[index] as string : "", LESSON_FORM_LIMITS.cellChars)));
        const fixed = node.rows.some((row) => row.label !== null) || !node.allowAddRows;
        const rowCount = fixed
          ? node.rows.length
          : Math.min(Math.max(node.rows.length, normalizedRows.length), 30, LESSON_FORM_LIMITS.rows);
        const rows = Array.from({ length: rowCount }, (_, index) => {
          const existing = node.rows[index];
          const cells = normalizedRows[index] ?? node.columns.map(() => "");
          return { id: existing?.id ?? newId(), label: existing?.label ?? null, cells };
        });
        if (rows.some((row) => row.cells.some((cell) => cell.length > 0))) filled += 1;
        return { ...node, rows };
      }
      case "repeat":
        return {
          ...node,
          items: node.items.map((item) => {
            const title = typeof items[item.id] === "string" ? cleanText(items[item.id], LESSON_FORM_LIMITS.titleChars) : "";
            return { ...item, title: title || item.title, children: merge(item.children) };
          }),
        };
    }
  });

  const nodes = merge(plan.nodes);
  const filledRatio = slots === 0 ? 1 : filled / slots;
  const candidate: LessonPlanCustomV1 = { ...plan, nodes };
  const parsed = parseLessonPlanCustomV1(candidate);
  if (!parsed.ok) return { ok: false, errors: parsed.errors, filledRatio };
  if (filledRatio < CUSTOM_PLAN_MIN_FILLED_RATIO) {
    return {
      ok: false,
      errors: [`only ${Math.round(filledRatio * 100)}% of fields/tables were filled; fill every id in the skeleton`],
      filledRatio,
    };
  }
  return { ok: true, value: parsed.value, filledRatio };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function normalizeMultiline(value: string, max: number): string {
  const text = value
    // Cells are plain text in the editor and the DOCX: drop markdown emphasis/headings models like to add.
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return text.length > max ? text.slice(0, max) : text;
}

// ---------------------------------------------------------------------------
// AI assistant in the custom editor: per-slot suggestion + whole-plan review
// ---------------------------------------------------------------------------

export interface LocatedFormNode {
  node: LessonFormField | LessonFormTable;
  /** Section titles / repeat item title leading to the node, outermost first. */
  trail: string[];
}

/** Finds a field or table by id (never inside a repeat template) with its heading trail. */
export function locateFormSlot(nodes: readonly LessonFormNode[], id: string): LocatedFormNode | null {
  const walk = (list: readonly LessonFormNode[], trail: string[]): LocatedFormNode | null => {
    for (const node of list) {
      if ((node.kind === "field" || node.kind === "table") && node.id === id) return { node, trail };
      if (node.kind === "section") {
        const found = walk(node.children, [...trail, node.title]);
        if (found) return found;
      }
      if (node.kind === "repeat") {
        for (const item of node.items) {
          const found = walk(item.children, [...trail, item.title]);
          if (found) return found;
        }
      }
    }
    return null;
  };
  return walk(nodes, []);
}

/** Readable, size-bounded text rendering of the plan for assistant prompts. */
export function renderCustomPlanForPrompt(plan: LessonPlanCustomV1, maxChars = 40_000): string {
  const lines: string[] = [];
  const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max)}…` : value);
  const walk = (list: readonly LessonFormNode[], depth: number) => {
    const pad = "  ".repeat(depth);
    for (const node of list) {
      if (node.kind === "section") {
        lines.push(`${pad}# ${node.title} [id=${node.id}]`);
        walk(node.children, depth + 1);
      } else if (node.kind === "field") {
        lines.push(`${pad}- ${node.label || "(ô nội dung)"} [id=${node.id}]: ${node.value.trim() ? clip(node.value.trim(), 1_500) : "(trống)"}`);
      } else if (node.kind === "table") {
        lines.push(`${pad}- Bảng ${node.label} [id=${node.id}] cột: ${node.columns.map((column) => column.title).join(" | ")}`);
        for (const row of node.rows) {
          const cells = row.cells.map((cell) => (cell.trim() ? clip(cell.trim(), 600) : "(trống)"));
          lines.push(`${pad}  | ${row.label ? `${row.label} | ` : ""}${cells.join(" | ")} |`);
        }
      } else {
        for (const item of node.items) {
          lines.push(`${pad}## ${item.title} [id=${item.id}]`);
          walk(item.children, depth + 1);
        }
      }
    }
  };
  walk(plan.nodes, 0);
  const text = lines.join("\n");
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n[…]` : text;
}

export const FORM_SUGGESTION_JSON_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string", description: "Nội dung đề xuất cho ô (khi target là field)" },
    rows: { type: "array", items: { type: "array", items: { type: "string" } }, description: "Các hàng đề xuất (khi target là table), mỗi hàng đúng số cột" },
    note: { type: "string", description: "Một câu ngắn giải thích đề xuất" },
  },
} as const;

const FORM_SUGGESTION_INSTRUCTIONS = [
  "Bạn là trợ lý soạn giáo án cho giáo viên Việt Nam. Giáo viên đang TỰ SOẠN theo form riêng của trường và nhờ bạn đề xuất nội dung cho MỘT ô.",
  "Chỉ viết cho đúng ô target (xem trail để biết ô nằm ở mục nào, hoạt động nào). Dựa vào tên bài, môn, lớp, thời lượng và nội dung các ô giáo viên đã viết (plan) để đề xuất nhất quán với phần còn lại.",
  "Nếu ô đã có nội dung (currentValue), hãy viết bản hoàn chỉnh, tốt hơn nhưng giữ ý của giáo viên.",
  "Tiếng Việt chuẩn sư phạm, cụ thể cho bài này, không chung chung; nhiều ý thì xuống dòng bằng \\n và dùng '- ' đầu dòng.",
  "target là field → trả {text, note}. target là table → trả {rows, note}: mỗi hàng là mảng chuỗi đúng thứ tự columns; bảng có rowLabels cố định thì trả đúng số hàng đó.",
  "Viết chữ thuần, KHÔNG dùng markdown (không **, #, bảng markdown).",
  "Chỉ trả JSON.",
].join("\n");

export function buildFormSuggestionInput(args: { plan: LessonPlanCustomV1; nodeId: string; instruction?: string | null }) {
  const located = locateFormSlot(args.plan.nodes, args.nodeId);
  if (!located) return null;
  const { node, trail } = located;
  const { metadata } = args.plan;
  return {
    task: "suggest_lesson_form_slot" as const,
    instructions: FORM_SUGGESTION_INSTRUCTIONS,
    lesson: { title: metadata.title, subject: metadata.subject, grade: metadata.grade, durationMinutes: metadata.durationMinutes },
    target: node.kind === "field"
      ? { kind: "field" as const, label: node.label, trail, hint: node.hint || undefined, currentValue: node.value.trim() || undefined }
      : {
        kind: "table" as const,
        label: node.label,
        trail,
        columns: node.columns.map((column) => ({ title: column.title, hint: column.hint || undefined })),
        rowLabels: node.rows.map((row) => row.label),
        canAddRows: node.allowAddRows,
        currentRows: node.rows.some((row) => row.cells.some((cell) => cell.trim())) ? node.rows.map((row) => row.cells) : undefined,
      },
    ...(args.instruction ? { teacherRequest: args.instruction.slice(0, 500) } : {}),
    plan: renderCustomPlanForPrompt(args.plan),
  };
}

export type FormSuggestion =
  | { kind: "field"; nodeId: string; text: string; note: string | null }
  | { kind: "table"; nodeId: string; rows: string[][]; note: string | null };

/** Validates a suggestion against the target slot's current shape; null when unusable. */
export function parseFormSuggestion(plan: LessonPlanCustomV1, nodeId: string, raw: unknown): FormSuggestion | null {
  const located = locateFormSlot(plan.nodes, nodeId);
  if (!located) return null;
  const source = asRecord(raw);
  const note = typeof source.note === "string" && source.note.trim() ? source.note.trim().slice(0, 300) : null;
  if (located.node.kind === "field") {
    const text = typeof source.text === "string" ? normalizeMultiline(source.text, LESSON_FORM_LIMITS.valueChars) : "";
    return text ? { kind: "field", nodeId, text, note } : null;
  }
  const table = located.node;
  const rows = (Array.isArray(source.rows) ? source.rows : [])
    .filter((row): row is unknown[] => Array.isArray(row))
    .map((row) => table.columns.map((_, index) => normalizeMultiline(typeof row[index] === "string" ? row[index] as string : "", LESSON_FORM_LIMITS.cellChars)))
    .filter((row) => row.some((cell) => cell.length > 0));
  const fixed = table.rows.some((row) => row.label !== null) || !table.allowAddRows;
  const limited = fixed ? rows.slice(0, table.rows.length) : rows.slice(0, Math.min(30, LESSON_FORM_LIMITS.rows));
  return limited.length > 0 ? { kind: "table", nodeId, rows: limited, note } : null;
}

export const FORM_REVIEW_JSON_SCHEMA = {
  type: "object",
  required: ["summary", "issues"],
  properties: {
    summary: { type: "string", description: "Nhận xét chung 1–3 câu" },
    issues: {
      type: "array",
      items: {
        type: "object",
        required: ["severity", "message"],
        properties: {
          nodeId: { type: ["string", "null"], description: "id ô/bảng/hoạt động liên quan (lấy trong plan), null nếu chung" },
          severity: { enum: ["error", "warning", "tip"] },
          message: { type: "string", description: "Vấn đề cụ thể" },
          suggestion: { type: "string", description: "Gợi ý sửa cụ thể" },
        },
      },
    },
  },
} as const;

const FORM_REVIEW_INSTRUCTIONS = [
  "Bạn là tổ trưởng chuyên môn kiểm tra kế hoạch bài dạy do giáo viên tự soạn theo form của trường.",
  "Đọc plan và chỉ ra tối đa 12 vấn đề QUAN TRỌNG NHẤT, ưu tiên: mục tiêu không khớp hoạt động/sản phẩm; hoạt động thiếu chuyển giao – thực hiện – báo cáo – kết luận khi form có chỗ đó; tổng thời lượng lệch durationMinutes; nội dung sai kiến thức hoặc không hợp lứa tuổi; diễn đạt khó hiểu, lỗi chính tả.",
  "KHÔNG liệt kê các ô trống (hệ thống đã tự báo). Không khen chung chung. Mỗi issue có nodeId lấy đúng [id=…] trong plan khi vấn đề nằm ở một ô/bảng/hoạt động cụ thể, kèm suggestion cụ thể giáo viên làm được ngay.",
  "severity: error = sai hoặc thiếu nghiêm trọng; warning = nên sửa; tip = gợi ý nâng chất lượng.",
  "Chỉ trả JSON.",
].join("\n");

export function buildFormReviewInput(plan: LessonPlanCustomV1) {
  const { metadata } = plan;
  return {
    task: "review_lesson_form_plan" as const,
    instructions: FORM_REVIEW_INSTRUCTIONS,
    lesson: { title: metadata.title, subject: metadata.subject, grade: metadata.grade, durationMinutes: metadata.durationMinutes },
    formName: plan.form.name,
    plan: renderCustomPlanForPrompt(plan),
  };
}

export interface FormReviewIssue {
  nodeId: string | null;
  severity: "error" | "warning" | "tip";
  message: string;
  suggestion: string | null;
  source: "check" | "ai";
}

export interface FormReview {
  summary: string;
  issues: FormReviewIssue[];
}

/** Ids a review issue may point at: fields, tables and repeat items. */
function reviewTargetIds(nodes: readonly LessonFormNode[]): Set<string> {
  const ids = new Set<string>();
  const walk = (list: readonly LessonFormNode[]) => {
    for (const node of list) {
      if (node.kind === "field" || node.kind === "table" || node.kind === "section") ids.add(node.id);
      if (node.kind === "section") walk(node.children);
      if (node.kind === "repeat") node.items.forEach((item) => { ids.add(item.id); walk(item.children); });
    }
  };
  walk(nodes);
  return ids;
}

/** Deterministic part of the review: every empty field/table, so the model never has to list them. */
export function findEmptyFormSlots(plan: LessonPlanCustomV1): FormReviewIssue[] {
  const issues: FormReviewIssue[] = [];
  const walk = (list: readonly LessonFormNode[], trail: string[]) => {
    for (const node of list) {
      if (node.kind === "section") walk(node.children, [...trail, node.title]);
      else if (node.kind === "repeat") node.items.forEach((item) => walk(item.children, [...trail, item.title]));
      else {
        const empty = node.kind === "field" ? !node.value.trim() : node.rows.every((row) => row.cells.every((cell) => !cell.trim()));
        if (!empty) continue;
        const where = [...trail.slice(-2), node.label].filter(Boolean).join(" › ") || "Một ô nội dung";
        issues.push({ nodeId: node.id, severity: "warning", message: `${where}: chưa có nội dung.`, suggestion: null, source: "check" });
      }
    }
  };
  walk(plan.nodes, []);
  return issues;
}

export function parseFormReview(plan: LessonPlanCustomV1, raw: unknown): FormReview {
  const source = asRecord(raw);
  const ids = reviewTargetIds(plan.nodes);
  const aiIssues: FormReviewIssue[] = (Array.isArray(source.issues) ? source.issues : [])
    .map((entry) => asRecord(entry))
    .map((entry): FormReviewIssue | null => {
      const message = typeof entry.message === "string" ? entry.message.trim().slice(0, 600) : "";
      if (!message) return null;
      const severity = entry.severity === "error" || entry.severity === "warning" || entry.severity === "tip" ? entry.severity : "tip";
      const nodeId = typeof entry.nodeId === "string" && ids.has(entry.nodeId) ? entry.nodeId : null;
      const suggestion = typeof entry.suggestion === "string" && entry.suggestion.trim() ? entry.suggestion.trim().slice(0, 800) : null;
      return { nodeId, severity, message, suggestion, source: "ai" };
    })
    .filter((issue): issue is FormReviewIssue => issue !== null)
    .slice(0, 12);
  const summary = typeof source.summary === "string" ? source.summary.trim().slice(0, 600) : "";
  return { summary, issues: [...aiIssues, ...findEmptyFormSlots(plan)] };
}
