import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TEXTBOOK_RESOURCE_LIMITS } from "@soanday/domain";
import {
  createNativeTesseractOcrProvider,
  NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASHES,
  parseTesseractTsv,
  type NativeTesseractModel,
} from "../src/textbooks/native-tesseract-ocr.js";

const fileSystemState = vi.hoisted(() => ({ rejectOversizedTsvRead: false, tsvModeAtRead: 0 }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...original,
    readFile: async (...arguments_: Parameters<typeof original.readFile>) => {
      if (fileSystemState.rejectOversizedTsvRead && String(arguments_[0]).endsWith("result.tsv")) {
        throw new Error("oversized TSV must be rejected before it is read");
      }
      if (String(arguments_[0]).endsWith("result.tsv")) {
        fileSystemState.tsvModeAtRead = (await original.stat(String(arguments_[0]))).mode & 0o777;
      }
      return original.readFile(...arguments_);
    },
  };
});

const TSV_HEADER = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext";
const LITERAL_TSV = `${TSV_HEADER}\n5\t1\t1\t1\t1\t1\t40\t60\t100\t20\t80\tCa\u0302u\n5\t1\t1\t1\t1\t2\t145\t60\t50\t20\t100\tho\u0309i\n5\t1\t1\t1\t2\t1\t20\t140\t80\t20\t60\tBa\u0300i\n`;

const geometry = {
  png: Buffer.from("rendered page"),
  pageWidth: 595,
  pageHeight: 842,
  pixelWidth: 1190,
  pixelHeight: 1684,
  scale: 2,
};

async function createFixtureModel(root: string): Promise<{ directory: string; model: NativeTesseractModel }> {
  const directory = join(root, "tessdata");
  const bytes = Buffer.from("test-model");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "vie.traineddata"), bytes);
  return {
    directory,
    model: {
      filename: "vie.traineddata",
      bytes: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    },
  };
}

async function makeRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "native-textbook-ocr-test-"));
}

async function expectEmptyDirectory(path: string): Promise<void> {
  expect((await readdir(path)).filter((entry) => entry.startsWith("native-tesseract-"))).toEqual([]);
}

describe("native Vietnamese Tesseract OCR", () => {
  it("executes native Tesseract with a verified model and returns parsed TSV output", async () => {
    fileSystemState.tsvModeAtRead = 0;
    const root = await makeRoot();
    const fixture = await createFixtureModel(root);
    const invocations: Array<{ command: string; args: string[]; options: { env: NodeJS.ProcessEnv; maxBuffer: number; timeout: number } }> = [];
    const provider = createNativeTesseractOcrProvider({
      modelDirectory: fixture.directory,
      model: fixture.model,
      tempRoot: root,
      execFile: async (command, args, options) => {
        invocations.push({ command, args, options });
        await expect(readFile(args[0] ?? "")).resolves.toEqual(geometry.png);
        await writeFile(`${args[1]}.tsv`, LITERAL_TSV);
        return { stdout: "", stderr: "" };
      },
    });

    await expect(provider.recognize(geometry)).resolves.toMatchObject({
      text: "Câu hỏi\nBài",
      confidence: 0.8,
      blocks: [
        { text: "Câu hỏi", x: 20, y: 30, width: 77.5, height: 10 },
        { text: "Bài", x: 10, y: 70, width: 40, height: 10 },
      ],
    });
    expect(invocations).toEqual([expect.objectContaining({
      command: "tesseract",
      args: [
        expect.stringMatching(/native-tesseract-[^/]+\/page\.png$/u),
        expect.stringMatching(/native-tesseract-[^/]+\/result$/u),
        "-l", "vie", "--oem", "1", "--psm", "3", "-c", "tessedit_create_tsv=1",
      ],
      options: expect.objectContaining({
        env: expect.objectContaining({ TESSDATA_PREFIX: fixture.directory }),
        timeout: 60_000,
      }),
    })]);
    expect(fileSystemState.tsvModeAtRead).toBe(0o600);
    await expectEmptyDirectory(root);
    await provider.close();
    await rm(root, { recursive: true, force: true });
  });

  it("pins and verifies both vie and eng models before a mixed-language profile", async () => {
    const root = await makeRoot();
    const fixture = await createFixtureModel(root);
    const engBytes = Buffer.from("test-eng-model");
    const engModel: NativeTesseractModel = { filename: "eng.traineddata", bytes: engBytes.length,
      sha256: createHash("sha256").update(engBytes).digest("hex") };
    await writeFile(join(fixture.directory, engModel.filename), engBytes);
    const calls: string[][] = [];
    const provider = createNativeTesseractOcrProvider({
      modelDirectory: fixture.directory, model: fixture.model, auxiliaryModels: [engModel],
      language: "vie+eng", pageSegmentationMode: 6, tempRoot: root,
      execFile: async (_command, args) => {
        calls.push(args);
        await writeFile(`${args[1]}.tsv`, LITERAL_TSV);
        return { stdout: "", stderr: "" };
      },
    });
    await provider.recognize(geometry);
    expect(calls[0]?.slice(calls[0]!.indexOf("-l"), calls[0]!.indexOf("-l") + 2)).toEqual(["-l", "vie+eng"]);
    await provider.close();

    await writeFile(join(fixture.directory, engModel.filename), "changed");
    const changed = createNativeTesseractOcrProvider({
      modelDirectory: fixture.directory, model: fixture.model, auxiliaryModels: [engModel],
      language: "vie+eng", tempRoot: root,
    });
    await expect(changed.recognize(geometry)).rejects.toMatchObject({ code: "native_ocr_model_invalid" });
    await expectEmptyDirectory(root);
    await changed.close();
    await rm(root, { recursive: true, force: true });
  });

  it("groups literal TSV words into NFC line blocks with scale-2 PDF coordinates", () => {
    expect(parseTesseractTsv(LITERAL_TSV, geometry)).toEqual({
      text: "Câu hỏi\nBài",
      confidence: 0.8,
      blocks: [
        { text: "Câu hỏi", x: 20, y: 30, width: 77.5, height: 10, fontName: null },
        { text: "Bài", x: 10, y: 70, width: 40, height: 10, fontName: null },
      ],
      lineEvidence: [
        { text: "Câu hỏi", x: 20, y: 30, width: 77.5, height: 10, confidence: 0.9 },
        { text: "Bài", x: 10, y: 70, width: 40, height: 10, confidence: 0.6 },
      ],
      coordinateSpace: { kind: "pdf_viewport_top_left", width: 595, height: 842 },
    });
  });

  it("pins TOC-column and numeric-anchor segmentation profiles in the exact command", async () => {
    const root = await makeRoot();
    const fixture = await createFixtureModel(root);
    const calls: string[][] = [];
    for (const options of [
      { pageSegmentationMode: 4 as const },
      { pageSegmentationMode: 6 as const, characterWhitelist: "0123456789" as const },
      { pageSegmentationMode: 7 as const, characterWhitelist: "0123456789" as const },
      { pageSegmentationMode: 11 as const, characterWhitelist: "0123456789" as const },
    ]) {
      const provider = createNativeTesseractOcrProvider({
        ...options, modelDirectory: fixture.directory, model: fixture.model, tempRoot: root,
        execFile: async (_command, args) => {
          calls.push(args);
          await writeFile(`${args[1]}.tsv`, LITERAL_TSV);
          return { stdout: "", stderr: "" };
        },
      });
      await provider.recognize(geometry);
      await provider.close();
    }
    expect(calls[0]).toContain("4");
    expect(calls[0]).not.toContain("tessedit_char_whitelist=0123456789");
    expect(calls.slice(1).map((args) => args[args.indexOf("--psm") + 1])).toEqual(["6", "7", "11"]);
    expect(calls.slice(1).every((args) => args.includes("tessedit_char_whitelist=0123456789"))).toBe(true);
    expect(Object.values(NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASHES)).toHaveLength(3);
    expect(new Set(Object.values(NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASHES)).size).toBe(3);
    await expectEmptyDirectory(root);
    await rm(root, { recursive: true, force: true });
  });

  it("fails closed on a TSV word box outside the rendered page", () => {
    const malformed = `${TSV_HEADER}\n5\t1\t1\t1\t1\t1\t1180\t0\t20\t10\t90\tSai`;
    expect(() => parseTesseractTsv(malformed, geometry)).toThrow("invalid_ocr_bbox");
  });

  it("rejects a TSV payload whose recognized text exceeds the shared page limit", () => {
    const oversized = `${TSV_HEADER}\n5\t1\t1\t1\t1\t1\t0\t0\t1\t1\t90\t${"x".repeat(TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage + 1)}`;
    expect(() => parseTesseractTsv(oversized, geometry)).toThrow("textbook_resource_limit_exceeded:textBytesPerPage");
  });

  it("rejects an oversized native TSV before materializing it and cleans the temporary directory", async () => {
    const root = await makeRoot();
    const fixture = await createFixtureModel(root);
    const provider = createNativeTesseractOcrProvider({
      modelDirectory: fixture.directory,
      model: fixture.model,
      tempRoot: root,
      execFile: async (_command, args) => {
        await writeFile(`${args[1]}.tsv`, "x".repeat(TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage * 8 + 1));
        return { stdout: "", stderr: "" };
      },
    });

    fileSystemState.rejectOversizedTsvRead = true;
    try {
      await expect(provider.recognize(geometry)).rejects.toMatchObject({ resource: "textBytesPerPage" });
    } finally {
      fileSystemState.rejectOversizedTsvRead = false;
    }
    await expectEmptyDirectory(root);
    await provider.close();
    await rm(root, { recursive: true, force: true });
  });

  it("returns command failure without retaining a private OCR directory", async () => {
    const root = await makeRoot();
    const fixture = await createFixtureModel(root);
    const provider = createNativeTesseractOcrProvider({
      modelDirectory: fixture.directory,
      model: fixture.model,
      tempRoot: root,
      execFile: async () => { throw new Error("tesseract unavailable"); },
    });

    await expect(provider.recognize(geometry)).rejects.toMatchObject({ code: "native_ocr_failed" });
    await expectEmptyDirectory(root);
    await provider.close();
    await rm(root, { recursive: true, force: true });
  });

  it("aborts a native OCR call and removes its private directory", async () => {
    const root = await makeRoot();
    const fixture = await createFixtureModel(root);
    const controller = new AbortController();
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const provider = createNativeTesseractOcrProvider({
      modelDirectory: fixture.directory,
      model: fixture.model,
      tempRoot: root,
      execFile: async (_command, _args, options) => new Promise((_resolve, reject) => {
        markStarted?.();
        options.signal?.addEventListener("abort", () => {
          reject(Object.assign(new Error("aborted"), { code: "ABORT_ERR" }));
        }, { once: true });
      }),
    });

    const recognition = provider.recognize(geometry, { signal: controller.signal });
    await started;
    controller.abort();
    await expect(recognition).rejects.toMatchObject({ code: "ocr_aborted" });
    await expectEmptyDirectory(root);
    await provider.close();
    await rm(root, { recursive: true, force: true });
  });

  it("maps a native timeout to a fail-closed OCR error and cleans up", async () => {
    const root = await makeRoot();
    const fixture = await createFixtureModel(root);
    const provider = createNativeTesseractOcrProvider({
      modelDirectory: fixture.directory,
      model: fixture.model,
      tempRoot: root,
      execFile: async () => {
        throw Object.assign(new Error("timed out"), { killed: true, signal: "SIGTERM" });
      },
    });

    await expect(provider.recognize(geometry)).rejects.toMatchObject({ code: "native_ocr_timeout" });
    await expectEmptyDirectory(root);
    await provider.close();
    await rm(root, { recursive: true, force: true });
  });

  it("verifies the native model before running a command", async () => {
    const root = await makeRoot();
    const directory = join(root, "tessdata");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(directory);
    await writeFile(join(directory, "vie.traineddata"), "wrong-model");
    const provider = createNativeTesseractOcrProvider({ modelDirectory: directory, tempRoot: root });

    await expect(provider.recognize(geometry)).rejects.toMatchObject({ code: "native_ocr_model_invalid" });
    await expectEmptyDirectory(root);
    await provider.close();
    await rm(root, { recursive: true, force: true });
  });
});
