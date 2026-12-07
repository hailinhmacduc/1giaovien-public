import { execFile as execFileCallback } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { TEXTBOOK_RESOURCE_LIMITS, TextbookResourceLimitError } from "@soanday/domain";
import type { RenderedPdfPage, TextBlock } from "./page-types.js";
import type { NativeExecFile, NativeExecFileOptions } from "./native-tesseract-ocr.js";
import { TextbookOcrError, validateOcrPageResult, type OcrPageResult, type OcrProvenance, type TextbookOcrProvider } from "./tesseract-ocr.js";

const execFile = promisify(execFileCallback);
const NATIVE_VIETOCR_TIMEOUT_MS = 600_000;
const MAX_JSON_BYTES = TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage * 16;

export interface NativeVietOcrModel { filename: string; bytes: number; sha256: string; }

/** Pinned VietOCR vgg_transformer weights (Vietnamese-specialised recognizer). */
export const NATIVE_VIETOCR_MODEL: NativeVietOcrModel = Object.freeze({
  filename: "vgg_transformer.pth",
  bytes: 151_815_373,
  sha256: "380512193a8b6cbf6fad80deacdc9b6939d10d473d199892fc6408d13775ea59",
});

/** Detection stays PaddleOCR PP-OCRv5_mobile_det; recognition is VietOCR. */
export const NATIVE_VIETOCR_PROFILE_HASH = createHash("sha256")
  .update("native-vietocr|det:PP-OCRv5_mobile_det|rec:vgg_transformer|beamsearch:false|device:cpu")
  .digest("hex");

export interface NativeVietOcrProviderOptions {
  command?: string;          // venv python3 with paddleocr + vietocr
  scriptPath?: string;       // vietocr-sgk-infer.py
  modelDirectory?: string;   // holds vgg_transformer.pth (+ config)
  execFile?: NativeExecFile;
  tempRoot?: string;
}

const defaultModelDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../../.ocr-models/vietocr");
const defaultScriptPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../scripts/vietocr-sgk-infer.py");

interface VietOcrLine { x: number; y: number; width: number; height: number; text: string; confidence: number; }
interface VietOcrPayload { imageWidth: number; imageHeight: number; lineEvidence: VietOcrLine[]; }

async function defaultExecFile(command: string, args: string[], options: NativeExecFileOptions): Promise<{ stdout: string | Buffer; stderr: string | Buffer }> {
  return execFile(command, args, { env: options.env, maxBuffer: options.maxBuffer, signal: options.signal, timeout: options.timeout });
}

async function verifyNativeVietOcrModel(path: string, model: NativeVietOcrModel): Promise<void> {
  const bytes = await readFile(path).catch(() => { throw new TextbookOcrError("native_ocr_model_invalid"); });
  if (bytes.byteLength !== model.bytes || createHash("sha256").update(bytes).digest("hex") !== model.sha256) {
    throw new TextbookOcrError("native_ocr_model_invalid");
  }
}

export function createNativeVietOcrProvider(options: NativeVietOcrProviderOptions = {}): TextbookOcrProvider {
  return new NativeVietOcrProvider({
    command: options.command ?? process.env.VIETOCR_PYTHON ?? "python3",
    scriptPath: options.scriptPath ?? process.env.VIETOCR_SCRIPT ?? defaultScriptPath,
    modelDirectory: options.modelDirectory ?? process.env.VIETOCR_MODEL_DIR ?? defaultModelDirectory,
    execFile: options.execFile ?? defaultExecFile,
    tempRoot: options.tempRoot ?? tmpdir(),
  });
}

class NativeVietOcrProvider implements TextbookOcrProvider {
  private closePromise: Promise<void> | undefined;
  private queue: Promise<void> = Promise.resolve();
  private state: "open" | "closing" | "closed" = "open";

  constructor(private readonly options: Required<NativeVietOcrProviderOptions>) {}

  recognize(image: RenderedPdfPage, options: { signal?: AbortSignal } = {}): Promise<OcrPageResult> {
    if (this.state !== "open") return Promise.reject(new TextbookOcrError("ocr_provider_closed"));
    if (options.signal?.aborted) return Promise.reject(new TextbookOcrError("ocr_aborted"));
    const recognition = this.queue.then(() => this.recognizeOne(image, options.signal));
    this.queue = recognition.then(() => undefined, () => undefined);
    return recognition;
  }

  close(): Promise<void> {
    if (!this.closePromise) {
      this.state = "closing";
      this.closePromise = this.queue.finally(() => { this.state = "closed"; });
    }
    return this.closePromise;
  }

  private async recognizeOne(image: RenderedPdfPage, signal?: AbortSignal): Promise<OcrPageResult> {
    if (signal?.aborted) throw new TextbookOcrError("ocr_aborted");
    await verifyNativeVietOcrModel(join(this.options.modelDirectory, NATIVE_VIETOCR_MODEL.filename), NATIVE_VIETOCR_MODEL);
    if (signal?.aborted) throw new TextbookOcrError("ocr_aborted");
    const directory = await mkdtemp(join(this.options.tempRoot, "native-vietocr-"));
    await chmod(directory, 0o700);
    const inputPng = join(directory, "page.png");
    try {
      await writeFile(inputPng, image.png, { mode: 0o600 });
      const { stdout } = await this.options.execFile(this.options.command, [this.options.scriptPath, inputPng], {
        env: { ...process.env, VIETOCR_MODEL_DIR: this.options.modelDirectory },
        maxBuffer: MAX_JSON_BYTES,
        signal,
        timeout: NATIVE_VIETOCR_TIMEOUT_MS,
      });
      if (signal?.aborted) throw new TextbookOcrError("ocr_aborted");
      return parseVietOcrPayload(typeof stdout === "string" ? stdout : stdout.toString("utf8"), image);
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

export function parseVietOcrPayload(stdout: string, geometry: RenderedPdfPage): OcrPageResult {
  if (Buffer.byteLength(stdout, "utf8") > MAX_JSON_BYTES) throw new TextbookResourceLimitError("textBytesPerPage");
  let payload: VietOcrPayload;
  try { payload = JSON.parse(stdout) as VietOcrPayload; }
  catch { throw new TextbookOcrError("native_ocr_failed"); }
  if (!payload || !Array.isArray(payload.lineEvidence)
    || payload.imageWidth !== geometry.pixelWidth || payload.imageHeight !== geometry.pixelHeight
    || payload.lineEvidence.length > TEXTBOOK_RESOURCE_LIMITS.blocksPerPage) {
    throw new TextbookOcrError("invalid_ocr_bbox");
  }
  const scaleX = geometry.pageWidth / geometry.pixelWidth;
  const scaleY = geometry.pageHeight / geometry.pixelHeight;
  if (![scaleX, scaleY].every((s) => Number.isFinite(s) && s > 0)) throw new TextbookOcrError("invalid_ocr_bbox");

  const lines = payload.lineEvidence.map((line, sourceIndex): TextBlock & { confidence: number; sourceIndex: number } => {
    if (typeof line.text !== "string" || line.text.length < 1 || line.text.length > 2_000
      || ![line.x, line.y, line.width, line.height].every(Number.isFinite)
      || !Number.isFinite(line.confidence) || line.confidence < 0 || line.confidence > 1
      || line.x < 0 || line.y < 0 || line.width < 0 || line.height < 0) {
      throw new TextbookOcrError("invalid_ocr_bbox");
    }
    const box = { x: line.x * scaleX, y: line.y * scaleY, width: line.width * scaleX, height: line.height * scaleY };
    if (box.x + box.width > geometry.pageWidth + 0.01 || box.y + box.height > geometry.pageHeight + 0.01) {
      throw new TextbookOcrError("invalid_ocr_bbox");
    }
    return { text: line.text.normalize("NFC"), x: box.x, y: box.y, width: box.width, height: box.height, fontName: null, confidence: line.confidence, sourceIndex };
  }).sort((a, b) => a.y - b.y || a.x - b.x || a.sourceIndex - b.sourceIndex);

  const scores = lines.map((line) => line.confidence);
  const result = {
    text: lines.map((line) => line.text).join("\n").normalize("NFC"),
    confidence: scores.length === 0 ? 0 : scores.reduce((total, value) => total + value, 0) / scores.length,
    blocks: lines.map(({ confidence: _confidence, sourceIndex: _sourceIndex, ...block }) => block),
    lineEvidence: lines.map(({ fontName: _fontName, sourceIndex: _sourceIndex, ...line }) => line),
    coordinateSpace: { kind: "pdf_viewport_top_left" as const, width: geometry.pageWidth, height: geometry.pageHeight },
  };
  return validateOcrPageResult(result, geometry);
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && (("code" in error && error.code === "ABORT_ERR") || ("name" in error && error.name === "AbortError"));
}
function isTimeoutError(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && (("code" in error && error.code === "ETIMEDOUT") || ("killed" in error && error.killed === true && "signal" in error && error.signal === "SIGTERM"));
}

export const VIETOCR_ENGINE_VERSION = "vgg_transformer-1";

/** Readiness probe: verifies the pinned VietOCR weights and returns provenance. */
export async function probeNativeVietOcrReadiness(modelDirectory: string = process.env.VIETOCR_MODEL_DIR ?? defaultModelDirectory): Promise<OcrProvenance> {
  await verifyNativeVietOcrModel(join(modelDirectory, NATIVE_VIETOCR_MODEL.filename), NATIVE_VIETOCR_MODEL);
  return { engine: "vietocr-native", engineVersion: VIETOCR_ENGINE_VERSION, language: "vie", modelSha256: NATIVE_VIETOCR_MODEL.sha256 };
}
