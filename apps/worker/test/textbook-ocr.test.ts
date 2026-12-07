import { existsSync } from "node:fs";
import { join } from "node:path";
import { TEXTBOOK_RESOURCE_LIMITS } from "@soanday/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTesseractOcrProvider, type TesseractWorker } from "../src/textbooks/tesseract-ocr.js";

type FakeRecognition = {
  text: string;
  confidence: number;
  blocks: Array<{
    text: string;
    confidence: number;
    bbox: { x0: number; y0: number; x1: number; y1: number };
  }>;
};

function createFakeTesseractWorker(recognitions: FakeRecognition[]) {
  let createCount = 0;
  let recognizeCount = 0;
  let terminateCount = 0;
  const createArguments: unknown[][] = [];
  const recognizeArguments: unknown[][] = [];

  const worker: TesseractWorker = {
    async recognize(...arguments_) {
      recognizeArguments.push(arguments_);
      const recognition = recognitions[recognizeCount++];
      if (!recognition) throw new Error("unexpected OCR recognition");
      return { data: recognition };
    },
    async terminate() {
      terminateCount += 1;
    },
  };

  return {
    createWorker: async (...arguments_: unknown[]) => {
      createCount += 1;
      createArguments.push(arguments_);
      return worker;
    },
    get createCount() {
      return createCount;
    },
    get recognizeCount() {
      return recognizeCount;
    },
    get terminateCount() {
      return terminateCount;
    },
    createArguments,
    recognizeArguments,
  };
}

function createBarrierTesseractWorker() {
  let createCount = 0;
  let terminateCount = 0;
  const recognizedPages: Buffer[] = [];
  let markFirstRecognitionStarted: (() => void) | undefined;
  let releaseFirstRecognition: (() => void) | undefined;
  const firstRecognitionStarted = new Promise<void>((resolve) => {
    markFirstRecognitionStarted = resolve;
  });
  const firstRecognitionBarrier = new Promise<void>((resolve) => {
    releaseFirstRecognition = resolve;
  });

  const worker: TesseractWorker = {
    async recognize(image) {
      recognizedPages.push(image);
      if (recognizedPages.length === 1) {
        markFirstRecognitionStarted?.();
        await firstRecognitionBarrier;
      }
      return { data: { text: image.toString(), confidence: 90, blocks: [] } };
    },
    async terminate() {
      terminateCount += 1;
    },
  };

  return {
    createWorker: async () => {
      createCount += 1;
      return worker;
    },
    firstRecognitionStarted,
    releaseFirstRecognition: () => releaseFirstRecognition?.(),
    recognizedPages,
    get createCount() {
      return createCount;
    },
    get terminateCount() {
      return terminateCount;
    },
  };
}

function renderedPage(value: string) {
  return {
    png: Buffer.from(value),
    pageWidth: 100,
    pageHeight: 100,
    pixelWidth: 100,
    pixelHeight: 100,
    scale: 1,
  };
}

const originalLanguagePath = process.env.TEXTBOOK_OCR_LANG_PATH;

afterEach(() => {
  if (originalLanguagePath === undefined) delete process.env.TEXTBOOK_OCR_LANG_PATH;
  else process.env.TEXTBOOK_OCR_LANG_PATH = originalLanguagePath;
});

describe("Tesseract Vietnamese OCR provider", () => {
  it.each([
    ["text bytes", { text: "x".repeat(TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage + 1), confidence: 90, blocks: [] }, "textBytesPerPage"],
    ["blocks", {
      text: "Bài học",
      confidence: 90,
      blocks: Array.from({ length: TEXTBOOK_RESOURCE_LIMITS.blocksPerPage + 1 }, (_value, index) => ({
        text: `B${index}`,
        confidence: 90,
        bbox: { x0: 0, y0: 0, x1: 1, y1: 1 },
      })),
    }, "blocksPerPage"],
  ])("rejects OCR %s above the shared per-page ceiling", async (_label, recognition, resource) => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "/fixtures/offline/vie";
    const fake = createFakeTesseractWorker([recognition]);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    await expect(provider.recognize({
      png: Buffer.from("page"),
      pageWidth: 100,
      pageHeight: 100,
      pixelWidth: 100,
      pixelHeight: 100,
      scale: 1,
    })).rejects.toMatchObject({ resource });
    await provider.close();
  });

  it("cancels an OCR request whose production signal is already aborted", async () => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "/fixtures/offline/vie";
    const fake = createFakeTesseractWorker([{ text: "must not be accepted", confidence: 90, blocks: [] }]);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });
    const controller = new AbortController();
    controller.abort(new Error("worker shutting down"));

    await expect((provider.recognize as unknown as (
      image: unknown,
      options: { signal: AbortSignal },
    ) => Promise<unknown>)({
      png: Buffer.from("page"),
      pageWidth: 100,
      pageHeight: 100,
      pixelWidth: 100,
      pixelHeight: 100,
      scale: 1,
    }, { signal: controller.signal })).rejects.toMatchObject({ code: "ocr_aborted" });
    expect(fake.recognizeCount).toBe(0);
    await provider.close();
  });

  it("reuses one offline worker and terminates it once", async () => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "/fixtures/offline/vie";
    const fake = createFakeTesseractWorker([
      { text: "KHÁM PHÁ", confidence: 96, blocks: [] },
      { text: "LUYỆN TẬP", confidence: 94, blocks: [] },
    ]);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    await provider.recognize(renderedPage("page-1"));
    await provider.recognize(renderedPage("page-2"));
    await provider.close();
    await provider.close();

    expect(fake.createCount).toBe(1);
    expect(fake.recognizeCount).toBe(2);
    expect(fake.terminateCount).toBe(1);
    expect(fake.createArguments).toEqual([
      ["vie", undefined, expect.objectContaining({ langPath: "/fixtures/offline/vie", cacheMethod: "none", logger: expect.any(Function) })],
    ]);
    expect(fake.recognizeArguments).toEqual([
      [Buffer.from("page-1"), {}, { blocks: true, text: true }],
      [Buffer.from("page-2"), {}, { blocks: true, text: true }],
    ]);
  });

  it("normalizes OCR text to NFC, clamps confidence, and maps deterministic block provenance", async () => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "/fixtures/offline/vie";
    const fake = createFakeTesseractWorker([
      {
        text: "Ca\u0302u ho\u0309i",
        confidence: 136,
        blocks: [
          {
            text: "Ba\u0300i 2",
            confidence: 88,
            bbox: { x0: 30, y0: 40, x1: 90, y1: 58 },
          },
          {
            text: "Đe\u0302\u0300 mu\u0323c",
            confidence: 70,
            bbox: { x0: 12, y0: 5, x1: 80, y1: 22 },
          },
        ],
      },
      { text: "Không tin cậy", confidence: -8, blocks: [] },
    ]);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    const highConfidence = await provider.recognize(renderedPage("page-1"));
    const lowConfidence = await provider.recognize(renderedPage("page-2"));

    expect(highConfidence).toEqual({
      text: "Câu hỏi",
      confidence: 1,
      blocks: [
        { text: "Đề mục", x: 12, y: 5, width: 68, height: 17, fontName: null },
        { text: "Bài 2", x: 30, y: 40, width: 60, height: 18, fontName: null },
      ],
      coordinateSpace: { kind: "pdf_viewport_top_left", width: 100, height: 100 },
    });
    expect(lowConfidence.confidence).toBe(0);

    await provider.close();
  });

  it("fails closed instead of persisting malformed OCR coordinates", async () => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "/fixtures/offline/vie";
    const fake = createFakeTesseractWorker([
      {
        text: "Bài học",
        confidence: 90,
        blocks: [
          {
            text: "Nội dung",
            confidence: 90,
            bbox: { x0: Number.NaN, y0: 4, x1: 40, y1: 20 },
          },
        ],
      },
    ]);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    await expect(provider.recognize(renderedPage("page-with-invalid-layout"))).rejects.toMatchObject({
      code: "invalid_ocr_bbox",
    });

    await provider.close();
  });

  it("normalizes pixel OCR boxes into contained scale-1 PDF coordinates", async () => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "/fixtures/offline/vie";
    const fake = createFakeTesseractWorker([{ text: "Bài 1", confidence: 90, blocks: [{
      text: "Bài 1",
      confidence: 90,
      bbox: { x0: 40, y0: 80, x1: 180, y1: 116 },
    }] }]);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    const result = await provider.recognize({
      png: Buffer.from("rendered"),
      pageWidth: 595,
      pageHeight: 842,
      pixelWidth: 1190,
      pixelHeight: 1684,
      scale: 2,
    });

    expect(result.blocks).toEqual([{ text: "Bài 1", x: 20, y: 40, width: 70, height: 18, fontName: null }]);
    expect(result.coordinateSpace).toEqual({ kind: "pdf_viewport_top_left", width: 595, height: 842 });
    await provider.close();
  });

  it("rejects URL language paths before a worker can request a runtime CDN", async () => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "https://cdn.example.test/vie";
    const fake = createFakeTesseractWorker([]);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    await expect(provider.recognize(renderedPage("page"))).rejects.toMatchObject({
      code: "invalid_ocr_lang_path",
    });
    expect(fake.createCount).toBe(0);
  });

  it("rejects non-local language path overrides before a worker can request traineddata", async () => {
    const invalidOverrides = [
      "//cdn.example.test/vie",
      "https://cdn.example.test/vie",
      "file:///tmp/vie",
      "relative/vie",
      "./relative/vie",
      "C:relative\\vie",
    ];

    for (const override of invalidOverrides) {
      process.env.TEXTBOOK_OCR_LANG_PATH = override;
      const fake = createFakeTesseractWorker([]);
      const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

      await expect(provider.recognize(renderedPage("page"))).rejects.toMatchObject({ code: "invalid_ocr_lang_path" });
      expect(fake.createCount).toBe(0);
      await provider.close();
    }
  });

  it("accepts a Windows absolute local language path without treating it as a URI", async () => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "C:\\textbook-ocr\\vie";
    const fake = createFakeTesseractWorker([{ text: "Bài học", confidence: 90, blocks: [] }]);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    await provider.recognize(renderedPage("page"));

    expect(fake.createArguments[0]?.[2]).toMatchObject({ langPath: "C:\\textbook-ocr\\vie" });
    await provider.close();
  });

  it("drains two recognitions accepted before close, then rejects new submissions and terminates once", async () => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "/fixtures/offline/vie";
    const fake = createBarrierTesseractWorker();
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    const firstPage = provider.recognize(renderedPage("page-1"));
    await fake.firstRecognitionStarted;
    const secondPage = provider.recognize(renderedPage("page-2"));
    const closing = provider.close();

    await expect(provider.recognize(renderedPage("page-after-close"))).rejects.toMatchObject({ code: "ocr_provider_closed" });
    fake.releaseFirstRecognition();

    await expect(firstPage).resolves.toMatchObject({ text: "page-1" });
    await expect(secondPage).resolves.toMatchObject({ text: "page-2" });
    await closing;
    await provider.close();

    expect(fake.recognizedPages).toEqual([Buffer.from("page-1"), Buffer.from("page-2")]);
    expect(fake.createCount).toBe(1);
    expect(fake.terminateCount).toBe(1);
  });

  it("drains a recognition submitted immediately before close", async () => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "/fixtures/offline/vie";
    const fake = createFakeTesseractWorker([{ text: "page", confidence: 90, blocks: [] }]);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    const page = provider.recognize(renderedPage("page"));
    const closing = provider.close();

    await expect(page).resolves.toMatchObject({ text: "page" });
    await closing;
    expect(fake.createCount).toBe(1);
    expect(fake.terminateCount).toBe(1);
  });

  it("resolves packaged Vietnamese traineddata when no controlled override is set", async () => {
    delete process.env.TEXTBOOK_OCR_LANG_PATH;
    const fake = createFakeTesseractWorker([{ text: "Bài học", confidence: 90, blocks: [] }]);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    await provider.recognize(renderedPage("page"));

    const workerOptions = fake.createArguments[0]?.[2] as { langPath: string };
    expect(workerOptions.langPath).toMatch(/@tesseract\.js-data[\\/]vie[\\/]4\.0\.0_best_int$/);
    expect(existsSync(join(workerOptions.langPath, "vie.traineddata.gz"))).toBe(true);

    await provider.close();
  });

  it("logs OCR progress without recognized content", async () => {
    process.env.TEXTBOOK_OCR_LANG_PATH = "/fixtures/offline/vie";
    const fake = createFakeTesseractWorker([{ text: "Nội dung riêng tư", confidence: 90, blocks: [] }]);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const provider = createTesseractOcrProvider({ createWorker: fake.createWorker });

    await provider.recognize(renderedPage("page"));
    const workerOptions = fake.createArguments[0]?.[2] as { logger: (message: { status: string; progress: number }) => void };
    workerOptions.logger({ status: "recognizing text", progress: 0.5 });

    expect(info).toHaveBeenCalledWith("textbook_ocr_progress", { status: "recognizing text", progress: 0.5 });
    expect(info).not.toHaveBeenCalledWith(expect.stringContaining("Nội dung riêng tư"), expect.anything());

    await provider.close();
    info.mockRestore();
  });
});
