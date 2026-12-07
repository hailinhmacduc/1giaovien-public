import { createCanvas, loadImage } from "@napi-rs/canvas";
import { TEXTBOOK_RESOURCE_LIMITS } from "@soanday/domain";
import fontkit from "@pdf-lib/fontkit";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { degrees, PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import {
  consumeTextContentStream,
  createPdfLoadingTask,
  extractPdfPages,
  mapInBoundedWindows,
  PDFJS_ASSET_PATHS,
  renderPdfPage,
} from "../src/textbooks/pdf-pages.js";
import { assessPageText } from "../src/textbooks/page-quality.js";

async function createTextPdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await embedVietnameseFont(pdf);

  const firstPage = pdf.addPage([595, 842]);
  firstPage.drawText("Bài học về máy tính và an toàn số dành cho học sinh tiểu học.", { x: 72, y: 700, size: 12, font });
  firstPage.drawText("Công nghệ 5", { x: 72, y: 740, size: 18, font });

  const secondPage = pdf.addPage([595, 842]);
  secondPage.drawText("Trang hai", { x: 72, y: 740, size: 18, font });

  return Buffer.from(await pdf.save());
}

async function embedVietnameseFont(pdf: PDFDocument) {
  pdf.registerFontkit(fontkit);
  const fontPath = [
    process.env.TEXTBOOK_TEST_FONT,
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  ].find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));
  if (!fontPath) throw new Error("A Vietnamese TrueType test font is required (set TEXTBOOK_TEST_FONT).");
  return pdf.embedFont(await readFile(fontPath), { subset: true });
}

async function createImageOnlyPdf(): Promise<Buffer> {
  const canvas = createCanvas(400, 120);
  const context = canvas.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "black";
  context.font = "24px Arial Unicode MS";
  context.fillText("Công nghệ 5", 20, 70);

  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const image = await pdf.embedPng(canvas.toBuffer("image/png"));
  page.drawImage(image, { x: 72, y: 620, width: 400, height: 120 });
  return Buffer.from(await pdf.save());
}

async function createBase14Pdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([240, 120]).drawText("VISIBLE BASE14", { x: 24, y: 50, size: 24, font });
  return Buffer.from(await pdf.save());
}

async function createRotatedTextPdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await embedVietnameseFont(pdf);
  const page = pdf.addPage([595, 842]);
  page.drawText("Rotate", { x: 100, y: 500, size: 20, font, rotate: degrees(90) });
  return Buffer.from(await pdf.save());
}

describe("page-aware PDF extraction", () => {
  let pdf: Awaited<ReturnType<typeof createPdfLoadingTask>["promise"]> | undefined;

  afterEach(async () => {
    await pdf?.destroy();
    pdf = undefined;
  });

  it("preserves text, page boundaries, and positioned blocks from a two-page PDF", async () => {
    const document = await extractPdfPages(await createTextPdf());

    expect(document.pages).toHaveLength(2);
    expect(document.pages[0]).toMatchObject({
      pdfPageNumber: 1,
      text: expect.stringContaining("Công nghệ 5"),
    });
    expect(document.pages[0]?.blocks[0]).toMatchObject({ text: expect.any(String), x: expect.any(Number), y: expect.any(Number) });
    expect(document.pages[0]?.blocks.filter((block) => block.text).map((block) => block.text)).toEqual([
      "Công nghệ 5",
      "Bài học về máy tính và an toàn số dành cho học sinh tiểu học.",
    ]);
    expect(document.pages[1]).toMatchObject({ pdfPageNumber: 2, text: expect.stringContaining("Trang hai") });
    expect(assessPageText(document.pages[0]!).needsOcr).toBe(false);
  });

  it("renders a page into a PNG for a later OCR step", async () => {
    const buffer = await createTextPdf();
    pdf = await createPdfLoadingTask(buffer).promise;
    const image = await renderPdfPage(await pdf.getPage(1), 1);

    expect(image.png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(image).toMatchObject({ pageWidth: 595, pageHeight: 842, pixelWidth: 595, pixelHeight: 842, scale: 1 });
  });

  it("stores a top-origin axis-aligned bbox instead of a text baseline", async () => {
    const document = await extractPdfPages(await createTextPdf());
    const title = document.pages[0]?.blocks.find((block) => block.text === "Công nghệ 5");

    expect(title).toMatchObject({ x: 72, y: 84, height: 18 });
    expect(title?.width).toBeGreaterThan(0);
    expect(title?.y).toBeLessThan(102);
  });

  it("derives an axis-aligned bbox from all corners of rotated text", async () => {
    const document = await extractPdfPages(await createRotatedTextPdf());
    const block = document.pages[0]?.blocks[0];

    expect(block?.x).toBeCloseTo(80);
    expect(block?.width).toBeCloseTo(20);
    expect((block?.y ?? 0) + (block?.height ?? 0)).toBeCloseTo(342);
    expect(block?.height).toBeGreaterThan(0);
  });

  it("leaves an image-only page without a text layer", async () => {
    const document = await extractPdfPages(await createImageOnlyPdf());

    expect(document.pages).toHaveLength(1);
    expect(document.pages[0]?.text).toBe("");
    expect(document.pages[0]?.blocks).toEqual([]);
    expect(assessPageText(document.pages[0]!).needsOcr).toBe(true);
  });

  it("uses packaged standard fonts and CMaps through the production loader", async () => {
    const [fontAssets, cmapAssets] = await Promise.all([
      readdir(PDFJS_ASSET_PATHS.standardFontDataUrl),
      readdir(PDFJS_ASSET_PATHS.cMapUrl),
    ]);
    expect(fontAssets.length).toBeGreaterThan(10);
    expect(cmapAssets.filter((name) => name.endsWith(".bcmap")).length).toBeGreaterThan(100);

    const bytes = await createBase14Pdf();
    const extracted = await extractPdfPages(bytes);
    expect(extracted.pages[0]?.text).toContain("VISIBLE BASE14");
    pdf = await createPdfLoadingTask(bytes).promise;
    const rendered = await renderPdfPage(await pdf.getPage(1), 1);
    const decoded = await loadImage(rendered.png);
    const canvas = createCanvas(decoded.width, decoded.height);
    const context = canvas.getContext("2d");
    context.drawImage(decoded, 0, 0);
    const pixels = context.getImageData(0, 0, decoded.width, decoded.height).data;
    let nonWhitePixels = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index]! < 245 || pixels[index + 1]! < 245 || pixels[index + 2]! < 245) nonWhitePixels += 1;
    }
    expect(nonWhitePixels).toBeGreaterThan(100);
  });

  it("never runs more than the shared page window and waits for siblings before failing", async () => {
    let active = 0;
    let maximumActive = 0;
    const completed: number[] = [];
    await expect(mapInBoundedWindows(5, async (pageNumber) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise((resolve) => setTimeout(resolve, pageNumber === 2 ? 8 : 2));
      active -= 1;
      completed.push(pageNumber);
      if (pageNumber === 3) throw new Error("page-three-failed");
      return pageNumber;
    })).rejects.toThrow("page-three-failed");
    expect(maximumActive).toBe(TEXTBOOK_RESOURCE_LIMITS.pageConcurrency);
    expect(completed).toEqual(expect.arrayContaining([3, 4]));
    expect(completed).not.toContain(5);
    expect(active).toBe(0);
  });

  it("cancels a text stream on max+1 without pulling a sentinel chunk", async () => {
    const chunk = {
      items: [{ str: "x".repeat(TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage + 1), transform: [1, 0, 0, 1, 0, 0], width: 1, height: 1, fontName: "f" }],
      styles: {},
    };
    let reads = 0;
    let cancels = 0;
    const reader = {
      async read() {
        reads += 1;
        if (reads === 1) return { value: chunk, done: false };
        throw new Error("sentinel chunk was pulled");
      },
      async cancel() { cancels += 1; },
      releaseLock() {},
    };
    const stream = { getReader: () => reader };
    await expect(consumeTextContentStream(stream as never, [1, 0, 0, 1, 0, 0])).rejects.toMatchObject({ resource: "textBytesPerPage" });
    expect({ reads, cancels }).toEqual({ reads: 1, cancels: 1 });
  });

  it("rejects render max+1 before invoking the PDF renderer", async () => {
    let renderCalls = 0;
    const page = {
      getViewport: ({ scale }: { scale: number }) => ({ width: 4_000 * scale, height: 4_000 * scale }),
      render: () => {
        renderCalls += 1;
        return { promise: Promise.resolve(), cancel() {} };
      },
    };
    await expect(renderPdfPage(page as never, 1)).rejects.toMatchObject({ resource: "renderPixelsPerPage" });
    expect(renderCalls).toBe(0);
  });
});
