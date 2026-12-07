import { describe, it, expect } from "vitest";
import { toDocxFilename } from "../lib/artifacts/resolve-download.js";

describe("toDocxFilename", () => {
  it("slugifies a Vietnamese lesson title into an ASCII .docx name (strips diacritics, đ→d)", () => {
    expect(toDocxFilename("Phương trình đường thẳng trong không gian")).toBe(
      "phuong-trinh-duong-thang-trong-khong-gian.docx"
    );
  });

  it("collapses separators/punctuation and trims edge hyphens", () => {
    expect(toDocxFilename("Toán · Lớp 12")).toBe("toan-lop-12.docx");
  });

  it("always ends in .docx so the browser saves a real Word file (root cause of the wrong-format bug)", () => {
    expect(toDocxFilename("Bài 1")).toMatch(/\.docx$/);
  });

  it("falls back to giao-an.docx for empty/nullish/symbol-only titles", () => {
    expect(toDocxFilename("")).toBe("giao-an.docx");
    expect(toDocxFilename(null)).toBe("giao-an.docx");
    expect(toDocxFilename(undefined)).toBe("giao-an.docx");
    expect(toDocxFilename("!!! ---")).toBe("giao-an.docx");
  });

  it("caps the slug length so the filename stays reasonable", () => {
    const long = "a".repeat(200);
    const name = toDocxFilename(long);
    expect(name.length).toBeLessThanOrEqual(80 + ".docx".length);
    expect(name.endsWith(".docx")).toBe(true);
  });
});
