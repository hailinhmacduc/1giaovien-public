import { execFile as execFileCallback } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { TEXTBOOK_RESOURCE_LIMITS, TextbookResourceLimitError } from "@soanday/domain";
import type { RenderedPdfPage, TextBlock } from "./page-types.js";
import { TextbookOcrError, validateOcrPageResult, type OcrPageResult, type TextbookOcrProvider } from "./tesseract-ocr.js";

const execFile = promisify(execFileCallback);
const TSV_HEADER = ["level", "page_num", "block_num", "par_num", "line_num", "word_num", "left", "top", "width", "height", "conf", "text"];
const MAX_TSV_BYTES = TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage * 8;
const NATIVE_TESSERACT_TIMEOUT_MS = 60_000;

export const NATIVE_TESSERACT_MODEL: NativeTesseractModel = Object.freeze({
  filename: "vie.traineddata",
  bytes: 531_275,
  sha256: "79df64caf7bcfb2a27df5042ecb6121e196eada34da774956995747636d5bfa1",
});

export interface NativeTesseractModel {
  filename: string;
  bytes: number;
  sha256: string;
}

export interface NativeExecFileOptions {
  env: NodeJS.ProcessEnv;
  maxBuffer: number;
  signal?: AbortSignal;
  timeout: number;
}

export type NativeExecFile = (
  command: string,
  args: string[],
  options: NativeExecFileOptions,
) => Promise<{ stdout: string | Buffer; stderr: string | Buffer }>;

export interface NativeTesseractOcrProviderOptions {
  command?: string;
  execFile?: NativeExecFile;
  model?: NativeTesseractModel;
  auxiliaryModels?: NativeTesseractModel[];
  language?: "vie" | "vie+eng";
  modelDirectory?: string;
  tempRoot?: string;
  pageSegmentationMode?: 3 | 4 | 6 | 7 | 11;
  characterWhitelist?: "0123456789";
}

type TsvWord = {
  block: number;
  confidence: number;
  height: number;
  line: number;
  page: number;
  paragraph: number;
  sourceIndex: number;
  text: string;
  width: number;
  word: number;
  x: number;
  y: number;
};

const defaultModelDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../../.ocr-models/tessdata-fast");

export function createNativeTesseractOcrProvider(options: NativeTesseractOcrProviderOptions = {}): TextbookOcrProvider {
  return new NativeTesseractOcrProvider({
    command: options.command ?? "tesseract",
    execFile: options.execFile ?? defaultExecFile,
    model: options.model ?? NATIVE_TESSERACT_MODEL,
    auxiliaryModels: options.auxiliaryModels ?? [],
    language: options.language ?? "vie",
    modelDirectory: options.modelDirectory ?? defaultModelDirectory,
    tempRoot: options.tempRoot ?? tmpdir(),
    pageSegmentationMode: options.pageSegmentationMode ?? 3,
    characterWhitelist: options.characterWhitelist,
  });
}

export const NATIVE_TESSERACT_CATALOG_TOC_PROFILE_HASH = createHash("sha256")
  .update("native-tesseract-catalog-toc|lang:vie|oem:1|psm:4|tsv:1")
  .digest("hex");
export const NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASH = createHash("sha256")
  .update("native-tesseract-printed-page|lang:vie|oem:1|psm:7|whitelist:0123456789|tsv:1")
  .digest("hex");
export const NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASHES = Object.freeze({
  6: createHash("sha256").update("native-tesseract-printed-page|lang:vie|oem:1|psm:6|whitelist:0123456789|tsv:1").digest("hex"),
  7: NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASH,
  11: createHash("sha256").update("native-tesseract-printed-page|lang:vie|oem:1|psm:11|whitelist:0123456789|tsv:1").digest("hex"),
});

type ResolvedNativeTesseractOcrProviderOptions = Omit<Required<NativeTesseractOcrProviderOptions>, "characterWhitelist"> & {
  characterWhitelist?: "0123456789";
};

class NativeTesseractOcrProvider implements TextbookOcrProvider {
  private closePromise: Promise<void> | undefined;
  private recognitionQueue: Promise<void> = Promise.resolve();
  private state: "open" | "closing" | "closed" = "open";

  constructor(private readonly options: ResolvedNativeTesseractOcrProviderOptions) {}

  recognize(image: RenderedPdfPage, options: { signal?: AbortSignal } = {}): Promise<OcrPageResult> {
    if (this.state !== "open") return Promise.reject(new TextbookOcrError("ocr_provider_closed"));
    if (options.signal?.aborted) return Promise.reject(new TextbookOcrError("ocr_aborted"));
    const recognition = this.recognitionQueue.then(() => this.recognizeOne(image, options.signal));
    this.recognitionQueue = recognition.then(() => undefined, () => undefined);
    return recognition;
  }

  close(): Promise<void> {
    if (!this.closePromise) {
      this.state = "closing";
      this.closePromise = this.recognitionQueue.finally(() => {
        this.state = "closed";
      });
    }
    return this.closePromise;
  }

  private async recognizeOne(image: RenderedPdfPage, signal?: AbortSignal): Promise<OcrPageResult> {
    if (signal?.aborted) throw new TextbookOcrError("ocr_aborted");
    const models = [this.options.model, ...this.options.auxiliaryModels];
    const requiredModels = this.options.language.split("+").map((language) => `${language}.traineddata`).sort();
    if (models.map((model) => model.filename).sort().join(",") !== requiredModels.join(",")) {
      throw new TextbookOcrError("native_ocr_model_invalid");
    }
    for (const model of models) {
      await verifyNativeTesseractModel(join(this.options.modelDirectory, model.filename), model);
    }
    if (signal?.aborted) throw new TextbookOcrError("ocr_aborted");

    const directory = await mkdtemp(join(this.options.tempRoot, "native-tesseract-"));
    await chmod(directory, 0o700);
    const inputPng = join(directory, "page.png");
    const outputBase = join(directory, "result");
    try {
      await writeFile(inputPng, image.png, { mode: 0o600 });
      const configuration = ["-c", "tessedit_create_tsv=1"];
      if (this.options.characterWhitelist) {
        configuration.push("-c", `tessedit_char_whitelist=${this.options.characterWhitelist}`);
      }
      await this.options.execFile(this.options.command, [inputPng, outputBase, "-l", this.options.language, "--oem", "1",
        "--psm", String(this.options.pageSegmentationMode), ...configuration], {
        env: { ...process.env, TESSDATA_PREFIX: this.options.modelDirectory },
        maxBuffer: MAX_TSV_BYTES,
        signal,
        timeout: NATIVE_TESSERACT_TIMEOUT_MS,
      });
      if (signal?.aborted) throw new TextbookOcrError("ocr_aborted");
      const tsvPath = `${outputBase}.tsv`;
      await chmod(tsvPath, 0o600);
      const tsvMetadata = await stat(tsvPath);
      if ((tsvMetadata.mode & 0o077) !== 0) throw new TextbookOcrError("native_ocr_failed");
      if (tsvMetadata.size > MAX_TSV_BYTES) throw new TextbookResourceLimitError("textBytesPerPage");
      const tsv = await readFile(tsvPath, "utf8");
      return parseTesseractTsv(tsv, image);
    } catch (error) {
      if (error instanceof TextbookOcrError || error instanceof TextbookResourceLimitError) throw error;
      if (signal?.aborted || isAbortError(error)) throw new TextbookOcrError("ocr_aborted");
      if (isTimeoutError(error)) throw new TextbookOcrError("native_ocr_timeout");
      throw new TextbookOcrError("native_ocr_failed");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

export function parseTesseractTsv(tsv: string, geometry: RenderedPdfPage): OcrPageResult {
  if (Buffer.byteLength(tsv, "utf8") > MAX_TSV_BYTES) throw new TextbookResourceLimitError("textBytesPerPage");
  const rows = tsv.split(/\r?\n/u).filter((row) => row.length > 0);
  if (rows.length === 0 || rows[0] !== TSV_HEADER.join("\t")) throw new TextbookOcrError("invalid_ocr_bbox");

  const words: TsvWord[] = [];
  for (const [sourceIndex, row] of rows.slice(1).entries()) {
    const fields = row.split("\t");
    if (fields.length !== TSV_HEADER.length) throw new TextbookOcrError("invalid_ocr_bbox");
    if (parseInteger(fields[0]) !== 5) continue;
    const page = parseInteger(fields[1] ?? "");
    const block = parseInteger(fields[2] ?? "");
    const paragraph = parseInteger(fields[3] ?? "");
    const line = parseInteger(fields[4] ?? "");
    const word = parseInteger(fields[5] ?? "");
    const x = parseInteger(fields[6] ?? "");
    const y = parseInteger(fields[7] ?? "");
    const width = parseInteger(fields[8] ?? "");
    const height = parseInteger(fields[9] ?? "");
    const confidence = Number(fields[10] ?? "");
    const text = (fields[11] ?? "").normalize("NFC");
    if (![page, block, paragraph, line, word, x, y, width, height].every(Number.isSafeInteger)
      || !Number.isFinite(confidence) || confidence < 0 || confidence > 100
      || x < 0 || y < 0 || width < 0 || height < 0) {
      throw new TextbookOcrError("invalid_ocr_bbox");
    }
    if (!text) continue;
    words.push({ block, confidence, height, line, page, paragraph, sourceIndex, text, width, word, x, y });
  }

  const grouped = new Map<string, TsvWord[]>();
  for (const word of words) {
    const key = `${word.page}:${word.block}:${word.paragraph}:${word.line}`;
    const line = grouped.get(key) ?? [];
    line.push(word);
    grouped.set(key, line);
  }

  const blocks = Array.from(grouped.values()).map((line): TextBlock & { confidence: number; sourceIndex: number } => {
    line.sort((left, right) => left.word - right.word || left.x - right.x || left.sourceIndex - right.sourceIndex);
    const x0 = Math.min(...line.map((word) => word.x));
    const y0 = Math.min(...line.map((word) => word.y));
    const x1 = Math.max(...line.map((word) => word.x + word.width));
    const y1 = Math.max(...line.map((word) => word.y + word.height));
    const { x, y, width, height } = toPdfCoordinates(x0, y0, x1 - x0, y1 - y0, geometry);
    return {
      text: line.map((word) => word.text).join(" ").normalize("NFC"),
      x,
      y,
      width,
      height,
      fontName: null,
      confidence: line.reduce((total, word) => total + word.confidence, 0) / line.length / 100,
      sourceIndex: Math.min(...line.map((word) => word.sourceIndex)),
    };
  }).sort((left, right) => left.y - right.y || left.x - right.x || left.sourceIndex - right.sourceIndex);

  const result = {
    text: blocks.map((block) => block.text).join("\n").normalize("NFC"),
    confidence: words.length === 0 ? 0 : words.reduce((total, word) => total + word.confidence, 0) / words.length / 100,
    blocks: blocks.map(({ confidence: _confidence, sourceIndex: _sourceIndex, ...block }) => block),
    lineEvidence: blocks.map(({ fontName: _fontName, sourceIndex: _sourceIndex, ...block }) => block),
    coordinateSpace: { kind: "pdf_viewport_top_left" as const, width: geometry.pageWidth, height: geometry.pageHeight },
  };
  return validateOcrPageResult(result, geometry);
}

async function defaultExecFile(command: string, args: string[], options: NativeExecFileOptions): Promise<{ stdout: string | Buffer; stderr: string | Buffer }> {
  return execFile(command, args, options);
}

async function verifyNativeTesseractModel(path: string, model: NativeTesseractModel): Promise<void> {
  try {
    if ((await stat(path)).size !== model.bytes) throw new Error("incorrect byte size");
    const sha256 = createHash("sha256").update(await readFile(path)).digest("hex");
    if (sha256 !== model.sha256) throw new Error("incorrect sha256");
  } catch {
    throw new TextbookOcrError("native_ocr_model_invalid");
  }
}

function parseInteger(value: string | undefined): number {
  if (!value || !/^-?\d+$/u.test(value)) return Number.NaN;
  return Number(value);
}

function toPdfCoordinates(x: number, y: number, width: number, height: number, geometry: RenderedPdfPage): Pick<TextBlock, "x" | "y" | "width" | "height"> {
  const scaleX = geometry.pageWidth / geometry.pixelWidth;
  const scaleY = geometry.pageHeight / geometry.pixelHeight;
  if (![scaleX, scaleY].every((scale) => Number.isFinite(scale) && scale > 0)) throw new TextbookOcrError("invalid_ocr_bbox");
  const result = { x: x * scaleX, y: y * scaleY, width: width * scaleX, height: height * scaleY };
  if (![result.x, result.y, result.width, result.height].every(Number.isFinite)
    || result.x < 0 || result.y < 0 || result.width < 0 || result.height < 0
    || result.x + result.width > geometry.pageWidth + 0.01 || result.y + result.height > geometry.pageHeight + 0.01) {
    throw new TextbookOcrError("invalid_ocr_bbox");
  }
  return result;
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && (("code" in error && error.code === "ABORT_ERR") || ("name" in error && error.name === "AbortError"));
}

function isTimeoutError(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && (("code" in error && error.code === "ETIMEDOUT") || ("killed" in error && error.killed === true && "signal" in error && error.signal === "SIGTERM"));
}
