import { execFile as execFileCallback } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  createNativeTesseractOcrProvider,
  NATIVE_TESSERACT_MODEL,
} from "./native-tesseract-ocr.js";
import type { RenderedPdfPage } from "./page-types.js";
import {
  createTesseractOcrProvider,
  type OcrPageResult,
  type OcrProvenance,
  type TextbookOcrProvider,
} from "./tesseract-ocr.js";

const execFile = promisify(execFileCallback);
const require = createRequire(import.meta.url);
const NATIVE_READINESS_TIMEOUT_MS = 10_000;
const TESSERACT_JS_ENGINE_VERSION = "7.0.0";
const TESSERACT_JS_MODEL_FILENAME = "vie.traineddata.gz";
const defaultNativeModelDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../../.ocr-models/tessdata-fast");

export type TextbookOcrMode = "auto" | "native" | "wasm";

export interface TextbookOcrProviderOptions {
  mode?: TextbookOcrMode;
  createNativeProvider?: () => TextbookOcrProvider;
  createWasmProvider?: () => TextbookOcrProvider;
  probeNative?: () => Promise<OcrProvenance>;
  probeWasm?: () => Promise<OcrProvenance>;
  wasmProvenance?: OcrProvenance;
}

export interface SelectedTextbookOcrProvider extends TextbookOcrProvider {
  getProvenance(): OcrProvenance | undefined;
}

export function createTextbookOcrProvider(options: TextbookOcrProviderOptions = {}): SelectedTextbookOcrProvider {
  return new SelectingTextbookOcrProvider({
    mode: options.mode ?? readConfiguredMode(),
    createNativeProvider: options.createNativeProvider ?? createNativeTesseractOcrProvider,
    createWasmProvider: options.createWasmProvider ?? createTesseractOcrProvider,
    probeNative: options.probeNative ?? probeNativeTesseractReadiness,
    probeWasm: options.probeWasm
      ?? (options.wasmProvenance ? async () => options.wasmProvenance! : undefined)
      ?? (options.createWasmProvider ? undefined : probeTesseractJsReadiness),
  });
}

type SelectingTextbookOcrProviderOptions = {
  mode: TextbookOcrMode;
  createNativeProvider: () => TextbookOcrProvider;
  createWasmProvider: () => TextbookOcrProvider;
  probeNative: () => Promise<OcrProvenance>;
  probeWasm: (() => Promise<OcrProvenance>) | undefined;
};

class SelectingTextbookOcrProvider implements SelectedTextbookOcrProvider {
  private provider: TextbookOcrProvider | undefined;
  private provenance: OcrProvenance | undefined;
  private selection: Promise<TextbookOcrProvider> | undefined;
  private closePromise: Promise<void> | undefined;
  private state: "open" | "closing" | "closed" = "open";

  constructor(private readonly options: SelectingTextbookOcrProviderOptions) {}

  recognize(image: RenderedPdfPage, options: { signal?: AbortSignal } = {}): Promise<OcrPageResult> {
    if (this.state !== "open") return Promise.reject(new Error("ocr_provider_closed"));
    return this.selectProvider().then((provider) => provider.recognize(image, options));
  }

  close(): Promise<void> {
    if (!this.closePromise) {
      this.state = "closing";
      this.closePromise = (this.selection ?? Promise.resolve(undefined)).then(async () => {
        if (this.provider) await this.provider.close();
      }).finally(() => {
        this.state = "closed";
      });
    }
    return this.closePromise;
  }

  getProvenance(): OcrProvenance | undefined {
    return this.provenance;
  }

  private selectProvider(): Promise<TextbookOcrProvider> {
    if (!this.selection) this.selection = this.selectProviderOnce();
    return this.selection;
  }

  private async selectProviderOnce(): Promise<TextbookOcrProvider> {
    if (this.options.mode === "wasm") return this.selectWasm();
    if (this.options.mode === "native") {
      const provenance = await this.options.probeNative();
      return this.selectNative(provenance);
    }

    try {
      return this.selectNative(await this.options.probeNative());
    } catch {
      return this.selectWasm();
    }
  }

  private selectNative(provenance: OcrProvenance): TextbookOcrProvider {
    this.provenance = provenance;
    this.provider = this.options.createNativeProvider();
    return this.provider;
  }

  private async selectWasm(): Promise<TextbookOcrProvider> {
    if (!this.options.probeWasm) throw new Error("unverified_wasm_ocr_provenance");
    this.provenance = await this.options.probeWasm();
    this.provider = this.options.createWasmProvider();
    return this.provider;
  }
}

export async function probeTesseractJsReadiness(): Promise<OcrProvenance> {
  const languageDirectory = resolveTesseractJsLanguageDirectory();
  const modelPath = join(languageDirectory, TESSERACT_JS_MODEL_FILENAME);
  let model: Buffer;
  try {
    model = await readFile(modelPath);
  } catch {
    throw new Error("tesseract-js Vietnamese model unavailable");
  }
  return {
    engine: "tesseract-js",
    engineVersion: TESSERACT_JS_ENGINE_VERSION,
    language: "vie",
    modelSha256: createHash("sha256").update(model).digest("hex"),
  };
}

export async function probeNativeTesseractReadiness(): Promise<OcrProvenance> {
  const modelPath = join(defaultNativeModelDirectory, NATIVE_TESSERACT_MODEL.filename);
  const details = await stat(modelPath);
  if (details.size !== NATIVE_TESSERACT_MODEL.bytes) throw new Error("native OCR model byte size mismatch");
  const modelSha256 = createHash("sha256").update(await readFile(modelPath)).digest("hex");
  if (modelSha256 !== NATIVE_TESSERACT_MODEL.sha256) throw new Error("native OCR model checksum mismatch");

  const { stdout, stderr } = await execFile("tesseract", ["--version"], {
    maxBuffer: 8 * 1024,
    timeout: NATIVE_READINESS_TIMEOUT_MS,
  });
  const engineVersion = parseNativeTesseractVersion(`${stdout}\n${stderr}`);
  if (!engineVersion) throw new Error("native OCR binary version unavailable");
  return {
    engine: "tesseract-native",
    engineVersion,
    language: "vie",
    modelSha256,
  };
}

function readConfiguredMode(): TextbookOcrMode {
  const configured = process.env.TEXTBOOK_OCR_ENGINE?.trim().toLowerCase();
  if (!configured || configured === "auto") return "auto";
  if (configured === "native" || configured === "wasm") return configured;
  throw new Error("invalid_textbook_ocr_engine");
}

function parseNativeTesseractVersion(output: string): string | undefined {
  const match = output.match(/^tesseract\s+([0-9][0-9A-Za-z.+-]*)/imu);
  return match?.[1];
}

function resolveTesseractJsLanguageDirectory(): string {
  const override = process.env.TEXTBOOK_OCR_LANG_PATH?.trim();
  if (override) {
    if (!isLocalAbsolutePath(override)) throw new Error("invalid_textbook_ocr_lang_path");
    return override;
  }
  return dirname(require.resolve("@tesseract.js-data/vie/4.0.0_best_int/vie.traineddata.gz"));
}

function isLocalAbsolutePath(value: string): boolean {
  if (value.startsWith("//") || value.startsWith("\\\\")) return false;
  if (/^[a-z][a-z0-9+.-]*:/iu.test(value) && !/^[a-z]:[\\/]/iu.test(value)) return false;
  return isAbsolute(value) || win32.isAbsolute(value);
}
