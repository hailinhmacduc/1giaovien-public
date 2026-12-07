import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { chunkMaterialPages, chunkText, extractDocxText, extractMaterialPages, extractPdfText, extractPdfTextPages } from "../src/materials/material-text.js";

const PDF_FLATE_STREAM_LIMIT = 16 * 1024 * 1024;
const ZIP_ENTRY_LIMIT = 32 * 1024 * 1024;

describe("material text extraction", () => {
  it("extracts UTF-8 text and CSV through the MIME-dispatched path", async () => {
    await expect(extractMaterialPages(Buffer.from("Tiết 1\nPhép cộng"), "text/plain")).resolves.toEqual([
      { text: "Tiết 1\nPhép cộng", pageNumber: null },
    ]);
    await expect(extractMaterialPages(Buffer.from("Tên,Điểm\nAn,9"), "text/csv")).resolves.toEqual([
      { text: "Tên,Điểm\nAn,9", pageNumber: null },
    ]);
  });

  it("extracts every worksheet in XLSX as bounded text", async () => {
    const XLSX = await import("xlsx");
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Tên", "Điểm"], ["An", 9]]), "Lớp 3");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Bài", "Kết quả"], ["Phép cộng", "Đạt"]]), "Đáp án");
    const bytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;

    await expect(extractMaterialPages(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).resolves.toEqual([
      { text: "Lớp 3\nTên\tĐiểm\nAn\t9", pageNumber: null },
      { text: "Đáp án\nBài\tKết quả\nPhép cộng\tĐạt", pageNumber: null },
    ]);
  });

  it("extracts strings from a minimal PDF text stream", () => {
    const pdf = Buffer.from("BT /F1 12 Tf (Xin chao lop hoc) Tj ET", "latin1");
    expect(extractPdfText(pdf)).toContain("Xin chao lop hoc");
  });

  it("accepts the word stream inside literal, hex, and name tokens", () => {
    const pdf = Buffer.from("BT ( stream ) Tj ET /stream <73747265616d>", "latin1");
    expect(extractPdfText(pdf)).toContain("stream");
  });

  it("does not backtrack across an unmatched PDF text array", () => {
    const startedAt = performance.now();
    expect(extractPdfText(Buffer.from("[".repeat(100_000), "latin1"))).toBe("");
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });

  it("bounds malformed DCT fallback text scanning before PDF.js returns", async () => {
    const payload = Buffer.from("[".repeat(100_000), "latin1");
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${payload.length} /Filter /DCTDecode >>\nstream\n`),
      payload,
      Buffer.from("\nendstream\nendobj\n%%EOF"),
    ]);
    const startedAt = performance.now();
    await expect(extractPdfTextPages(pdf)).resolves.toEqual([]);
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });

  it("bounds empty and nonempty literals accumulated for a TJ array", () => {
    expect(() => extractPdfText(Buffer.from(`[${"()".repeat(50_001)}] TJ`, "latin1"))).toThrow("resource_limit_exceeded:pdfTextPieces");
    expect(() => extractPdfText(Buffer.from(`[${"(a)".repeat(50_001)}] TJ`, "latin1"))).toThrow("resource_limit_exceeded:pdfTextPieces");
  });

  it("bounds standalone Tj pieces even when their text bytes are small", () => {
    expect(() => extractPdfText(Buffer.from("(a) Tj ".repeat(50_001), "latin1"))).toThrow("resource_limit_exceeded:pdfTextPieces");
  });

  it("fails closed for excessive TJ literals in malformed bounded-DCT fallback", async () => {
    const payload = Buffer.from(`[${"()".repeat(50_001)}] TJ`, "latin1");
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${payload.length} /Filter /DCTDecode >>\nstream\n`),
      payload,
      Buffer.from("\nendstream\nendobj\n%%EOF"),
    ]);

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded:pdfTextPieces");
  });

  it("extracts text from a Flate-compressed PDF content stream and TJ arrays", () => {
    const stream = Buffer.from("BT\n[(Phép) -20 (cộng)] TJ\nET");
    const compressed = deflateSync(stream);
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`),
      compressed,
      Buffer.from("\nendstream\nendobj\n%%EOF"),
    ]);
    expect(extractPdfText(pdf)).toContain("Phép cộng");
  });

  it("allows a bounded direct DCT image stream through PDF preflight", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${jpeg.length} /Filter /DCTDecode /DecodeParms << /ColorTransform 1 >> >>\nstream\n`),
      jpeg,
      Buffer.from("\nendstream\nendobj\n%%EOF"),
    ]);

    await expect(extractPdfTextPages(pdf)).resolves.toEqual([]);
  });

  it("allows a bounded Flate then DCT image filter chain through PDF preflight", async () => {
    const compressed = deflateSync(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter [/FlateDecode /DCTDecode] /DecodeParms [null << /ColorTransform 1 >>] >>\nstream\n`),
      compressed,
      Buffer.from("\nendstream\nendobj\n%%EOF"),
    ]);

    await expect(extractPdfTextPages(pdf)).resolves.toEqual([]);
  });

  it("rejects a PDF Flate stream before unbounded expansion", () => {
    const stream = Buffer.from("x".repeat(PDF_FLATE_STREAM_LIMIT + 1));
    const compressed = deflateSync(stream);
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`),
      compressed,
      Buffer.from("\nendstream\nendobj\n%%EOF"),
    ]);
    expect(() => extractPdfText(pdf)).toThrow("resource_limit_exceeded");
  });

  it("rejects a lone-CR PDF Flate stream before PDF.js can expand it", async () => {
    const stream = Buffer.from("x".repeat(PDF_FLATE_STREAM_LIMIT + 1));
    const compressed = deflateSync(stream);
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\r1 0 obj\r<< /Length ${compressed.length} /Filter /FlateDecode >>\rstream\r`),
      compressed,
      Buffer.from("\rendstream\rendobj\r%%EOF"),
    ]);
    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("preflights a Flate bomb when a PDF comment separates the dictionary from stream", async () => {
    const compressed = deflateSync(Buffer.from("x".repeat(PDF_FLATE_STREAM_LIMIT + 1)));
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\n% a PDF comment is whitespace here\nstream\n`),
      compressed,
      Buffer.from("\nendstream\nendobj\n%%EOF"),
    ]);

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("fails closed for an indirect filter before its compressed stream can expand", async () => {
    const compressed = deflateSync(Buffer.from("x".repeat(PDF_FLATE_STREAM_LIMIT + 1)));
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter 2 0 R >>\nstream\n`),
      compressed,
      Buffer.from("\nendstream\nendobj\n2 0 obj\n/FlateDecode\nendobj\n%%EOF"),
    ]);

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("fails closed for an indirect PDF stream length before PDF.js can read it", async () => {
    const compressed = deflateSync(Buffer.from("x".repeat(PDF_FLATE_STREAM_LIMIT + 1)));
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length 2 0 R /Filter /FlateDecode >>\nstream\n`),
      compressed,
      Buffer.from(`\nendstream\nendobj\n2 0 obj\n${compressed.length}\nendobj\n%%EOF`),
    ]);

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("fails closed for an indirect length on an unfiltered stream", async () => {
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Length 2 0 R >>\nstream\nBT (unbounded) Tj ET\nendstream\nendobj\n2 0 obj\n24\nendobj\n%%EOF",
      "latin1",
    );

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("fails closed for an unsupported direct PDF filter before PDF.js", async () => {
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Length 1 /Filter /LZWDecode >>\nstream\nx\nendstream\nendobj\n%%EOF",
      "latin1",
    );

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("fails closed for an unknown PDF filter array before PDF.js", async () => {
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Length 1 /Filter [/LZWDecode] >>\nstream\nx\nendstream\nendobj\n%%EOF",
      "latin1",
    );

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("fails closed for trailing indirect tokens after a direct filter", async () => {
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Length 1 /Filter /DCTDecode 2 0 R >>\nstream\nx\nendstream\nendobj\n%%EOF",
      "latin1",
    );

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("fails closed for DecodeParms that does not align with the direct filter chain", async () => {
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Length 1 /Filter [/FlateDecode /DCTDecode] /DecodeParms [null] >>\nstream\nx\nendstream\nendobj\n%%EOF",
      "latin1",
    );

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("fails closed for an escaped unsupported PDF filter name", async () => {
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Length 1 /Fil#74er /LZWDecode >>\nstream\nx\nendstream\nendobj\n%%EOF",
      "latin1",
    );

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("fails closed when a nested stream dictionary prevents a complete filter inspection", async () => {
    const compressed = deflateSync(Buffer.from("x".repeat(PDF_FLATE_STREAM_LIMIT + 1)));
    const pdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /DecodeParms << /Predictor 12 >> /Filter /FlateDecode >>\nstream\n`),
      compressed,
      Buffer.from("\nendstream\nendobj\n%%EOF"),
    ]);

    await expect(extractPdfTextPages(pdf)).rejects.toThrow("resource_limit_exceeded");
  });

  it("fails closed when the PDF stream count exceeds the scanner budget", () => {
    const stream = "<< /Length 0 >>\nstream\n\nendstream\n";
    const pdf = Buffer.from(stream.repeat(2_001), "latin1");
    expect(() => extractPdfText(pdf)).toThrow("resource_limit_exceeded");
  });

  it("fails closed when a stream dictionary exceeds the token budget", () => {
    const dictionary = `<< /Length 0 ${"/Name ".repeat(50_001)}>>\nstream\n\nendstream\n`;
    expect(() => extractPdfText(Buffer.from(dictionary, "latin1"))).toThrow("resource_limit_exceeded");
  });

  it("extracts visible text from DOCX document XML", async () => {
    const fakeZip = {
      async file(path: string) {
        if (path !== "word/document.xml") return null;
        return { async async(type: "string") { expect(type).toBe("string"); return "<w:t>Phép cộng</w:t><w:t> trong phạm vi 10</w:t>"; } };
      },
    };
    expect(await extractDocxText(fakeZip as never)).toBe("Phép cộng trong phạm vi 10");
  });

  it("rejects a DOCX archive whose declared expansion exceeds the bounded budget", async () => {
    const fakeZip = {
      files: {
        "word/document.xml": {
          dir: false,
          _data: { uncompressedSize: ZIP_ENTRY_LIMIT + 1 },
        },
      },
      async file() {
        return { async async() { return "x".repeat(ZIP_ENTRY_LIMIT + 1); } };
      },
    };
    await expect(extractDocxText(fakeZip as never)).rejects.toThrow("resource_limit_exceeded");
  });

  it("chunks long text in stable order with bounded lengths", () => {
    const chunks = chunkText("a".repeat(2500), 1000);
    expect(chunks).toHaveLength(3);
    expect(chunks.every((chunk) => chunk.length <= 1000)).toBe(true);
    expect(chunks.join("").length).toBeGreaterThanOrEqual(2500);
  });

  it("preserves PDF page provenance on each generated chunk", () => {
    expect(chunkMaterialPages([
      { text: "Nội dung trang một", pageNumber: 1 },
      { text: "Nội dung trang hai", pageNumber: 2 },
    ], 1200)).toEqual([
      { text: "Nội dung trang một", pageStart: 1, pageEnd: 1 },
      { text: "Nội dung trang hai", pageStart: 2, pageEnd: 2 },
    ]);
  });
});
