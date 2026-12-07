import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  FORMULA_MODEL_SHA256,
  LAYOUT_MODEL_SHA256,
  OPEN_SOURCE_VISUAL_LIMITS,
  buildOpenSourceVisualValidationVersion,
  createOpenSourceVisualOcrAdapter,
  parseOpenSourceVisualResult,
} from "../src/textbooks/open-source-visual-ocr.js";

const formulaTokenizerSha256 = "2811d82701ec97c192fa256aa2b4516929373870ae660326cc5b1dc879b95ff2";
const image = Buffer.from("source-bound-png");
const imageSha256 = createHash("sha256").update(image).digest("hex");
const layoutOnlyResult = {
  version: "sgk-open-source-visual-v1",
  engine: "oar-ocr",
  engineVersion: "0.9.0",
  layoutModelSha256: "c2336493a0a13cd9b9b457ca68aea370b327c362a4a7da4917c2bba96029bceb",
  formulaModelSha256: null,
  formulaTokenizerSha256: null,
  inferenceMode: "page",
  pipelineVariant: "structure",
  inputPngSha256: imageSha256,
  formulaCrop: null,
  status: "complete",
  assets: [
    { assetType: "diagram", text: "diagram", confidence: 0.91, bbox: { x: 5, y: 10, width: 40, height: 30 } },
  ],
} as const;

function output(value: unknown): { stdout: string; stderr: string } {
  return { stdout: JSON.stringify(value), stderr: "sgk_ocr_sidecar status=complete assets=1 formula=disabled elapsed_ms=12\n" };
}

describe("open-source SGK visual result boundary", () => {
  it("accepts only the pinned OAR layout identity and narrow complete schema", () => {
    expect(parseOpenSourceVisualResult(JSON.stringify(layoutOnlyResult), { formulaEnabled: false }))
      .toEqual(layoutOnlyResult);
  });

  it.each([
    ["an unknown root field", { ...layoutOnlyResult, extra: true }],
    ["a stale contract version", { ...layoutOnlyResult, version: "sgk-open-source-visual-v0" }],
    ["another engine", { ...layoutOnlyResult, engine: "paid-vision" }],
    ["another engine version", { ...layoutOnlyResult, engineVersion: "0.9.1" }],
    ["another layout model", { ...layoutOnlyResult, layoutModelSha256: "a".repeat(64) }],
    ["an unknown asset field", { ...layoutOnlyResult, assets: [{ ...layoutOnlyResult.assets[0], caption: "invented" }] }],
    ["an unsupported asset type", { ...layoutOnlyResult, assets: [{ ...layoutOnlyResult.assets[0], assetType: "callout" }] }],
    ["a non-deterministic non-formula caption", { ...layoutOnlyResult, assets: [{ ...layoutOnlyResult.assets[0], text: "Hình minh hoạ" }] }],
    ["a non-finite confidence", { ...layoutOnlyResult, assets: [{ ...layoutOnlyResult.assets[0], confidence: Number.NaN }] }],
    ["confidence above one", { ...layoutOnlyResult, assets: [{ ...layoutOnlyResult.assets[0], confidence: 1.01 }] }],
    ["a box outside the page", { ...layoutOnlyResult, assets: [{ ...layoutOnlyResult.assets[0], bbox: { x: 90, y: 10, width: 11, height: 20 } }] }],
    ["a zero-area box", { ...layoutOnlyResult, assets: [{ ...layoutOnlyResult.assets[0], bbox: { x: 5, y: 10, width: 0, height: 20 } }] }],
    ["assets on an unresolved result", { ...layoutOnlyResult, status: "unresolved", assets: layoutOnlyResult.assets }],
  ])("rejects %s", (_label, value) => {
    expect(() => parseOpenSourceVisualResult(JSON.stringify(value), { formulaEnabled: false }))
      .toThrow("open_source_visual_output_invalid");
  });

  it("bounds asset count and UTF-8 text before persistence", () => {
    const tooMany = Array.from({ length: OPEN_SOURCE_VISUAL_LIMITS.maxAssets + 1 }, () => layoutOnlyResult.assets[0]);
    expect(() => parseOpenSourceVisualResult(JSON.stringify({ ...layoutOnlyResult, assets: tooMany }), { formulaEnabled: false }))
      .toThrow("open_source_visual_output_invalid");
    expect(() => parseOpenSourceVisualResult(JSON.stringify({
      ...layoutOnlyResult,
      assets: [{ ...layoutOnlyResult.assets[0], assetType: "formula", text: "x".repeat(OPEN_SOURCE_VISUAL_LIMITS.maxAssetTextBytes + 1) }],
      formulaModelSha256: FORMULA_MODEL_SHA256,
    }), { formulaEnabled: true })).toThrow("open_source_visual_output_invalid");
  });

  it("requires the pinned FormulaNet identity and a non-empty transcript even when token confidence is unavailable", () => {
    const formula = { assetType: "formula", text: "x^2 + y^2 = 1", confidence: 0, bbox: { x: 10, y: 10, width: 60, height: 15 } };
    const enabled = {
      ...layoutOnlyResult,
      formulaModelSha256: FORMULA_MODEL_SHA256,
      formulaTokenizerSha256,
      assets: [formula],
    };
    expect(parseOpenSourceVisualResult(JSON.stringify(enabled), { formulaEnabled: true })).toEqual(enabled);
    expect(() => parseOpenSourceVisualResult(JSON.stringify({ ...enabled, formulaModelSha256: null }), { formulaEnabled: true }))
      .toThrow("open_source_visual_output_invalid");
    expect(() => parseOpenSourceVisualResult(JSON.stringify({ ...enabled, formulaTokenizerSha256: null }), { formulaEnabled: true }))
      .toThrow("open_source_visual_output_invalid");
    expect(() => parseOpenSourceVisualResult(JSON.stringify({ ...enabled, formulaTokenizerSha256: "a".repeat(64) }), { formulaEnabled: true }))
      .toThrow("open_source_visual_output_invalid");
    expect(() => parseOpenSourceVisualResult(JSON.stringify({ ...enabled, assets: [{ ...formula, text: " " }] }), { formulaEnabled: true }))
      .toThrow("open_source_visual_output_invalid");
    expect(() => parseOpenSourceVisualResult(JSON.stringify(enabled), { formulaEnabled: false }))
      .toThrow("open_source_visual_output_invalid");
  });
});

describe("local OAR sidecar adapter", () => {
  it("verifies the source image hash before invoking one absolute-path sidecar process", async () => {
    const root = await mkdtemp(join(tmpdir(), "open-source-visual-test-"));
    const invocations: Array<{ command: string; args: string[]; options: { maxBuffer: number; timeout: number; signal?: AbortSignal } }> = [];
    const adapter = createOpenSourceVisualOcrAdapter({
      sidecarPath: "/opt/sgk/bin/sgk-ocr-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
      tempRoot: root,
      execFile: async (command, args, options) => {
        invocations.push({ command, args, options });
        return output(layoutOnlyResult);
      },
    });

    await expect(adapter.extract({ image, sourceRenderedImageSha256: imageSha256 })).resolves.toEqual(layoutOnlyResult);
    expect(invocations).toEqual([{
      command: "/opt/sgk/bin/sgk-ocr-sidecar",
      args: [
        "--input", expect.stringMatching(/^\/.*\/page\.png$/u),
        "--expected-input-sha256", imageSha256,
        "--layout-model", "/opt/sgk/models/pp-doclayout-s.onnx",
      ],
      options: expect.objectContaining({
        maxBuffer: OPEN_SOURCE_VISUAL_LIMITS.maxStdoutBytes,
        timeout: OPEN_SOURCE_VISUAL_LIMITS.timeoutMs,
      }),
    }]);
    expect(await readdir(root)).toEqual([]);

    await expect(adapter.extract({ image, sourceRenderedImageSha256: "0".repeat(64) }))
      .rejects.toMatchObject({ code: "source_image_hash_mismatch" });
    expect(invocations).toHaveLength(1);
    await rm(root, { recursive: true, force: true });
  });

  it("runs formula extraction only with both absolute pinned FormulaNet artifacts", async () => {
    const adapter = createOpenSourceVisualOcrAdapter({
      sidecarPath: "/opt/sgk/bin/sgk-ocr-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
      formulaModelPath: "/opt/sgk/models/pp-formulanet-s.onnx",
      formulaTokenizerPath: "/opt/sgk/models/pp-formulanet-tokenizer.json",
      execFile: async (_command, args) => {
        expect(args).toEqual([
          "--input", expect.stringMatching(/^\/.*\/page\.png$/u),
          "--expected-input-sha256", imageSha256,
          "--layout-model", "/opt/sgk/models/pp-doclayout-s.onnx",
          "--formula-model", "/opt/sgk/models/pp-formulanet-s.onnx",
          "--formula-tokenizer", "/opt/sgk/models/pp-formulanet-tokenizer.json",
        ]);
        return output({
          ...layoutOnlyResult,
          formulaModelSha256: FORMULA_MODEL_SHA256,
          formulaTokenizerSha256,
          assets: [],
        });
      },
    });

    await expect(adapter.extract({ image, sourceRenderedImageSha256: imageSha256 }))
      .resolves.toMatchObject({
        formulaModelSha256: FORMULA_MODEL_SHA256,
        formulaTokenizerSha256,
      });
    expect(() => createOpenSourceVisualOcrAdapter({
      sidecarPath: "/opt/sgk/bin/sgk-ocr-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
      formulaModelPath: "/opt/sgk/models/pp-formulanet-s.onnx",
    })).toThrow("open_source_visual_path_invalid");
    expect(() => createOpenSourceVisualOcrAdapter({
      sidecarPath: "relative-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
    })).toThrow("open_source_visual_path_invalid");
  });

  it("passes one bounded source-associated crop and verifies returned crop provenance", async () => {
    const crop = {
      bbox: { x: 472, y: 1470, width: 360, height: 66 },
      rgbSha256: "d".repeat(64),
    };
    const cropResult = {
      ...layoutOnlyResult,
      formulaModelSha256: FORMULA_MODEL_SHA256,
      formulaTokenizerSha256,
      inferenceMode: "formula_crop",
      pipelineVariant: "formula_crop",
      formulaCrop: crop,
      assets: [{
        assetType: "formula",
        text: "x^2",
        confidence: 0,
        bbox: { x: 39, y: 87, width: 30, height: 3 },
      }],
    } as const;
    const adapter = createOpenSourceVisualOcrAdapter({
      sidecarPath: "/opt/sgk/bin/sgk-ocr-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
      formulaModelPath: "/opt/sgk/models/pp-formulanet-s.onnx",
      formulaTokenizerPath: "/opt/sgk/models/pp-formulanet-tokenizer.json",
      execFile: async (_command, args) => {
        expect(args).toEqual([
          "--input", expect.stringMatching(/^\/.*\/page\.png$/u),
          "--expected-input-sha256", imageSha256,
          "--layout-model", "/opt/sgk/models/pp-doclayout-s.onnx",
          "--formula-model", "/opt/sgk/models/pp-formulanet-s.onnx",
          "--formula-tokenizer", "/opt/sgk/models/pp-formulanet-tokenizer.json",
          "--formula-crop-bbox", "472,1470,360,66",
          "--formula-crop-rgb-sha256", crop.rgbSha256,
        ]);
        return output(cropResult);
      },
    });

    await expect(adapter.extract({
      image,
      sourceRenderedImageSha256: imageSha256,
      formulaCrop: crop,
    })).resolves.toEqual(cropResult);

    await expect(adapter.extract({
      image,
      sourceRenderedImageSha256: imageSha256,
      formulaCrop: { ...crop, bbox: { ...crop.bbox, width: Number.MAX_SAFE_INTEGER } },
    })).rejects.toMatchObject({ code: "open_source_visual_output_invalid" });

    const malformedAdapter = createOpenSourceVisualOcrAdapter({
      sidecarPath: "/opt/sgk/bin/sgk-ocr-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
      formulaModelPath: "/opt/sgk/models/pp-formulanet-s.onnx",
      formulaTokenizerPath: "/opt/sgk/models/pp-formulanet-tokenizer.json",
      execFile: async () => output({ ...cropResult, engine: "invalid" }),
    });
    const malformed = await malformedAdapter.extract({
      image,
      sourceRenderedImageSha256: imageSha256,
      formulaCrop: crop,
    });
    expect(malformed).toMatchObject({
      inferenceMode: "formula_crop",
      pipelineVariant: "adapter_output_unresolved",
      formulaCrop: crop,
      status: "unresolved",
      assets: [],
    });
    expect(parseOpenSourceVisualResult(JSON.stringify(malformed), { formulaEnabled: true }))
      .toEqual(malformed);
    expect(() => buildOpenSourceVisualValidationVersion(malformed)).not.toThrow();
    expect(buildOpenSourceVisualValidationVersion(malformed))
      .not.toBe(buildOpenSourceVisualValidationVersion({ ...cropResult, status: "unresolved" }));
  });

  it("serializes concurrent calls at one sidecar process", async () => {
    let active = 0;
    let peak = 0;
    let releaseFirst: (() => void) | undefined;
    const firstMayFinish = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    let callCount = 0;
    const adapter = createOpenSourceVisualOcrAdapter({
      sidecarPath: "/opt/sgk/bin/sgk-ocr-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
      execFile: async () => {
        callCount += 1;
        active += 1;
        peak = Math.max(peak, active);
        markStarted?.();
        if (callCount === 1) await firstMayFinish;
        active -= 1;
        return output(layoutOnlyResult);
      },
    });

    const first = adapter.extract({ image, sourceRenderedImageSha256: imageSha256 });
    const second = adapter.extract({ image, sourceRenderedImageSha256: imageSha256 });
    await started;
    expect(callCount).toBe(1);
    releaseFirst?.();
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(peak).toBe(1);
  });

  it.each([
    ["nonzero exit", Object.assign(new Error("process failed"), { code: 2 }), "open_source_visual_process_failed"],
    ["timeout", Object.assign(new Error("timed out"), { killed: true, signal: "SIGTERM" }), "open_source_visual_timeout"],
  ])("fails closed on %s without accepting output", async (_label, failure, code) => {
    const adapter = createOpenSourceVisualOcrAdapter({
      sidecarPath: "/opt/sgk/bin/sgk-ocr-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
      execFile: async () => { throw failure; },
    });
    await expect(adapter.extract({ image, sourceRenderedImageSha256: imageSha256 })).rejects.toMatchObject({ code });
  });

  it("aborts before process construction and propagates a running abort", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    let calls = 0;
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const adapter = createOpenSourceVisualOcrAdapter({
      sidecarPath: "/opt/sgk/bin/sgk-ocr-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
      execFile: async (_command, _args, options) => new Promise((_resolve, reject) => {
        calls += 1;
        markStarted?.();
        options.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { code: "ABORT_ERR" })), { once: true });
      }),
    });
    await expect(adapter.extract({ image, sourceRenderedImageSha256: imageSha256, signal: preAborted.signal }))
      .rejects.toMatchObject({ code: "open_source_visual_aborted" });
    expect(calls).toBe(0);

    const running = new AbortController();
    const extraction = adapter.extract({ image, sourceRenderedImageSha256: imageSha256, signal: running.signal });
    await started;
    running.abort();
    await expect(extraction).rejects.toMatchObject({ code: "open_source_visual_aborted" });
  });

  it("rejects stdout and stderr beyond separate resource ceilings", async () => {
    const makeAdapter = (result: { stdout: string; stderr: string }) => createOpenSourceVisualOcrAdapter({
      sidecarPath: "/opt/sgk/bin/sgk-ocr-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
      execFile: async () => result,
    });
    await expect(makeAdapter({ stdout: "x".repeat(OPEN_SOURCE_VISUAL_LIMITS.maxStdoutBytes + 1), stderr: "" })
      .extract({ image, sourceRenderedImageSha256: imageSha256 })).rejects.toMatchObject({ code: "open_source_visual_stdout_too_large" });
    await expect(makeAdapter({ stdout: JSON.stringify(layoutOnlyResult), stderr: "x".repeat(OPEN_SOURCE_VISUAL_LIMITS.maxStderrBytes + 1) })
      .extract({ image, sourceRenderedImageSha256: imageSha256 })).rejects.toMatchObject({ code: "open_source_visual_stderr_too_large" });
  });

  it("downgrades bounded malformed or incomplete machine JSON to unresolved staging", async () => {
    const adapter = createOpenSourceVisualOcrAdapter({
      sidecarPath: "/opt/sgk/bin/sgk-ocr-sidecar",
      layoutModelPath: "/opt/sgk/models/pp-doclayout-s.onnx",
      execFile: async () => ({ stdout: JSON.stringify({ ...layoutOnlyResult, engine: "unexpected" }), stderr: "" }),
    });

    await expect(adapter.extract({ image, sourceRenderedImageSha256: imageSha256 })).resolves.toEqual({
      version: "sgk-open-source-visual-v1",
      engine: "oar-ocr",
      engineVersion: "0.9.0",
      layoutModelSha256: LAYOUT_MODEL_SHA256,
      formulaModelSha256: null,
      formulaTokenizerSha256: null,
      inferenceMode: "page",
      pipelineVariant: "adapter_output_unresolved",
      inputPngSha256: imageSha256,
      formulaCrop: null,
      status: "unresolved",
      assets: [],
    });
  });
});

describe("open-source SGK visual validation provenance", () => {
  it("binds page SHA, mode, pipeline variant, bbox, crop RGB SHA, and all models into validation identity", () => {
    const parentVersion = buildOpenSourceVisualValidationVersion(layoutOnlyResult);
    const fallbackVersion = buildOpenSourceVisualValidationVersion({
      ...layoutOnlyResult,
      pipelineVariant: "layout_only_table_fallback",
    });
    const adapterUnresolvedVersion = buildOpenSourceVisualValidationVersion({
      ...layoutOnlyResult,
      pipelineVariant: "adapter_output_unresolved",
      status: "unresolved",
    });
    const cropA = {
      ...layoutOnlyResult,
      formulaModelSha256: FORMULA_MODEL_SHA256,
      formulaTokenizerSha256,
      inferenceMode: "formula_crop" as const,
      pipelineVariant: "formula_crop" as const,
      formulaCrop: { bbox: { x: 1, y: 2, width: 3, height: 4 }, rgbSha256: "d".repeat(64) },
    };
    const cropB = {
      ...cropA,
      formulaCrop: { ...cropA.formulaCrop, bbox: { ...cropA.formulaCrop.bbox, x: 2 } },
    };
    const cropC = { ...cropA, formulaCrop: { ...cropA.formulaCrop, rgbSha256: "e".repeat(64) } };

    expect(parentVersion).toMatch(/^sgk-oar-ocr-0\.9\.0-asset-v2-source-[a-f0-9]{64}$/u);
    expect(new Set([
      parentVersion,
      fallbackVersion,
      adapterUnresolvedVersion,
      buildOpenSourceVisualValidationVersion(cropA),
      buildOpenSourceVisualValidationVersion(cropB),
      buildOpenSourceVisualValidationVersion(cropC),
      buildOpenSourceVisualValidationVersion({ ...layoutOnlyResult, inputPngSha256: "f".repeat(64) }),
    ])).toHaveProperty("size", 7);
  });
});

expect(LAYOUT_MODEL_SHA256).toBe(layoutOnlyResult.layoutModelSha256);
