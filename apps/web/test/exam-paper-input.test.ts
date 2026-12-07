import { describe, expect, it } from "vitest";
import {
  EXAM_PAPER_ACCEPTED_MIME,
  MAX_EXAM_PAPER_BYTES,
  examExtractJobId,
  examPaperStoragePath,
  parseExamPaperUpload,
  parseExamQuestionPatch,
  parseExamQuestionFilters,
  sortCognitiveLevels,
} from "../lib/exams/paper-input.js";

function fileOf(name: string, type: string, size: number): File {
  const file = new File([new Uint8Array(1)], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("parseExamPaperUpload", () => {
  it("accepts a PDF within the size limit", () => {
    const result = parseExamPaperUpload(fileOf("GK1-Toan8.pdf", "application/pdf", 1_000_000));
    expect(result.ok).toBe(true);
  });

  it("accepts a Word document", () => {
    const result = parseExamPaperUpload(fileOf("de-on-tap.docx", EXAM_PAPER_ACCEPTED_MIME[1]!, 500_000));
    expect(result.ok).toBe(true);
  });

  it("rejects a spreadsheet, which is never an exam paper", () => {
    const result = parseExamPaperUpload(fileOf("bang-diem.xlsx", "application/vnd.ms-excel", 1000));
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toBe("unsupported_type");
  });

  it("rejects a file over the twenty-megabyte limit the bucket also enforces", () => {
    const result = parseExamPaperUpload(fileOf("qua-nang.pdf", "application/pdf", MAX_EXAM_PAPER_BYTES + 1));
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toBe("file_too_large");
  });

  it("rejects an empty file", () => {
    const result = parseExamPaperUpload(fileOf("rong.pdf", "application/pdf", 0));
    expect(result.ok).toBe(false);
  });

  it("keeps the teacher's filename so they recognise the paper in the list", () => {
    const result = parseExamPaperUpload(fileOf("GK1-Toán 8 — Lê Quý Đôn.pdf", "application/pdf", 1000));
    expect(result.ok && result.value.filename).toBe("GK1-Toán 8 — Lê Quý Đôn.pdf");
  });
});

describe("examPaperStoragePath", () => {
  it("files every paper under the owner's own folder", () => {
    const path = examPaperStoragePath("user-1", "paper-9", "de.pdf");
    expect(path.startsWith("user-1/")).toBe(true);
  });

  it("keeps the extension so the bucket's mime check and downloads behave", () => {
    expect(examPaperStoragePath("user-1", "paper-9", "de.pdf").endsWith(".pdf")).toBe(true);
  });

  it("does not let a crafted filename climb out of the owner's folder", () => {
    const path = examPaperStoragePath("user-1", "paper-9", "../../etc/passwd.pdf");
    expect(path.includes("..")).toBe(false);
    expect(path.startsWith("user-1/")).toBe(true);
  });
});

describe("sortCognitiveLevels", () => {
  it("orders secondary levels from easiest to hardest, as the matrix is read", () => {
    expect(sortCognitiveLevels(["VD", "NB", "VDC", "TH"])).toEqual(["NB", "TH", "VD", "VDC"]);
  });

  it("orders the three primary levels of Thông tư 27 in their own sequence", () => {
    expect(sortCognitiveLevels(["M3", "M1", "M2"])).toEqual(["M1", "M2", "M3"]);
  });

  it("keeps an unknown code rather than dropping the column silently", () => {
    expect(sortCognitiveLevels(["TH", "XX", "NB"])).toEqual(["NB", "TH", "XX"]);
  });
});

describe("examExtractJobId", () => {
  it("never contains a colon, which BullMQ rejects in a custom job id", () => {
    expect(examExtractJobId("11111111-1111-4111-8111-111111111111")).not.toContain(":");
  });

  it("stays unique per paper, so two uploads do not share one job", () => {
    expect(examExtractJobId("paper-a")).not.toBe(examExtractJobId("paper-b"));
  });

  it("repeats for the same paper, so a retried upload does not double-queue", () => {
    expect(examExtractJobId("paper-a")).toBe(examExtractJobId("paper-a"));
  });
});

describe("parseExamQuestionFilters", () => {
  it("defaults to the questions that still need the teacher's eye", () => {
    const filters = parseExamQuestionFilters(new URLSearchParams());
    expect(filters.reviewStatus).toBe("needs_review");
  });

  it("accepts an explicit request for every question", () => {
    const filters = parseExamQuestionFilters(new URLSearchParams({ reviewStatus: "all" }));
    expect(filters.reviewStatus).toBe("all");
  });

  it("ignores a review status that is not one of ours", () => {
    const filters = parseExamQuestionFilters(new URLSearchParams({ reviewStatus: "deleted" }));
    expect(filters.reviewStatus).toBe("needs_review");
  });

  it("passes through a topic filter trimmed", () => {
    const filters = parseExamQuestionFilters(new URLSearchParams({ topic: "  Tứ giác  " }));
    expect(filters.topic).toBe("Tứ giác");
  });
});

describe("parseExamQuestionPatch", () => {
  it("accepts a teacher correcting the topic the AI guessed", () => {
    const result = parseExamQuestionPatch({ topic: "Định lí Pythagore" });
    expect(result.ok).toBe(true);
  });

  it("accepts approving a question without changing anything else", () => {
    const result = parseExamQuestionPatch({ reviewStatus: "approved" });
    expect(result.ok && result.value.reviewStatus).toBe("approved");
  });

  it("rejects an empty patch, which would be a pointless write", () => {
    expect(parseExamQuestionPatch({}).ok).toBe(false);
  });

  it("rejects a cognitive level outside the circulars", () => {
    expect(parseExamQuestionPatch({ cognitiveLevel: "M9" }).ok).toBe(false);
  });

  it("rejects a blank topic, because the blueprint files questions by topic", () => {
    expect(parseExamQuestionPatch({ topic: "   " }).ok).toBe(false);
  });

  it("refuses to let the client rewrite the question body wholesale", () => {
    expect(parseExamQuestionPatch({ body: { hacked: true } }).ok).toBe(false);
  });
});
