import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createTextbookOcrProvider, probeTesseractJsReadiness } from "../src/textbooks/textbook-ocr-provider.js";
import type { OcrPageResult, OcrProvenance, TextbookOcrProvider } from "../src/textbooks/tesseract-ocr.js";

const renderedPage = {
  png: Buffer.from("rendered textbook page"),
  pageWidth: 595,
  pageHeight: 842,
  pixelWidth: 1190,
  pixelHeight: 1684,
  scale: 2,
};

const nativeProvenance: OcrProvenance = {
  engine: "tesseract-native",
  engineVersion: "5.4.1",
  language: "vie",
  modelSha256: "a".repeat(64),
};

const wasmProvenance: OcrProvenance = {
  engine: "tesseract-js",
  engineVersion: "7.0.0",
  language: "vie",
  modelSha256: "b".repeat(64),
};

const originalLanguagePath = process.env.TEXTBOOK_OCR_LANG_PATH;

afterEach(() => {
  if (originalLanguagePath === undefined) delete process.env.TEXTBOOK_OCR_LANG_PATH;
  else process.env.TEXTBOOK_OCR_LANG_PATH = originalLanguagePath;
});

function ocrResult(text: string): OcrPageResult {
  return {
    text,
    confidence: 0.9,
    blocks: [],
    coordinateSpace: { kind: "pdf_viewport_top_left", width: 595, height: 842 },
  };
}

function provider(result: OcrPageResult | Error) {
  let recognitions = 0;
  let closes = 0;
  const instance: TextbookOcrProvider = {
    async recognize() {
      recognitions += 1;
      if (result instanceof Error) throw result;
      return result;
    },
    async close() {
      closes += 1;
    },
  };
  return { instance, recognitions: () => recognitions, closes: () => closes };
}

describe("textbook OCR provider selection", () => {
  it("uses native OCR after readiness succeeds and exposes native provenance", async () => {
    const native = provider(ocrResult("native page"));
    const wasm = provider(ocrResult("wasm page"));
    let probes = 0;
    const selected = createTextbookOcrProvider({
      mode: "auto",
      probeNative: async () => {
        probes += 1;
        return nativeProvenance;
      },
      createNativeProvider: () => native.instance,
      createWasmProvider: () => wasm.instance,
    });

    await expect(selected.recognize(renderedPage)).resolves.toMatchObject({ text: "native page" });
    expect(selected.getProvenance()).toEqual(nativeProvenance);
    expect(probes).toBe(1);
    expect(native.recognitions()).toBe(1);
    expect(wasm.recognitions()).toBe(0);
    await selected.close();
    expect(native.closes()).toBe(1);
    expect(wasm.closes()).toBe(0);
  });

  it("falls back to WASM only when native readiness fails before the first recognition", async () => {
    const native = provider(ocrResult("native page"));
    const wasm = provider(ocrResult("wasm page"));
    const selected = createTextbookOcrProvider({
      mode: "auto",
      probeNative: async () => { throw new Error("native model unavailable"); },
      createNativeProvider: () => native.instance,
      createWasmProvider: () => wasm.instance,
      wasmProvenance,
    });

    await expect(selected.recognize(renderedPage)).resolves.toMatchObject({ text: "wasm page" });
    expect(selected.getProvenance()).toEqual(wasmProvenance);
    expect(native.recognitions()).toBe(0);
    expect(wasm.recognitions()).toBe(1);
  });

  it("never switches to WASM after native processing has started and failed", async () => {
    const native = provider(new Error("native page failure"));
    const wasm = provider(ocrResult("wasm page"));
    const selected = createTextbookOcrProvider({
      mode: "auto",
      probeNative: async () => nativeProvenance,
      createNativeProvider: () => native.instance,
      createWasmProvider: () => wasm.instance,
    });

    await expect(selected.recognize(renderedPage)).rejects.toThrow("native page failure");
    await expect(selected.recognize(renderedPage)).rejects.toThrow("native page failure");
    expect(selected.getProvenance()).toEqual(nativeProvenance);
    expect(native.recognitions()).toBe(2);
    expect(wasm.recognitions()).toBe(0);
  });

  it("fails closed in native mode when local readiness is unavailable", async () => {
    const native = provider(ocrResult("native page"));
    const wasm = provider(ocrResult("wasm page"));
    const selected = createTextbookOcrProvider({
      mode: "native",
      probeNative: async () => { throw new Error("tesseract missing"); },
      createNativeProvider: () => native.instance,
      createWasmProvider: () => wasm.instance,
    });

    await expect(selected.recognize(renderedPage)).rejects.toThrow("tesseract missing");
    expect(native.recognitions()).toBe(0);
    expect(wasm.recognitions()).toBe(0);
  });

  it("uses WASM without probing native readiness", async () => {
    const native = provider(ocrResult("native page"));
    const wasm = provider(ocrResult("wasm page"));
    const selected = createTextbookOcrProvider({
      mode: "wasm",
      probeNative: async () => { throw new Error("native probe must not run"); },
      createNativeProvider: () => native.instance,
      createWasmProvider: () => wasm.instance,
      wasmProvenance,
    });

    await expect(selected.recognize(renderedPage)).resolves.toMatchObject({ text: "wasm page" });
    expect(selected.getProvenance()).toEqual(wasmProvenance);
    expect(native.recognitions()).toBe(0);
    expect(wasm.recognitions()).toBe(1);
  });

  it("hashes the actual local Vietnamese WASM model before recognition", async () => {
    const languageDirectory = await mkdtemp(join(tmpdir(), "textbook-ocr-model-"));
    const model = Buffer.from("verified local Vietnamese traineddata override");
    await writeFile(join(languageDirectory, "vie.traineddata.gz"), model);
    process.env.TEXTBOOK_OCR_LANG_PATH = languageDirectory;
    const wasm = provider(ocrResult("wasm page"));
    const selected = createTextbookOcrProvider({
      mode: "wasm",
      createWasmProvider: () => wasm.instance,
      probeWasm: probeTesseractJsReadiness,
    });

    try {
      await expect(selected.recognize(renderedPage)).resolves.toMatchObject({ text: "wasm page" });
      expect(selected.getProvenance()).toEqual({
        engine: "tesseract-js",
        engineVersion: "7.0.0",
        language: "vie",
        modelSha256: createHash("sha256").update(model).digest("hex"),
      });
      expect(wasm.recognitions()).toBe(1);
    } finally {
      await selected.close();
      await rm(languageDirectory, { recursive: true, force: true });
    }
  });

  it("rejects an injected WASM provider without verified provenance", async () => {
    const wasm = provider(ocrResult("wasm page"));
    const selected = createTextbookOcrProvider({
      mode: "wasm",
      createWasmProvider: () => wasm.instance,
    });

    await expect(selected.recognize(renderedPage)).rejects.toThrow("unverified_wasm_ocr_provenance");
    expect(wasm.recognitions()).toBe(0);
  });
});
