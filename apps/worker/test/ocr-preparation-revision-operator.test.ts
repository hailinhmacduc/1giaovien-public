import { describe, expect, it } from "vitest";

import {
  parseOcrPreparationRevisionProbeArgs,
  runOcrProbeWithTimeout,
  stableOcrProjectionFailureCode,
} from "../scripts/probe-sgk-ocr-preparation-revision.js";

const hash = (digit: string) => digit.repeat(64);
const uuid = (digit: string) => `00000000-0000-4000-8000-00000000000${digit}`;

describe("OCR preparation revision read-only operator", () => {
  it("requires exact source, preparation, audit and page-inventory identities with a bounded page batch", () => {
    expect(parseOcrPreparationRevisionProbeArgs([
      `--edition-id=${uuid("1")}`, `--file-id=${uuid("2")}`,
      `--ingestion-run-id=${uuid("3")}`, `--preparation-run-id=${uuid("4")}`,
      `--expected-source-fingerprint=${hash("1")}`,
      `--expected-source-file-sha256=${hash("2")}`,
      `--expected-page-inventory-hash=${hash("3")}`,
      `--expected-audit-fingerprint=${hash("4")}`,
      "--pages=24,21,22,23,21", "--expected-blocked-lesson-count=1",
      "--private-root=/private/root", "--engine-root=/engine/root",
      "--source-download-timeout-ms=15000", "--total-batch-timeout-ms=60000",
    ])).toMatchObject({ pageNumbers: [21, 22, 23, 24], expectedBlockedLessonCount: 1,
      sourceDownloadTimeoutMs: 15_000, totalBatchTimeoutMs: 60_000 });
  });

  it("requires an absolute private pinned model root for the Tesseract engine", () => {
    const common = [
      `--edition-id=${uuid("1")}`, `--file-id=${uuid("2")}`,
      `--ingestion-run-id=${uuid("3")}`, `--preparation-run-id=${uuid("4")}`,
      `--expected-source-fingerprint=${hash("1")}`, `--expected-source-file-sha256=${hash("2")}`,
      `--expected-page-inventory-hash=${hash("3")}`, `--expected-audit-fingerprint=${hash("4")}`,
      "--pages=21,22", "--expected-blocked-lesson-count=1", "--private-root=/private/root",
      "--engine-root=/engine/root", "--ocr-engine=tesseract",
    ];
    expect(() => parseOcrPreparationRevisionProbeArgs(common)).toThrow("ocr_revision_probe_scope_invalid");
    expect(parseOcrPreparationRevisionProbeArgs([...common,
      "--tesseract-model-root=/private/models",
    ])).toMatchObject({ ocrEngine: "tesseract", tesseractModelRoot: "/private/models" });
  });

  it("accepts the content-free Paddle prose-segment projection mode but never combines it with Tesseract", () => {
    const common = [
      `--edition-id=${uuid("1")}`, `--file-id=${uuid("2")}`,
      `--ingestion-run-id=${uuid("3")}`, `--preparation-run-id=${uuid("4")}`,
      `--expected-source-fingerprint=${hash("1")}`, `--expected-source-file-sha256=${hash("2")}`,
      `--expected-page-inventory-hash=${hash("3")}`, `--expected-audit-fingerprint=${hash("4")}`,
      "--pages=21,22", "--expected-blocked-lesson-count=1", "--private-root=/private/root",
      "--engine-root=/engine/root", "--projection-mode=prose-segments",
    ];
    expect(parseOcrPreparationRevisionProbeArgs(common)).toMatchObject({
      ocrEngine: "paddle", projectionMode: "prose-segments",
    });
    expect(() => parseOcrPreparationRevisionProbeArgs([...common, "--ocr-engine=tesseract",
      "--tesseract-model-root=/private/models"])).toThrow("ocr_revision_probe_scope_invalid");
  });

  it("preserves allowlisted content-free Paddle failure codes and hides arbitrary provider errors", () => {
    expect(stableOcrProjectionFailureCode(new Error("paddle_ocr_bbox_overlap"))).toBe("paddle_ocr_bbox_overlap");
    expect(stableOcrProjectionFailureCode(new Error("raw source text"))).toBe("ocr_revision_inference_failed");
  });

  it("enforces bounded source and total probe timeouts with stable content-free reasons", async () => {
    await expect(runOcrProbeWithTimeout(async (signal) => await new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("raw provider timeout")), { once: true });
    }), 5, "ocr_revision_source_download_timeout")).rejects
      .toThrow("ocr_revision_source_download_timeout");
    await expect(runOcrProbeWithTimeout(async () => "ok", 50, "ocr_revision_batch_timeout"))
      .resolves.toBe("ok");
    await expect(runOcrProbeWithTimeout(async () => "unsafe", 50,
      "raw timeout text" as "ocr_revision_batch_timeout"))
      .rejects.toThrow("ocr_revision_probe_timeout_invalid");
  });

  it.each([
    ["missing_source", []],
    ["empty_pages", ["--pages=0"]],
    ["unbounded_pages", [`--pages=${Array.from({ length: 26 }, (_, index) => index + 1).join(",")}`]],
    ["relative_private_root", ["--private-root=relative"]],
  ])("rejects %s fail closed", (_reason, overrides) => {
    const base = [
      `--edition-id=${uuid("1")}`, `--file-id=${uuid("2")}`,
      `--ingestion-run-id=${uuid("3")}`, `--preparation-run-id=${uuid("4")}`,
      `--expected-source-fingerprint=${hash("1")}`,
      `--expected-source-file-sha256=${hash("2")}`,
      `--expected-page-inventory-hash=${hash("3")}`,
      `--expected-audit-fingerprint=${hash("4")}`,
      "--pages=21,22", "--expected-blocked-lesson-count=1",
      "--private-root=/private/root", "--engine-root=/engine/root",
    ];
    const names = new Set(overrides.map((flag) => flag.split("=")[0]));
    const args = _reason === "missing_source" ? [] : [...base.filter((flag) => !names.has(flag.split("=")[0])), ...overrides];
    expect(() => parseOcrPreparationRevisionProbeArgs(args)).toThrow(/ocr_revision_probe_/u);
  });
});
