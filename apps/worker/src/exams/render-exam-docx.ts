import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import JSZip from "jszip";
import { lineRuns } from "../jobs/docx-math.js";
import {
  CHOICE_LABELS,
  blueprintSummary,
  type ExamBlueprintV1,
  type ExamQuestionV1,
  type ExamV1,
  type ExamVariantOutput,
} from "@soanday/domain";

/**
 * Bộ hồ sơ đề kiểm tra mà tổ chuyên môn yêu cầu nộp: đề cho học sinh, hướng dẫn
 * chấm, bảng ma trận, bản đặc tả — gói trong một tệp .zip.
 *
 * Bốn tài liệu dựng từ cùng một `ExamV1` nên không thể lệch nhau. Mỗi mã đề có
 * đề và hướng dẫn chấm RIÊNG, vì đảo câu xong thì "Câu 3" của mã 101 không còn
 * là "Câu 3" của mã 102 — dùng chung một hướng dẫn chấm là chấm sai cả lớp.
 *
 * Tên tệp trong .zip cố ý không dấu: tên có dấu đi qua Windows, email và máy in
 * của trường thường về thành ký tự hỏng.
 */

const STATEMENT_LABELS = ["a", "b", "c", "d"] as const;

const FORMAT_LABEL: Record<string, string> = {
  multiple_choice: "Trắc nghiệm",
  true_false_group: "Đúng/Sai 4 ý",
  short_answer: "Trả lời ngắn",
  essay: "Tự luận",
};

export async function renderExamBundle(exam: ExamV1, blueprint?: ExamBlueprintV1): Promise<Buffer> {
  const zip = new JSZip();

  for (const variant of exam.variants) {
    zip.file(`De-ma-${variant.code}.docx`, await renderPaper(exam, variant));
    zip.file(`Huong-dan-cham-ma-${variant.code}.docx`, await renderMarkingGuide(exam, variant));
  }
  zip.file("Ma-tran-de.docx", blueprint
    ? await renderMatrix(exam, blueprint)
    : await renderMatrixFromSpecification(exam));
  zip.file("Ban-dac-ta.docx", await renderSpecification(exam));

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** Đầu trang chuẩn của một đề kiểm tra. */
function paperHeader(exam: ExamV1, variantCode: string): Paragraph[] {
  return [
    new Paragraph({ text: exam.title.toUpperCase(), heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: `Thời gian làm bài: ${exam.durationMinutes} phút (không kể thời gian phát đề)`, italics: true })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: `Mã đề ${variantCode}`, bold: true })],
    }),
    new Paragraph({ text: "" }),
  ];
}

async function renderPaper(exam: ExamV1, variant: ExamVariantOutput): Promise<Buffer> {
  const children: Paragraph[] = [...paperHeader(exam, variant.code)];

  for (const section of variant.sections) {
    children.push(new Paragraph({ children: [new TextRun({ text: section.title, bold: true })] }));
    for (const item of section.items) children.push(...questionParagraphs(item.number, item.question));
    children.push(new Paragraph({ text: "" }));
  }
  children.push(new Paragraph({
    children: [new TextRun({ text: "--- HẾT ---", italics: true })],
    alignment: AlignmentType.CENTER,
  }));

  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}

/**
 * Model viết công thức bằng `$…$` (đôi khi `$$…$$` hay `\[…\]`), còn bộ dựng
 * công thức Word dùng chung chỉ đọc `\(…\)`. Quy về một dạng rồi mới dựng —
 * không thì giáo viên in đề ra thấy "$x^2 - 4$" nằm giữa câu hỏi.
 */
const DISPLAY_DOLLAR = /\$\$([^$]+?)\$\$/gu;
const DISPLAY_BRACKET = /\\\[([\s\S]+?)\\\]/gu;
const INLINE_DOLLAR = /(?<!\\)\$([^$\n]+?)\$/gu;

/**
 * Bộ đọc LaTeX dùng chung chỉ biết phân số, luỹ thừa, căn, ngoặc và `\cdot`,
 * `\times`; gặp ký hiệu khác nó trả chuỗi thô. Đề kiểm tra thì dùng ký hiệu
 * liên tục (≤, ≥, ±, độ, tam giác…), nên đổi sẵn sang ký tự Unicode trong phạm
 * vi công thức. Lệnh dài đứng trước lệnh ngắn cùng tiền tố (`\leq` trước `\le`).
 */
const MATH_SYMBOLS: readonly (readonly [string, string])[] = [
  // `⋮` là dấu "chia hết cho" trong sách giáo khoa Việt Nam, không phải dấu ba chấm dọc.
  ["\\vdots", "⋮"], ["\\ldots", "…"], ["\\cdots", "⋯"], ["\\dots", "…"],
  ["\\leq", "≤"], ["\\geq", "≥"], ["\\neq", "≠"], ["\\le", "≤"], ["\\ge", "≥"], ["\\ne", "≠"],
  ["\\pm", "±"], ["\\mp", "∓"], ["\\div", "÷"], ["\\approx", "≈"], ["\\equiv", "≡"],
  ["\\circ", "°"], ["\\degree", "°"], ["\\infty", "∞"],
  ["\\in", "∈"], ["\\notin", "∉"], ["\\subset", "⊂"], ["\\cup", "∪"], ["\\cap", "∩"], ["\\emptyset", "∅"],
  ["\\perp", "⊥"], ["\\parallel", "∥"], ["\\angle", "∠"], ["\\triangle", "△"], ["\\Rightarrow", "⇒"], ["\\Leftrightarrow", "⇔"],
  ["\\alpha", "α"], ["\\beta", "β"], ["\\gamma", "γ"], ["\\Delta", "Δ"], ["\\delta", "δ"], ["\\pi", "π"], ["\\varphi", "φ"], ["\\lambda", "λ"],
  ["\\,", " "], ["\\;", " "], ["\\!", ""],
];

/** Tập số: `\mathbb{Z}` và `\mathbb Z` đều ra ℤ. */
const NUMBER_SETS: Record<string, string> = { N: "ℕ", Z: "ℤ", Q: "ℚ", R: "ℝ", C: "ℂ" };

function replaceSymbols(body: string): string {
  let result = body.replace(/\\mathbb\s*(?:\{\s*([A-Z])\s*\}|([A-Z]))/gu, (match, braced?: string, bare?: string) =>
    NUMBER_SETS[braced ?? bare ?? ""] ?? match);
  for (const [command, symbol] of MATH_SYMBOLS) {
    // Không nuốt lệnh dài hơn: `\in` không được ăn vào `\infty` hay `\int`.
    const escaped = command.replace(/[\\^$.|?*+()[\]{}]/gu, "\\$&");
    const boundary = /[a-zA-Z]$/u.test(command) ? "(?![a-zA-Z])" : "";
    result = result.replace(new RegExp(escaped + boundary, "gu"), symbol);
  }
  return result;
}

export function normalizeMathDelimiters(text: string): string {
  const wrap = (_match: string, body: string) => `\\(${replaceSymbols(body)}\\)`;
  return text
    .replace(DISPLAY_DOLLAR, wrap)
    .replace(DISPLAY_BRACKET, wrap)
    .replace(INLINE_DOLLAR, wrap)
    // Công thức đã viết sẵn dạng `\(…\)` cũng cần đổi ký hiệu.
    .replace(/\\\(([\s\S]+?)\\\)/gu, (_match, body: string) => `\\(${replaceSymbols(body)}\\)`);
}

function mathRuns(text: string, bold = false) {
  return lineRuns(normalizeMathDelimiters(text), bold);
}

/** Câu hỏi in cho học sinh: KHÔNG đáp án, KHÔNG lời giải. */
function questionParagraphs(number: number, question: ExamQuestionV1): Paragraph[] {
  const label = question.format === "essay" ? "Bài" : "Câu";
  const points = question.format === "essay" ? ` (${formatPoints(question.points)} điểm)` : "";
  const lines: Paragraph[] = [
    new Paragraph({
      children: [
        new TextRun({ text: `${label} ${number}.${points} `, bold: true }),
        ...mathRuns(question.prompt),
      ],
    }),
  ];

  if (question.format === "multiple_choice") {
    lines.push(new Paragraph({
      children: question.choices.flatMap((choice, index) => [
        new TextRun({ text: `${index === 0 ? "" : "    "}${CHOICE_LABELS[index] ?? index + 1}. ` }),
        ...mathRuns(choice),
      ]),
    }));
  }
  if (question.format === "true_false_group") {
    for (const [index, statement] of question.statements.entries()) {
      lines.push(new Paragraph({
        children: [new TextRun({ text: `${STATEMENT_LABELS[index] ?? index + 1}) ` }), ...mathRuns(statement.text)],
        bullet: { level: 0 },
      }));
    }
  }
  if (question.format === "short_answer") {
    lines.push(new Paragraph({ children: [new TextRun({ text: "Trả lời: ……………………………………", italics: true })] }));
  }
  return lines;
}

async function renderMarkingGuide(exam: ExamV1, variant: ExamVariantOutput): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [
    new Paragraph({
      text: `HƯỚNG DẪN CHẤM — ${exam.title.toUpperCase()}`,
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
    }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `Mã đề ${variant.code}`, bold: true })] }),
    new Paragraph({ text: "" }),
    table(
      ["Câu", "Đáp án", "Điểm", "Giải thích"],
      variant.answerKey.map((entry) => [
        String(entry.number),
        entry.answer,
        formatPoints(entry.points),
        entry.explanation,
      ]),
    ),
    new Paragraph({ text: "" }),
    new Paragraph({ children: [new TextRun({ text: `Tổng điểm toàn bài: ${formatPoints(exam.totalPoints)}`, bold: true })] }),
  ];
  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}

/**
 * Bảng ma trận đúng hình dạng tổ chuyên môn quen đọc: hàng là chủ đề, cột là
 * mức độ, ô ghi "số câu (số điểm)".
 */
async function renderMatrix(exam: ExamV1, blueprint: ExamBlueprintV1): Promise<Buffer> {
  const summary = blueprintSummary(blueprint);
  const levels = [...new Set(blueprint.cells.map((cell) => cell.cognitiveLevel))];
  const topicName = new Map(blueprint.topics.map((topic) => [topic.id, topic.name]));

  const rows = blueprint.topics.map((topic) => {
    const cells = levels.map((level) => {
      const matching = blueprint.cells.filter((cell) => cell.topicId === topic.id && cell.cognitiveLevel === level);
      if (matching.length === 0) return "—";
      const count = matching.reduce((sum, cell) => sum + cell.questionCount, 0);
      const points = matching.reduce((sum, cell) => sum + cell.questionCount * cell.pointsPerQuestion, 0);
      return `${count} câu (${formatPoints(points)}đ)`;
    });
    const topicPoints = blueprint.cells
      .filter((cell) => cell.topicId === topic.id)
      .reduce((sum, cell) => sum + cell.questionCount * cell.pointsPerQuestion, 0);
    return [topicName.get(topic.id) ?? topic.id, ...cells, formatPoints(topicPoints)];
  });

  const totalRow = ["Tổng", ...levels.map((level) => `${formatPoints(summary.pointsByLevel[level] ?? 0)}đ`), formatPoints(summary.totalPoints)];
  const percentRow = ["Tỉ lệ", ...levels.map((level) => `${summary.percentByLevel[level] ?? 0}%`), "100%"];

  const children: (Paragraph | Table)[] = [
    new Paragraph({ text: "MA TRẬN ĐỀ KIỂM TRA", heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: exam.title, italics: true })] }),
    new Paragraph({ text: "" }),
    table(["Chủ đề / Mạch nội dung", ...levels, "Điểm"], [...rows, totalRow, percentRow]),
    new Paragraph({ text: "" }),
    new Paragraph({
      children: [new TextRun({
        text: `Tổng: ${summary.totalQuestions} câu — ${formatPoints(summary.totalPoints)} điểm. `
          + `Trắc nghiệm ${formatPoints(summary.objectivePoints)}đ, tự luận ${formatPoints(summary.essayPoints)}đ.`,
      })],
    }),
  ];
  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}

/**
 * Khi không có ma trận gốc, dựng lại bảng từ bản đặc tả — vẫn đúng số câu và số
 * điểm THỰC của đề đã sinh.
 */
async function renderMatrixFromSpecification(exam: ExamV1): Promise<Buffer> {
  const levels = [...new Set(exam.specification.map((row) => row.cognitiveLevel))];
  const topics = [...new Set(exam.specification.map((row) => row.topicName))];

  const rows = topics.map((topicName) => {
    const cells = levels.map((level) => {
      const matching = exam.specification.filter((row) => row.topicName === topicName && row.cognitiveLevel === level);
      if (matching.length === 0) return "—";
      const count = matching.reduce((sum, row) => sum + row.questionNumbers.length, 0);
      const points = matching.reduce((sum, row) => sum + row.points, 0);
      return `${count} câu (${formatPoints(points)}đ)`;
    });
    const topicPoints = exam.specification
      .filter((row) => row.topicName === topicName)
      .reduce((sum, row) => sum + row.points, 0);
    return [topicName, ...cells, formatPoints(topicPoints)];
  });

  const children: (Paragraph | Table)[] = [
    new Paragraph({ text: "MA TRẬN ĐỀ KIỂM TRA", heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: exam.title, italics: true })] }),
    new Paragraph({ text: "" }),
    table(["Chủ đề / Mạch nội dung", ...levels, "Điểm"], rows),
  ];
  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}

/** Bản đặc tả: mỗi ô ma trận ứng với câu số mấy trong mã đề gốc. */
async function renderSpecification(exam: ExamV1): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [
    new Paragraph({ text: "BẢN ĐẶC TẢ ĐỀ KIỂM TRA", heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: exam.title, italics: true })] }),
    new Paragraph({ text: "" }),
    table(
      ["Chủ đề", "Mức độ", "Hình thức", "Câu số (mã 101)", "Điểm"],
      exam.specification.map((row) => [
        row.topicName,
        row.cognitiveLevel,
        FORMAT_LABEL[row.format] ?? row.format,
        row.questionNumbers.length > 0 ? row.questionNumbers.join(", ") : "—",
        formatPoints(row.points),
      ]),
    ),
  ];

  // Thiếu câu thì PHẢI ghi vào hồ sơ, không giấu: tổ chuyên môn đọc bản đặc tả
  // để biết đề có phủ đủ ma trận không.
  if (exam.shortages.length > 0) {
    // Gọi chủ đề bằng TÊN, không bằng mã nội bộ: "t2" vô nghĩa với người đọc tài
    // liệu này. Bản đặc tả luôn mang sẵn cặp mã–tên nên không cần tra đâu khác.
    const topicName = new Map(exam.specification.map((row) => [row.topicId, row.topicName]));

    children.push(new Paragraph({ text: "" }));
    children.push(new Paragraph({
      children: [new TextRun({ text: "Lưu ý: ngân hàng câu hỏi chưa đủ câu cho một số ô, đề sinh ra còn thiếu:", bold: true })],
    }));
    for (const shortage of exam.shortages) {
      const name = topicName.get(shortage.topicId) ?? shortage.topicId;
      children.push(new Paragraph({
        text: `${name} · ${shortage.cognitiveLevel} · ${FORMAT_LABEL[shortage.format] ?? shortage.format}: cần ${shortage.needed}, có ${shortage.available}`,
        bullet: { level: 0 },
      }));
    }
  }

  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}

function table(headers: readonly string[], rows: readonly (readonly string[])[]): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map((header) => new TableCell({
          children: [new Paragraph({ children: [new TextRun({ text: header, bold: true })] })],
        })),
      }),
      ...rows.map((row) => new TableRow({
        children: row.map((cell) => new TableCell({ children: [new Paragraph({ children: mathRuns(cell) })] })),
      })),
    ],
  });
}

/** Điểm viết kiểu Việt Nam: 0,25 chứ không phải 0.25. */
function formatPoints(value: number): string {
  const fixed = (Math.round(value * 100) / 100).toFixed(2);
  const trimmed = fixed.includes(".") ? fixed.replace(/0+$/u, "").replace(/\.$/u, "") : fixed;
  return trimmed.replace(".", ",");
}
