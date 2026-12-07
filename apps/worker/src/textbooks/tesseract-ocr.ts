import { createRequire } from "node:module";
import { dirname, isAbsolute, win32 } from "node:path";
import { createWorker as createNativeWorker } from "tesseract.js";
import { TEXTBOOK_RESOURCE_LIMITS, TextbookResourceLimitError } from "@soanday/domain";
import type { RenderedPdfPage, TextBlock } from "./page-types.js";

const require = createRequire(import.meta.url);
const OCR_LANGUAGE = "vie";
const OCR_OUTPUT = { blocks: true, text: true } as const;

export interface OcrPageResult {
  text: string;
  confidence: number;
  blocks: TextBlock[];
  /** Native TSV line evidence used only for bounded, in-memory heading matching. */
  lineEvidence?: OcrLineEvidence[];
  coordinateSpace: { kind: "pdf_viewport_top_left"; width: number; height: number };
}

export interface OcrLineEvidence extends Omit<TextBlock, "fontName"> {
  confidence: number;
}

export type OcrProvenance = {
  engine: "tesseract-native" | "tesseract-js" | "vietocr-native";
  engineVersion: string;
  language: "vie";
  modelSha256: string;
};

export interface TextbookOcrProvider {
  recognize(image: RenderedPdfPage, options?: { signal?: AbortSignal }): Promise<OcrPageResult>;
  close(): Promise<void>;
  getProvenance?(): OcrProvenance | undefined;
}

type TesseractBlock = {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
};

type TesseractRecognition = {
  data: {
    text: string;
    confidence: number;
    blocks: TesseractBlock[] | null;
  };
};

export interface TesseractWorker {
  recognize(image: Buffer, options: Record<string, never>, output: typeof OCR_OUTPUT): Promise<TesseractRecognition>;
  terminate(): Promise<unknown>;
}

export type TesseractWorkerFactory = (
  language: string,
  oem: undefined,
  options: { langPath: string; cacheMethod: "none"; logger: (message: { status: string; progress: number }) => void },
) => Promise<TesseractWorker>;

export interface TesseractOcrProviderOptions {
  createWorker?: TesseractWorkerFactory;
}

export class TextbookOcrError extends Error {
  constructor(readonly code: "invalid_ocr_bbox" | "invalid_ocr_lang_path" | "ocr_provider_closed" | "ocr_aborted" | "native_ocr_failed" | "native_ocr_model_invalid" | "native_ocr_timeout") {
    super(code);
    this.name = "TextbookOcrError";
  }
}

export function createTesseractOcrProvider(options: TesseractOcrProviderOptions = {}): TextbookOcrProvider {
  return new TesseractOcrProvider(options.createWorker ?? createDefaultWorker);
}

class TesseractOcrProvider implements TextbookOcrProvider {
  private readonly createWorker: TesseractWorkerFactory;
  private workerPromise: Promise<TesseractWorker> | undefined;
  private recognitionQueue: Promise<void> = Promise.resolve();
  private closePromise: Promise<void> | undefined;
  private state: "open" | "closing" | "closed" = "open";

  constructor(createWorker: TesseractWorkerFactory) {
    this.createWorker = createWorker;
  }

  recognize(image: RenderedPdfPage, options: { signal?: AbortSignal } = {}): Promise<OcrPageResult> {
    if (this.state !== "open") return Promise.reject(new TextbookOcrError("ocr_provider_closed"));
    if (options.signal?.aborted) return Promise.reject(new TextbookOcrError("ocr_aborted"));

    const recognition = this.recognitionQueue.then(() => this.recognizeWithWorker(image, options.signal));
    this.recognitionQueue = recognition.then(
      () => undefined,
      () => undefined,
    );
    return recognition;
  }

  close(): Promise<void> {
    if (!this.closePromise) {
      this.state = "closing";
      this.closePromise = this.recognitionQueue.then(async () => {
        const worker = this.workerPromise ? await this.workerPromise : undefined;
        if (worker) await worker.terminate();
      }).finally(() => {
        this.state = "closed";
      });
    }
    return this.closePromise;
  }

  private async recognizeWithWorker(image: RenderedPdfPage, signal?: AbortSignal): Promise<OcrPageResult> {
    if (signal?.aborted) throw new TextbookOcrError("ocr_aborted");
    const worker = await this.getWorker();
    if (signal?.aborted) throw new TextbookOcrError("ocr_aborted");
    let rejectAbort: ((error: TextbookOcrError) => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
    const abort = () => {
      if (this.workerPromise) this.workerPromise = undefined;
      void worker.terminate().catch(() => undefined);
      rejectAbort?.(new TextbookOcrError("ocr_aborted"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const { data } = await Promise.race([worker.recognize(image.png, {}, OCR_OUTPUT), aborted]);
      assertRawOcrWithinLimits(data);
      const coordinateSpace = {
      kind: "pdf_viewport_top_left" as const,
      width: image.pageWidth,
      height: image.pageHeight,
      };
      return validateOcrPageResult({
        text: data.text.normalize("NFC"),
        confidence: clampConfidence(data.confidence),
        blocks: toTextBlocks(data.blocks ?? [], image),
        coordinateSpace,
      }, image);
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  }

  private getWorker(): Promise<TesseractWorker> {
    if (!this.workerPromise) {
      const langPath = resolveLanguagePath();
      this.workerPromise = this.createWorker(OCR_LANGUAGE, undefined, { langPath, cacheMethod: "none", logger: logOcrProgress });
    }
    return this.workerPromise;
  }
}

function assertRawOcrWithinLimits(data: TesseractRecognition["data"]): void {
  if (Buffer.byteLength(data.text, "utf8") > TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage) {
    throw new TextbookResourceLimitError("textBytesPerPage");
  }
  const blocks = data.blocks ?? [];
  if (blocks.length > TEXTBOOK_RESOURCE_LIMITS.blocksPerPage) {
    throw new TextbookResourceLimitError("blocksPerPage");
  }
  const blockTextBytes = blocks.reduce((total, block) => total + Buffer.byteLength(block.text, "utf8"), 0);
  if (blockTextBytes > TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage) {
    throw new TextbookResourceLimitError("textBytesPerPage");
  }
}

export function validateOcrPageResult(result: OcrPageResult, geometry: RenderedPdfPage): OcrPageResult {
  if (!result || typeof result.text !== "string" || !Array.isArray(result.blocks)) {
    throw new TextbookOcrError("invalid_ocr_bbox");
  }
  if (Buffer.byteLength(result.text, "utf8") > TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage) {
    throw new TextbookResourceLimitError("textBytesPerPage");
  }
  if (result.blocks.length > TEXTBOOK_RESOURCE_LIMITS.blocksPerPage) {
    throw new TextbookResourceLimitError("blocksPerPage");
  }
  if (!Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1) {
    throw new TextbookOcrError("invalid_ocr_bbox");
  }
  if (!result.coordinateSpace || result.coordinateSpace.kind !== "pdf_viewport_top_left"
    || result.coordinateSpace.width !== geometry.pageWidth
    || result.coordinateSpace.height !== geometry.pageHeight) {
    throw new TextbookOcrError("invalid_ocr_bbox");
  }
  let blockTextBytes = 0;
  for (const block of result.blocks) {
    blockTextBytes += Buffer.byteLength(block.text, "utf8");
    if (![block.x, block.y, block.width, block.height].every(Number.isFinite)
      || block.x < 0 || block.y < 0 || block.width < 0 || block.height < 0
      || block.x + block.width > geometry.pageWidth + 0.01
      || block.y + block.height > geometry.pageHeight + 0.01) {
      throw new TextbookOcrError("invalid_ocr_bbox");
    }
  }
  if (result.lineEvidence !== undefined) {
    if (!Array.isArray(result.lineEvidence) || result.lineEvidence.length > TEXTBOOK_RESOURCE_LIMITS.blocksPerPage) {
      throw new TextbookOcrError("invalid_ocr_bbox");
    }
    for (const line of result.lineEvidence) {
      if (typeof line.text !== "string" || !Number.isFinite(line.confidence)
        || line.confidence < 0 || line.confidence > 1
        || ![line.x, line.y, line.width, line.height].every(Number.isFinite)
        || line.x < 0 || line.y < 0 || line.width < 0 || line.height < 0
        || line.x + line.width > geometry.pageWidth + 0.01
        || line.y + line.height > geometry.pageHeight + 0.01) {
        throw new TextbookOcrError("invalid_ocr_bbox");
      }
    }
  }
  if (blockTextBytes > TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage) {
    throw new TextbookResourceLimitError("textBytesPerPage");
  }
  return result;
}

function createDefaultWorker(
  language: string,
  oem: undefined,
  options: { langPath: string; cacheMethod: "none"; logger: (message: { status: string; progress: number }) => void },
): Promise<TesseractWorker> {
  return createNativeWorker(language, oem, options);
}

function logOcrProgress(message: { status: string; progress: number }): void {
  console.info("textbook_ocr_progress", { status: message.status, progress: message.progress });
}

function resolveLanguagePath(): string {
  const override = process.env.TEXTBOOK_OCR_LANG_PATH?.trim();
  if (override) {
    if (!isLocalAbsolutePath(override)) throw new TextbookOcrError("invalid_ocr_lang_path");
    return override;
  }

  return dirname(require.resolve("@tesseract.js-data/vie/4.0.0_best_int/vie.traineddata.gz"));
}

function isLocalAbsolutePath(value: string): boolean {
  if (value.startsWith("//") || value.startsWith("\\\\")) return false;
  if (/^[a-z][a-z0-9+.-]*:/iu.test(value) && !/^[a-z]:[\\/]/iu.test(value)) return false;
  return isAbsolute(value) || win32.isAbsolute(value);
}

function clampConfidence(confidence: number): number {
  if (!Number.isFinite(confidence)) return 0;
  return Math.min(1, Math.max(0, confidence / 100));
}

function toTextBlocks(blocks: TesseractBlock[], geometry?: RenderedPdfPage): TextBlock[] {
  return blocks
    .map((block, sourceIndex) => ({ ...toTextBlock(block, geometry), sourceIndex }))
    .sort((left, right) => left.y - right.y || left.x - right.x || left.sourceIndex - right.sourceIndex)
    .map(({ sourceIndex: _sourceIndex, ...block }) => block);
}

function toTextBlock(block: TesseractBlock, geometry?: RenderedPdfPage): TextBlock {
  const { x0, y0, x1, y1 } = block.bbox;
  if (![x0, y0, x1, y1].every(Number.isFinite)) throw new TextbookOcrError("invalid_ocr_bbox");
  const scaleX = geometry ? geometry.pageWidth / geometry.pixelWidth : 1;
  const scaleY = geometry ? geometry.pageHeight / geometry.pixelHeight : 1;
  if (![scaleX, scaleY].every((value) => Number.isFinite(value) && value > 0)) {
    throw new TextbookOcrError("invalid_ocr_bbox");
  }
  const x = Math.min(x0, x1) * scaleX;
  const y = Math.min(y0, y1) * scaleY;
  const width = Math.abs(x1 - x0) * scaleX;
  const height = Math.abs(y1 - y0) * scaleY;
  if (x < 0 || y < 0 || width < 0 || height < 0
    || (geometry && (x + width > geometry.pageWidth + 0.01 || y + height > geometry.pageHeight + 0.01))) {
    throw new TextbookOcrError("invalid_ocr_bbox");
  }
  return {
    text: block.text.normalize("NFC"),
    x,
    y,
    width,
    height,
    fontName: null,
  };
}
