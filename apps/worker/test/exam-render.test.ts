import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildExam, parseExamBlueprint, type ExamBlueprintV1, type ExamQuestionV1 } from "@soanday/domain";
import { normalizeMathDelimiters, renderExamBundle } from "../src/exams/render-exam-docx.js";

const blueprint: ExamBlueprintV1 = (() => {
  const parsed = parseExamBlueprint({
    schemaVersion: "exam-blueprint-v1",
    title: "Đề kiểm tra giữa học kì I — Toán 8",
    educationLevel: "lower_secondary",
    assessmentType: "midterm",
    durationMinutes: 90,
    periodsPerYear: 140,
    totalPoints: 10,
    topics: [
      { id: "t1", name: "Hằng đẳng thức đáng nhớ" },
      { id: "t2", name: "Định lí Pythagore" },
    ],
    cells: [
      { topicId: "t1", cognitiveLevel: "NB", format: "multiple_choice", questionCount: 2, pointsPerQuestion: 0.25 },
      { topicId: "t2", cognitiveLevel: "TH", format: "true_false_group", questionCount: 1, pointsPerQuestion: 1 },
      { topicId: "t2", cognitiveLevel: "VD", format: "essay", questionCount: 1, pointsPerQuestion: 8.5 },
    ],
  });
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return parsed.value;
})();

const questions: ExamQuestionV1[] = [
  {
    id: "mc-1", format: "multiple_choice", topic: "Hằng đẳng thức đáng nhớ", cognitiveLevel: "NB", points: 0.25,
    prompt: "Khai triển (x + 3)² ta được:", choices: ["x² + 9", "x² + 6x + 9", "x² + 3x + 9", "x² − 6x + 9"],
    correctChoiceIndex: 1, explanation: "Áp dụng (a + b)².", provenance: { kind: "extracted" },
  },
  {
    id: "mc-2", format: "multiple_choice", topic: "Hằng đẳng thức đáng nhớ", cognitiveLevel: "NB", points: 0.25,
    prompt: "Khai triển (x − 1)² ta được:", choices: ["x² − 1", "x² − 2x + 1", "x² + 2x + 1", "x² + 1"],
    correctChoiceIndex: 1, explanation: "Áp dụng (a − b)².", provenance: { kind: "extracted" },
  },
  {
    id: "tf-1", format: "true_false_group", topic: "Định lí Pythagore", cognitiveLevel: "TH", points: 1,
    prompt: "Cho tam giác ABC vuông tại A, AB = 6 cm, AC = 8 cm.",
    statements: [
      { text: "BC = 10 cm", isTrue: true },
      { text: "Chu vi bằng 24 cm", isTrue: true },
      { text: "Diện tích bằng 48 cm²", isTrue: false },
      { text: "Tam giác ABC đều", isTrue: false },
    ],
    explanation: "BC = 10; S = 24 cm².", provenance: { kind: "extracted" },
  },
  {
    id: "es-1", format: "essay", topic: "Định lí Pythagore", cognitiveLevel: "VD", points: 8.5,
    prompt: "Một chiếc thang dài 5 m dựa vào tường, chân thang cách chân tường 3 m. Tính chiều cao đầu thang.",
    gradingSteps: [
      { text: "Nhận ra tam giác vuông", points: 4 },
      { text: "Áp dụng định lí Pythagore, tính được 4 m", points: 4.5 },
    ],
    explanation: "√(5² − 3²) = 4 m.", provenance: { kind: "extracted" },
  },
];

const exam = buildExam({
  blueprint, questions, seed: "qa", variantCount: 2, shuffleQuestions: true, shuffleChoices: true,
});

describe("renderExamBundle", () => {
  it("packs one paper and one marking guide per exam code", async () => {
    const zip = await JSZip.loadAsync(await renderExamBundle(exam));
    const names = Object.keys(zip.files);
    expect(names).toContain("De-ma-101.docx");
    expect(names).toContain("De-ma-102.docx");
    expect(names).toContain("Huong-dan-cham-ma-101.docx");
    expect(names).toContain("Huong-dan-cham-ma-102.docx");
  });

  it("packs the matrix and the specification the department asks for", async () => {
    const zip = await JSZip.loadAsync(await renderExamBundle(exam));
    const names = Object.keys(zip.files);
    expect(names).toContain("Ma-tran-de.docx");
    expect(names).toContain("Ban-dac-ta.docx");
  });

  it("writes a real document into every entry, not an empty placeholder", async () => {
    const zip = await JSZip.loadAsync(await renderExamBundle(exam));
    for (const [name, entry] of Object.entries(zip.files)) {
      const bytes = await entry.async("uint8array");
      expect(bytes.byteLength, `${name} rỗng`).toBeGreaterThan(1000);
    }
  });

  it("keeps the explanations out of the student paper but inside the marking guide", async () => {
    const bundle = await JSZip.loadAsync(await renderExamBundle(exam));
    const textOf = async (name: string) => {
      const inner = await JSZip.loadAsync(await bundle.file(name)!.async("uint8array"));
      return inner.file("word/document.xml")!.async("string");
    };

    const paper = await textOf("De-ma-101.docx");
    const guide = await textOf("Huong-dan-cham-ma-101.docx");

    // Lời giải là thứ phân biệt hai bản. Phương án đúng thì VẪN phải nằm trong
    // đề (học sinh phải thấy đủ 4 phương án), nên không thể lấy nó làm dấu hiệu.
    expect(guide).toContain("Áp dụng");
    expect(paper).not.toContain("Áp dụng");
    expect(guide).toContain("Nhận ra tam giác vuông");
    expect(paper).not.toContain("Nhận ra tam giác vuông");
  });

  it("still prints every option of a multiple-choice question on the student paper", async () => {
    const bundle = await JSZip.loadAsync(await renderExamBundle(exam));
    const inner = await JSZip.loadAsync(await bundle.file("De-ma-101.docx")!.async("uint8array"));
    const paper = await inner.file("word/document.xml")!.async("string");
    for (const choice of ["x² + 9", "x² + 6x + 9", "x² + 3x + 9"]) {
      expect(paper).toContain(choice);
    }
  });

  it("names the short cells by topic, because the department reads this document", async () => {
    // Ngân hàng chỉ có 1 câu cho ô Hằng đẳng thức × NB, trong khi ma trận cần 2.
    const thin = buildExam({
      blueprint, questions: questions.slice(0, 1), seed: "qa",
      variantCount: 1, shuffleQuestions: false, shuffleChoices: false,
    });
    expect(thin.shortages.length).toBeGreaterThan(0);

    const bundle = await JSZip.loadAsync(await renderExamBundle(thin, blueprint));
    const inner = await JSZip.loadAsync(await bundle.file("Ban-dac-ta.docx")!.async("uint8array"));
    const spec = await inner.file("word/document.xml")!.async("string");

    expect(spec).toContain("Định lí Pythagore");
    // "t2" là mã nội bộ; in nó ra tài liệu nộp tổ chuyên môn là vô nghĩa với người đọc.
    expect(spec).not.toMatch(/>t\d+ · /u);
  });

  it("names files without Vietnamese diacritics, so they survive any file system", async () => {
    const zip = await JSZip.loadAsync(await renderExamBundle(exam));
    for (const name of Object.keys(zip.files)) {
      expect(name).toMatch(/^[A-Za-z0-9._-]+$/u);
    }
  });

  it("prints AI-written LaTeX as real Word equations, never as dollar signs on paper", async () => {
    const withMath = buildExam({
      blueprint,
      questions: questions.map((question) => question.id === "mc-1" && question.format === "multiple_choice"
        ? { ...question, prompt: "Biểu thức $x^2 - 4$ bằng:", choices: ["$(x - 2)(x + 2)$", "$(x - 2)^2$", "$\\frac{x}{2}$", "$x^2 + 4$"], correctChoiceIndex: 0, explanation: "Vì \\(a^2 - b^2 = (a - b)(a + b)\\)." }
        : question),
      seed: "math",
      variantCount: 1,
      shuffleQuestions: false,
      shuffleChoices: false,
    });
    const bundle = await JSZip.loadAsync(await renderExamBundle(withMath));
    const xmlOf = async (name: string) => {
      const inner = await JSZip.loadAsync(await bundle.file(name)!.async("uint8array"));
      return inner.file("word/document.xml")!.async("string");
    };
    const paper = await xmlOf("De-ma-101.docx");
    const guide = await xmlOf("Huong-dan-cham-ma-101.docx");

    expect(paper).toContain("<m:oMath");
    expect(paper).toContain("<m:f>");
    expect(paper).not.toContain("$");
    expect(guide).toContain("<m:oMath");
    expect(guide).not.toContain("\\(");
  });

  it("turns the symbols exam questions use into characters Word can print", () => {
    expect(normalizeMathDelimiters("Cho $x \\geq 0$ và $\\widehat{A} = 90^\\circ$, $a \\neq b$, $x^2 + \\dots + 9$"))
      .toBe("Cho \\(x ≥ 0\\) và \\(\\widehat{A} = 90^°\\), \\(a ≠ b\\), \\(x^2 + … + 9\\)");
  });

  it("keeps the Vietnamese divisibility sign and number-set letters", () => {
    expect(normalizeMathDelimiters("$A \\vdots 8$ với mọi $n \\in \\mathbb{Z}$, $x \\in \\mathbb R$"))
      .toBe("\\(A ⋮ 8\\) với mọi \\(n ∈ ℤ\\), \\(x ∈ ℝ\\)");
  });

  it("leaves a sentence without formulas untouched", () => {
    expect(normalizeMathDelimiters("Giá 10 USD, không có công thức.")).toBe("Giá 10 USD, không có công thức.");
  });
});
