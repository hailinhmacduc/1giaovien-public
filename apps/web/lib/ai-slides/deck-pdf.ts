import { PDFDocument } from "pdf-lib";

import type { DeckImage } from "../derivatives/html-deck-export.js";

/**
 * Slide images (the same JPEGs the export bridge rasterises for the
 * picture-only .pptx) → one PDF page per slide at 1280×720 pt, so the PDF
 * looks exactly like the deck on screen. Runs in the browser.
 */
const PAGE_WIDTH = 1280;

function dataUrlBytes(dataUrl: string): { bytes: Uint8Array; mime: string } {
  const match = /^data:([^;,]+);base64,(.*)$/u.exec(dataUrl);
  if (!match) throw new Error("invalid-image");
  const binary = atob(match[2]!);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { bytes, mime: match[1]! };
}

export async function buildDeckPdfBytes(images: DeckImage[], opts: { title?: string }): Promise<Uint8Array> {
  if (images.length === 0) throw new Error("no-slides");
  const pdf = await PDFDocument.create();
  if (opts.title) pdf.setTitle(opts.title);
  pdf.setCreator("1giaovien");
  for (const image of images) {
    const { bytes, mime } = dataUrlBytes(image.data);
    const embedded = mime === "image/png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
    const ratio = image.w > 0 && image.h > 0 ? image.h / image.w : 9 / 16;
    const height = Math.round(PAGE_WIDTH * ratio);
    const page = pdf.addPage([PAGE_WIDTH, height]);
    page.drawImage(embedded, { x: 0, y: 0, width: PAGE_WIDTH, height });
  }
  return pdf.save();
}

export async function buildDeckPdfBlob(images: DeckImage[], opts: { title?: string } = {}): Promise<Blob> {
  const bytes = await buildDeckPdfBytes(images, opts);
  return new Blob([bytes as BlobPart], { type: "application/pdf" });
}
