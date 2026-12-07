import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";

import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { TEXTBOOK_RESOURCE_LIMITS, TextbookResourceLimitError } from "@soanday/domain";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, TextItem, TextMarkedContent } from "pdfjs-dist/types/src/display/api.js";

import type { ExtractedPdfPage, ExtractedPdfPages, RenderedPdfPage, TextBlock } from "./page-types.js";

const require = createRequire(import.meta.url);
installPdfJsNode20Runtime();
const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
const pdfJsRoot = dirname(require.resolve("pdfjs-dist/package.json"));

export const PDFJS_ASSET_PATHS = Object.freeze({
  standardFontDataUrl: `${join(pdfJsRoot, "standard_fonts")}${sep}`,
  cMapUrl: `${join(pdfJsRoot, "cmaps")}${sep}`,
});

function installPdfJsNode20Runtime(): void {
  const runtimeProcess = process as NodeJS.Process & { getBuiltinModule?: (specifier: string) => unknown };
  if (!runtimeProcess.getBuiltinModule) {
    Object.defineProperty(runtimeProcess, "getBuiltinModule", {
      configurable: true,
      value: (specifier: string) => require(specifier),
    });
  }
  for (const [name, value] of Object.entries({ DOMMatrix, ImageData, Path2D })) {
    if (!(name in globalThis)) Object.defineProperty(globalThis, name, { configurable: true, value, writable: true });
  }
}

export function createPdfLoadingTask(data: Buffer | Uint8Array): PDFDocumentLoadingTask {
  if (data.byteLength > TEXTBOOK_RESOURCE_LIMITS.sourceBytes) {
    throw new TextbookResourceLimitError("sourceBytes");
  }
  return getDocument({
    // Node's Buffer subclasses Uint8Array, but PDF.js deliberately rejects it.
    // Copy into a plain Uint8Array so callers cannot mutate the loading bytes.
    data: Uint8Array.from(data),
    ...PDFJS_ASSET_PATHS,
    cMapPacked: true,
    useWorkerFetch: false,
    useSystemFonts: false,
    isEvalSupported: false,
    stopAtErrors: true,
    maxImageSize: TEXTBOOK_RESOURCE_LIMITS.renderPixelsPerPage,
  });
}

export async function extractPdfPages(
  buffer: Buffer,
  options: { signal?: AbortSignal } = {},
): Promise<ExtractedPdfPages> {
  const loadingTask = createPdfLoadingTask(buffer);
  let pdf: PDFDocumentProxy | undefined;
  const abort = () => { void loadingTask.destroy(); };
  options.signal?.addEventListener("abort", abort, { once: true });

  try {
    throwIfAborted(options.signal);
    pdf = await loadingTask.promise;
    if (pdf.numPages > TEXTBOOK_RESOURCE_LIMITS.pages) throw new TextbookResourceLimitError("pages");
    let totalBlocks = 0;
    let totalTextBytes = 0;
    const pages = await mapInBoundedWindows(
      pdf.numPages,
      (pageNumber) => extractPage(pdf!, pageNumber, options.signal),
      (window) => {
        for (const page of window) {
        totalBlocks += page.blocks.length;
        totalTextBytes += Buffer.byteLength(page.text, "utf8");
        if (totalBlocks > TEXTBOOK_RESOURCE_LIMITS.blocksPerDocument) {
          throw new TextbookResourceLimitError("blocksPerDocument");
        }
        if (totalTextBytes > TEXTBOOK_RESOURCE_LIMITS.textBytesPerDocument) {
          throw new TextbookResourceLimitError("textBytesPerDocument");
        }
        }
      }
    );
    return { pages };
  } finally {
    options.signal?.removeEventListener("abort", abort);
    if (pdf) await pdf.destroy();
    else await loadingTask.destroy();
  }
}

/** Runs deterministic 1-based page work in bounded windows and settles siblings before failing. */
export async function mapInBoundedWindows<T>(
  itemCount: number,
  work: (itemNumber: number) => Promise<T>,
  afterWindow?: (items: T[]) => void,
): Promise<T[]> {
  const results: T[] = [];
  for (let offset = 0; offset < itemCount; offset += TEXTBOOK_RESOURCE_LIMITS.pageConcurrency) {
    const itemNumbers = Array.from(
      { length: Math.min(TEXTBOOK_RESOURCE_LIMITS.pageConcurrency, itemCount - offset) },
      (_value, index) => offset + index + 1,
    );
    const settled = await Promise.allSettled(itemNumbers.map((itemNumber) => work(itemNumber)));
    const failure = settled.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failure) throw failure.reason;
    const window = settled.map((result) => (result as PromiseFulfilledResult<T>).value);
    afterWindow?.(window);
    results.push(...window);
  }
  return results;
}

export async function renderPdfPage(
  page: PDFPageProxy,
  scale = 2.0,
  signal?: AbortSignal,
): Promise<RenderedPdfPage> {
  if (!Number.isFinite(scale) || scale <= 0) throw new TextbookResourceLimitError("renderPixelsPerPage");
  const pageViewport = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale });
  const pixelWidth = Math.ceil(viewport.width);
  const pixelHeight = Math.ceil(viewport.height);
  if (
    !Number.isFinite(pixelWidth)
    || !Number.isFinite(pixelHeight)
    || pixelWidth < 1
    || pixelHeight < 1
    || pixelWidth > TEXTBOOK_RESOURCE_LIMITS.renderEdgePixels
    || pixelHeight > TEXTBOOK_RESOURCE_LIMITS.renderEdgePixels
    || pixelWidth * pixelHeight > TEXTBOOK_RESOURCE_LIMITS.renderPixelsPerPage
  ) throw new TextbookResourceLimitError("renderPixelsPerPage");
  throwIfAborted(signal);
  const canvas = createCanvas(pixelWidth, pixelHeight);
  const canvasContext = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
  const renderTask = page.render({ canvasContext, viewport });
  const abort = () => renderTask.cancel();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    await renderTask.promise;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
  return {
    png: canvas.toBuffer("image/png"),
    pageWidth: pageViewport.width,
    pageHeight: pageViewport.height,
    pixelWidth,
    pixelHeight,
    scale,
  };
}

async function extractPage(pdf: PDFDocumentProxy, pdfPageNumber: number, signal?: AbortSignal): Promise<ExtractedPdfPage> {
  const page = await pdf.getPage(pdfPageNumber);
  try {
    const viewport = page.getViewport({ scale: 1 });
    const blocks = await consumeTextContentStream(page.streamTextContent(), viewport.transform, signal);
    return {
      pdfPageNumber,
      width: viewport.width,
      height: viewport.height,
      text: blocks.map((block) => block.text).join("\n"),
      blocks,
    };
  } finally {
    page.cleanup();
  }
}

export async function consumeTextContentStream(
  stream: ReturnType<PDFPageProxy["streamTextContent"]>,
  viewportTransform: number[],
  signal?: AbortSignal,
): Promise<TextBlock[]> {
  const reader = stream.getReader();
  const ordered: OrderedTextBlock[] = [];
  let sourceIndex = 0;
  let textBytes = 0;
  const cancel = () => { void reader.cancel(signal?.reason).catch(() => undefined); };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      throwIfAborted(signal);
      const { value, done } = await reader.read();
      throwIfAborted(signal);
      if (done) break;
      for (const item of value.items) {
        if (!isTextItem(item)) continue;
        const block = toTextBlock(item, viewportTransform, sourceIndex++);
        const nextBlockCount = ordered.length + 1;
        const nextTextBytes = textBytes + (ordered.length > 0 ? 1 : 0) + Buffer.byteLength(block.text, "utf8");
        if (nextBlockCount > TEXTBOOK_RESOURCE_LIMITS.blocksPerPage) {
          await reader.cancel("textbook block limit exceeded").catch(() => undefined);
          throw new TextbookResourceLimitError("blocksPerPage");
        }
        if (nextTextBytes > TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage) {
          await reader.cancel("textbook text limit exceeded").catch(() => undefined);
          throw new TextbookResourceLimitError("textBytesPerPage");
        }
        ordered.push(block);
        textBytes = nextTextBytes;
      }
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
  return ordered
    .sort(compareReadingOrder)
    .map(({ sourceIndex: _sourceIndex, ...block }) => block);
}

type OrderedTextBlock = TextBlock & { sourceIndex: number };

function isTextItem(item: TextItem | TextMarkedContent): item is TextItem {
  return "str" in item;
}

function toTextBlock(item: TextItem, viewportTransform: number[], sourceIndex: number): OrderedTextBlock {
  const itemTransform = toMatrix(item.transform as number[]);
  const textToViewport = multiplyMatrices(toMatrix(viewportTransform), itemTransform);
  const xScale = Math.hypot(itemTransform[0], itemTransform[1]);
  const yScale = Math.hypot(itemTransform[2], itemTransform[3]);
  const localWidth = xScale === 0 ? 0 : item.width / xScale;
  const localHeight = yScale === 0 ? 0 : item.height / yScale;
  const corners = [
    transformPoint(textToViewport, 0, 0),
    transformPoint(textToViewport, localWidth, 0),
    transformPoint(textToViewport, localWidth, localHeight),
    transformPoint(textToViewport, 0, localHeight),
  ];
  const xCoordinates = corners.map((corner) => corner.x);
  const yCoordinates = corners.map((corner) => corner.y);
  const x = Math.min(...xCoordinates);
  const y = Math.min(...yCoordinates);
  return {
    text: item.str,
    x,
    y,
    width: Math.max(...xCoordinates) - x,
    height: Math.max(...yCoordinates) - y,
    fontName: item.fontName ?? null,
    sourceIndex,
  };
}

type Matrix = [number, number, number, number, number, number];
function toMatrix(values: number[]): Matrix { return values as Matrix; }
function multiplyMatrices(left: Matrix, right: Matrix): Matrix {
  return [
    left[0] * right[0] + left[2] * right[1], left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3], left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4], left[1] * right[4] + left[3] * right[5] + left[5],
  ];
}
function transformPoint(matrix: Matrix, x: number, y: number): { x: number; y: number } {
  return { x: matrix[0] * x + matrix[2] * y + matrix[4], y: matrix[1] * x + matrix[3] * y + matrix[5] };
}
function compareReadingOrder(left: OrderedTextBlock, right: OrderedTextBlock): number {
  return left.y - right.y || left.x - right.x || left.sourceIndex - right.sourceIndex;
}
function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new Error("textbook_pdf_aborted");
}
