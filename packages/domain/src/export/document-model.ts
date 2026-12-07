import type { LessonActivityV2, LessonFormNode, LessonPlanCustomV1, LessonPlanV1, LessonPlanV2 } from "@soanday/ai-contracts";

/**
 * A plain, library-agnostic intermediate representation of an exported
 * lesson plan document. `toDocumentModel` is the ONLY place that maps a
 * `LessonPlanV1` to a document layout — the DOCX renderer (Task 16) walks
 * this tree, and a future PDF renderer can reuse it unchanged. Nothing in
 * this module (or its types) may import from the `docx` package or any
 * other rendering library.
 */

/** A single line of body text. */
export interface DocParagraph {
  kind: "paragraph";
  text: string;
  /** Rendered bold — used for a field's label in the custom-form layout. */
  bold?: boolean;
}

/** One labeled row of a `DocTable` — e.g. "Sản phẩm" → its expected products. */
export interface DocTableRow {
  label: string;
  lines: string[];
}

/** A simple label/value table, one per lesson activity in section III. */
export interface DocTable {
  kind: "table";
  rows: DocTableRow[];
}

/** A minor heading inside a section, e.g. "1. Về kiến thức" or an activity title (5512 layout). */
export interface DocSubheading {
  kind: "subheading";
  text: string;
}

/** An unordered list, rendered without the "• " prefix bulletParagraphs adds (5512 layout). */
export interface DocList {
  kind: "list";
  items: string[];
}

/** A multi-column table with a header row, as laid out in a teacher's sample form. */
export interface DocGrid {
  kind: "grid";
  header: string[];
  rows: string[][];
}

export type DocBlock = DocParagraph | DocTable | DocSubheading | DocList | DocGrid;

/** A numbered top-level section, e.g. "I. Yêu cầu cần đạt". An empty heading renders no heading line. */
export interface DocSection {
  heading: string;
  blocks: DocBlock[];
}

export interface DocumentModel {
  /** Header metadata block, rendered before any numbered section. */
  headerLines: string[];
  sections: DocSection[];
}

/** Caller-supplied metadata not present on `LessonPlanV1` itself (school/teacher come from the org's profile data, not the plan). */
export interface DocHeader {
  schoolName?: string;
  teacherName?: string;
  subject: string;
  grade: number;
  title: string;
  durationMinutes: number;
}

function paragraph(text: string): DocParagraph {
  return { kind: "paragraph", text };
}

/** Renders a bulleted list as one paragraph per item ("• " prefix), preserving each string's Vietnamese text exactly. */
function bulletParagraphs(items: string[]): DocParagraph[] {
  return items.map((item) => paragraph(`• ${item}`));
}

function buildHeaderLines(header: DocHeader): string[] {
  const lines: string[] = [];
  if (header.schoolName) lines.push(`Trường: ${header.schoolName}`);
  if (header.teacherName) lines.push(`Giáo viên: ${header.teacherName}`);
  lines.push(`Môn học: ${header.subject}`);
  lines.push(`Lớp: ${header.grade}`);
  lines.push(`Bài dạy: ${header.title}`);
  lines.push(`Thời lượng: ${header.durationMinutes} phút`);
  return lines;
}

function buildObjectivesSection(plan: LessonPlanV1): DocSection {
  return {
    heading: "I. Yêu cầu cần đạt",
    blocks: bulletParagraphs(plan.objectives.map((o) => o.text)),
  };
}

function buildPreparationSection(plan: LessonPlanV1): DocSection {
  return {
    heading: "II. Đồ dùng dạy học",
    blocks: [
      paragraph("Giáo viên:"),
      ...bulletParagraphs(plan.preparation.teacher),
      paragraph("Học sinh:"),
      ...bulletParagraphs(plan.preparation.students),
    ],
  };
}

function buildActivityTable(activity: LessonPlanV1["activities"][number]): DocTable {
  return {
    kind: "table",
    rows: [
      { label: "Hoạt động của giáo viên", lines: activity.teacherActions },
      { label: "Hoạt động của học sinh", lines: activity.studentActions },
      { label: "Sản phẩm", lines: activity.expectedProducts },
      {
        label: "Đánh giá",
        lines: [
          ...activity.assessment.method.map((m) => `Phương pháp: ${m}`),
          ...activity.assessment.evidence.map((e) => `Minh chứng: ${e}`),
        ],
      },
    ],
  };
}

function buildProcessSection(plan: LessonPlanV1): DocSection {
  const blocks: DocBlock[] = [];
  for (const activity of plan.activities) {
    blocks.push(paragraph(`${activity.title} (${activity.durationMinutes} phút)`));
    blocks.push(buildActivityTable(activity));
  }
  return { heading: "III. Tiến trình bài dạy", blocks };
}

function buildAssessmentSection(plan: LessonPlanV1): DocSection {
  return {
    heading: "IV. Đánh giá",
    blocks: [
      paragraph("Trong giờ học:"),
      ...bulletParagraphs(plan.assessment.duringLesson),
      paragraph("Sau giờ học:"),
      ...bulletParagraphs(plan.assessment.afterLesson),
    ],
  };
}

/**
 * Pure mapping `LessonPlanV1 → DocumentModel`. Deterministic (same input
 * always produces the same output) and derives ONLY from `plan` + `header`
 * — never re-formats or summarizes via an LLM. Section order is fixed:
 * header metadata → I. Yêu cầu cần đạt → II. Đồ dùng dạy học → III. Tiến
 * trình bài dạy (one table per activity) → IV. Đánh giá.
 */
export function toDocumentModel(plan: LessonPlanV1, header: DocHeader): DocumentModel {
  return {
    headerLines: buildHeaderLines(header),
    sections: [
      buildObjectivesSection(plan),
      buildPreparationSection(plan),
      buildProcessSection(plan),
      buildAssessmentSection(plan),
    ],
  };
}

// ---------------------------------------------------------------------------
// v2 (Công văn 5512 / KHBD) mapping
// ---------------------------------------------------------------------------

function subheading(text: string): DocSubheading {
  return { kind: "subheading", text };
}

function list(items: string[]): DocList {
  return { kind: "list", items };
}

function buildObjectivesSectionV2(plan: LessonPlanV2): DocSection {
  return {
    heading: "I. MỤC TIÊU",
    blocks: [
      subheading("1. Về kiến thức"),
      list(plan.objectives.knowledge),
      subheading("2. Về năng lực"),
      paragraph("Năng lực chung:"),
      list(plan.objectives.competencies.general.map((c) => `${c.name}: ${c.text}`)),
      paragraph("Năng lực đặc thù:"),
      list(plan.objectives.competencies.specific.map((c) => `${c.name}: ${c.text}`)),
      subheading("3. Về phẩm chất"),
      list(plan.objectives.qualities.map((q) => `${q.name}: ${q.text}`)),
    ],
  };
}

function buildMaterialsSectionV2(plan: LessonPlanV2): DocSection {
  return {
    heading: "II. THIẾT BỊ DẠY HỌC VÀ HỌC LIỆU",
    blocks: [
      paragraph("Giáo viên:"),
      list(plan.materials.teacher),
      paragraph("Học sinh:"),
      list(plan.materials.students),
    ],
  };
}

/** Prefixes each organization step's lines with its Vietnamese label, per the d) Tổ chức thực hiện cell spec. */
function buildOrganizationLines(organization: LessonActivityV2["organization"]): string[] {
  return [
    ...organization.transfer.map((s) => `Chuyển giao nhiệm vụ: ${s}`),
    ...organization.perform.map((s) => `Thực hiện nhiệm vụ: ${s}`),
    ...organization.report.map((s) => `Báo cáo, thảo luận: ${s}`),
    ...organization.conclude.map((s) => `Kết luận, nhận định: ${s}`),
  ];
}

function buildActivityTableV2(activity: LessonActivityV2): DocTable {
  return {
    kind: "table",
    rows: [
      { label: "a) Mục tiêu", lines: activity.objective },
      { label: "b) Nội dung", lines: activity.content },
      { label: "c) Sản phẩm", lines: activity.product },
      { label: "d) Tổ chức thực hiện", lines: buildOrganizationLines(activity.organization) },
    ],
  };
}

function buildProcessSectionV2(plan: LessonPlanV2): DocSection {
  const blocks: DocBlock[] = [];
  for (const activity of plan.activities) {
    blocks.push(subheading(activity.title));
    blocks.push(buildActivityTableV2(activity));
  }
  return { heading: "III. TIẾN TRÌNH DẠY HỌC", blocks };
}

/**
 * Pure mapping `LessonPlanV2 → DocumentModel` for the Công văn 5512 (KHBD)
 * layout. Deterministic, derives ONLY from `plan` + `header`. Section order
 * is fixed: header metadata → I. MỤC TIÊU (kiến thức / năng lực / phẩm chất)
 * → II. THIẾT BỊ DẠY HỌC VÀ HỌC LIỆU → III. TIẾN TRÌNH DẠY HỌC (one
 * subheading + a/b/c/d table per activity).
 */
export function toDocumentModelV2(plan: LessonPlanV2, header: DocHeader): DocumentModel {
  return {
    headerLines: buildHeaderLines(header),
    sections: [buildObjectivesSectionV2(plan), buildMaterialsSectionV2(plan), buildProcessSectionV2(plan)],
  };
}

// ---------------------------------------------------------------------------
// lesson-plan-custom-v1 (teacher's own sample form) mapping
// ---------------------------------------------------------------------------

function splitLines(value: string): string[] {
  return value.split("\n").map((line) => line.trimEnd()).filter((line, index, lines) => line.length > 0 || (index > 0 && index < lines.length - 1));
}

function customNodeBlocks(node: LessonFormNode): DocBlock[] {
  switch (node.kind) {
    case "section":
      return [subheading(node.title), ...node.children.flatMap(customNodeBlocks)];
    case "field": {
      const lines = splitLines(node.value);
      if (!node.multiline && node.label) {
        return [{ kind: "paragraph", text: `${node.label}: ${lines.join(" ")}`.trimEnd() }];
      }
      const label: DocBlock[] = node.label ? [{ kind: "paragraph", text: node.label, bold: true }] : [];
      return [...label, ...(lines.length > 0 ? lines.map(paragraph) : [paragraph("")])];
    }
    case "table": {
      const hasRowLabels = node.rows.some((row) => row.label !== null);
      const grid: DocGrid = {
        kind: "grid",
        header: [...(hasRowLabels ? [""] : []), ...node.columns.map((column) => column.title)],
        rows: node.rows.map((row) => [...(hasRowLabels ? [row.label ?? ""] : []), ...row.cells]),
      };
      return [...(node.label ? [{ kind: "paragraph", text: node.label, bold: true } satisfies DocParagraph] : []), grid];
    }
    case "repeat":
      return node.items.flatMap((item) => [subheading(item.title), ...item.children.flatMap(customNodeBlocks)]);
  }
}

/**
 * Pure mapping `LessonPlanCustomV1 → DocumentModel`. Keeps the teacher's form
 * order exactly: every top-level section becomes a document section, and runs
 * of top-level fields/tables (e.g. "Tên bài dạy", "Thời gian thực hiện") become
 * an untitled section in place. The standard header lines are only added when
 * the form has no info lines of its own, so they are never printed twice.
 */
export function toDocumentModelCustom(plan: LessonPlanCustomV1, header: DocHeader): DocumentModel {
  const sections: DocSection[] = [];
  let loose: DocBlock[] = [];
  const flushLoose = () => {
    if (loose.length > 0) sections.push({ heading: "", blocks: loose });
    loose = [];
  };
  for (const node of plan.nodes) {
    if (node.kind === "section") {
      flushLoose();
      sections.push({ heading: node.title, blocks: node.children.flatMap(customNodeBlocks) });
    } else {
      loose.push(...customNodeBlocks(node));
    }
  }
  flushLoose();
  const hasOwnInfoLines = JSON.stringify(plan.nodes).includes('"bind":"');
  return { headerLines: hasOwnInfoLines ? [] : buildHeaderLines(header), sections };
}

/** Dispatches on `plan.schemaVersion`: v2 renders the 5512 layout, custom renders the teacher's form, anything else falls back to v1. */
export function toDocumentModelForVersion(
  plan: LessonPlanV1 | LessonPlanV2 | LessonPlanCustomV1,
  header: DocHeader
): DocumentModel {
  if (plan.schemaVersion === "lesson-plan-v2") return toDocumentModelV2(plan, header);
  if (plan.schemaVersion === "lesson-plan-custom-v1") return toDocumentModelCustom(plan, header);
  return toDocumentModel(plan, header);
}
