import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  parsePaddleLayoutProbeArgs,
  runPaddleFullInventoryPageBatch,
  runPaddlePageBatch,
} from "../scripts/probe-sgk-paddle-layout.js";
import {
  buildPaddleFullInventoryManifest,
  summarizePaddleFullInventoryManifestPreview,
} from "../src/textbooks/paddle-full-inventory-checkpoint.js";

const editionId = "00000000-0000-4000-8000-000000000001";
const ingestionRunId = "00000000-0000-4000-8000-000000000002";
const hash = (digit: string) => digit.repeat(64);

describe("Paddle SGK layout probe operator", () => {
  it("requires exact source/audit/private-engine scope and <=25 explicit pages", () => {
    expect(parsePaddleLayoutProbeArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`,
      `--expected-source-fingerprint=${hash("a")}`, `--expected-audit-fingerprint=${hash("b")}`,
      "--pages=6,7", "--private-root=/private/catalog", "--engine-root=/private/paddle",
    ])).toMatchObject({ mode: "single-source", pageNumbers: [6, 7] });
    expect(() => parsePaddleLayoutProbeArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`,
      `--expected-source-fingerprint=${hash("a")}`, `--expected-audit-fingerprint=${hash("b")}`,
      `--pages=${Array.from({ length: 26 }, (_, index) => index + 1).join(",")}`,
      "--private-root=/private/catalog", "--engine-root=/private/paddle",
    ])).toThrow("paddle_probe_pages_invalid");
    expect(() => parsePaddleLayoutProbeArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`,
      `--expected-source-fingerprint=${hash("a")}`, "--pages=6",
      "--private-root=/private/catalog", "--engine-root=/private/paddle",
    ])).toThrow("paddle_probe_scope_invalid");
  });

  it("accepts only an exact dry-run full-inventory scope with a bounded page batch", () => {
    expect(parsePaddleLayoutProbeArgs([
      "--mode=full-inventory", "--expected-source-count=109",
      `--expected-source-manifest-hash=${hash("c")}`, `--expected-audit-fingerprint=${hash("b")}`,
      "--limit=25", "--checkpoint-file=/private/catalog/paddle-inventory.json",
      "--private-root=/private/catalog", "--engine-root=/private/paddle",
    ])).toEqual({
      mode: "full-inventory", expectedSourceCount: 109, expectedSourceManifestHash: hash("c"),
      expectedAuditFingerprint: hash("b"), limit: 25,
      checkpointFile: "/private/catalog/paddle-inventory.json",
      privateRoot: "/private/catalog", engineRoot: "/private/paddle",
    });
    expect(() => parsePaddleLayoutProbeArgs([
      "--mode=full-inventory", "--expected-source-count=109",
      `--expected-audit-fingerprint=${hash("b")}`, "--limit=25",
      "--checkpoint-file=/private/catalog/paddle-inventory.json",
      "--private-root=/private/catalog", "--engine-root=/private/paddle",
    ])).toThrow("paddle_full_inventory_scope_invalid");
    expect(() => parsePaddleLayoutProbeArgs([
      "--mode=full-inventory", "--expected-source-count=109",
      `--expected-source-manifest-hash=${hash("c")}`, `--expected-audit-fingerprint=${hash("b")}`,
      "--limit=26", "--checkpoint-file=/private/catalog/paddle-inventory.json",
      "--private-root=/private/catalog", "--engine-root=/private/paddle",
    ])).toThrow("paddle_full_inventory_limit_invalid");
    expect(() => parsePaddleLayoutProbeArgs([
      "--mode=full-inventory", "--expected-source-count=109",
      `--expected-source-manifest-hash=${hash("c")}`, `--expected-audit-fingerprint=${hash("b")}`,
      "--limit=25", `--edition-id=${editionId}`,
      "--checkpoint-file=/private/catalog/paddle-inventory.json",
      "--private-root=/private/catalog", "--engine-root=/private/paddle",
    ])).toThrow("paddle_probe_arguments_invalid");
    expect(() => parsePaddleLayoutProbeArgs([
      "--mode=full-inventory", "--expected-source-count=109",
      `--expected-source-manifest-hash=${hash("c")}`, `--expected-audit-fingerprint=${hash("b")}`,
      "--limit=25", "--checkpoint-file=/private/other/paddle-inventory.json",
      "--private-root=/private/catalog", "--engine-root=/private/paddle",
    ])).toThrow("paddle_full_inventory_private_paths_required");
  });

  it("accepts a content-free manifest preview with only the audit fence", () => {
    expect(parsePaddleLayoutProbeArgs([
      "--mode=full-inventory-manifest-preview", `--expected-audit-fingerprint=${hash("b")}`,
    ])).toEqual({ mode: "full-inventory-manifest-preview", expectedAuditFingerprint: hash("b") });
    expect(() => parsePaddleLayoutProbeArgs([
      "--mode=full-inventory-manifest-preview", `--expected-audit-fingerprint=${hash("b")}`,
      "--checkpoint-file=/private/catalog/paddle-inventory.json",
    ])).toThrow("paddle_probe_arguments_invalid");
    expect(() => parsePaddleLayoutProbeArgs([
      "--mode=full-inventory-manifest-preview", "--expected-audit-fingerprint=invalid",
    ])).toThrow("paddle_full_inventory_preview_scope_invalid");
  });

  it("summarizes a manifest without source, file, page or text identities", () => {
    const manifest = buildPaddleFullInventoryManifest([{
      editionId: "00000000-0000-4000-8000-000000000001",
      fileId: "00000000-0000-4000-8000-000000000002",
      ingestionRunId: "00000000-0000-4000-8000-000000000003",
      preparationRunId: "00000000-0000-4000-8000-000000000004",
      sourceFingerprint: hash("1"), sourceFileSha256: hash("2"), sourceFileSizeBytes: "100",
      pageCount: 2, pages: [1, 2].map((pageNumber) => ({ pageNumber,
        pageId: `10000000-0000-4000-8000-00000000000${pageNumber}`, pageContentHash: hash(String(pageNumber + 2)) })),
    }]);
    const preview = summarizePaddleFullInventoryManifestPreview(manifest);
    expect(preview).toEqual({ mode: "full_inventory_manifest_preview", sourceCount: 1,
      sourceManifestHash: manifest.sourceManifestHash, totalPageCount: 2, targetIdentityVerified: true });
    expect(Object.keys(preview)).toEqual([
      "mode", "sourceCount", "sourceManifestHash", "totalPageCount", "targetIdentityVerified",
    ]);
    expect(JSON.stringify(preview)).not.toMatch(/edition|file|run|path|pageId|pageContent|text/iu);
  });

  it("runs strict recognition for every ordered page before lazily diagnosing only strict-zero pages", async () => {
    const source = await readFile(new URL("../scripts/probe-sgk-paddle-layout.ts", import.meta.url), "utf8");
    const runner = await readFile(new URL("../scripts/paddle-sgk-infer.py", import.meta.url), "utf8");
    const runnerPath = fileURLToPath(new URL("../scripts/paddle-sgk-infer.py", import.meta.url));
    const python = String.raw`
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("paddle_runner", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
events = []
pages = [
  {"ordinal": 1, "pageNumber": 1, "pageId": "10000000-0000-4000-8000-000000000001", "pageContentHash": "a" * 64, "imageSha256": "1" * 64, "imagePath": "one"},
  {"ordinal": 2, "pageNumber": 2, "pageId": "10000000-0000-4000-8000-000000000002", "pageContentHash": "b" * 64, "imageSha256": "2" * 64, "imagePath": "two"},
  {"ordinal": 3, "pageNumber": 3, "pageId": "10000000-0000-4000-8000-000000000003", "pageContentHash": "c" * 64, "imageSha256": "3" * 64, "imagePath": "three"},
  {"ordinal": 4, "pageNumber": 4, "pageId": "10000000-0000-4000-8000-000000000004", "pageContentHash": "d" * 64, "imageSha256": "4" * 64, "imagePath": "four"},
  {"ordinal": 5, "pageNumber": 5, "pageId": "10000000-0000-4000-8000-000000000005", "pageContentHash": "e" * 64, "imageSha256": "5" * 64, "imagePath": "five"},
]
def load_profiles(layout, det, rec, include_strict=True, include_diagnostic=True):
  events.append(f"load:{include_strict}:{include_diagnostic}")
  return {"versions": {"paddle": "3.2.0", "paddleocr": "3.2.0", "paddlex": "3.2.1"}}
def recognition(image_sha, image, profiles):
  events.append(f"strict:{image}")
  if image == "one":
    return {"layout": [{"label": "header", "score": 0.95}], "ocr": [{"text": "x", "score": 0.96}]}
  if image == "three":
    return {"layout": [{"label": "image", "score": 0.97, "bbox": [0, 0, 100, 100]}],
            "ocr": [{"text": "visual noise", "score": 0.96, "bbox": [10, 10, 90, 90]}]}
  if image == "four":
    return {"layout": [{"label": "image", "score": 0.97, "bbox": [0, 0, 100, 100]},
                       {"label": "header", "score": 0.96, "bbox": [10, 10, 90, 90]}],
            "ocr": [{"text": "visual noise", "score": 0.96, "bbox": [20, 20, 80, 80]}]}
  if image == "five":
    return {"layout": [{"label": "image", "score": 0.97, "bbox": [0, 0, 100, 100]}],
            "ocr": [{"text": "visual noise", "score": 0.96, "bbox": [10, 10, 90, 90]},
                    {"text": "outside heading", "score": 0.97, "bbox": [200, 200, 400, 250]}]}
  return {"layout": [], "ocr": []}
def diagnostic(image_sha, image, profiles):
  events.append(f"diagnostic:{image}")
  return {"diagnosticMode": "zero_threshold", "diagnostic": {"rawLayoutBoxCount": 0}}
module.load_profiles = load_profiles
module.load_image = lambda path: path
module.run_recognition = recognition
module.run_diagnostic = diagnostic
results = module.process_batch_pages(pages, "layout", "det", "rec")
first_events = list(events)
def failed_diagnostic(image_sha, image, profiles):
  raise module.RunnerFailure("paddle_runner_diagnostic_shape_invalid")
module.run_diagnostic = failed_diagnostic
failed_results = module.process_batch_pages(pages, "layout", "det", "rec")
print(json.dumps({"events": first_events, "results": results, "failedResults": failed_results}))
`;
    const behavior = JSON.parse(execFileSync("python3", ["-c", python, runnerPath], { encoding: "utf8" }));
    expect(behavior.events).toEqual([
      "load:True:False", "strict:one", "strict:two", "strict:three", "strict:four", "strict:five",
      "load:False:True",
      "diagnostic:two", "diagnostic:three",
    ]);
    expect(behavior.results.map((result: { outcome: string; diagnostic?: unknown }) => ({
      outcome: result.outcome, hasDiagnostic: result.diagnostic !== undefined,
    }))).toEqual([
      { outcome: "accepted", hasDiagnostic: false },
      { outcome: "accepted", hasDiagnostic: true },
      { outcome: "accepted", hasDiagnostic: true },
      { outcome: "accepted", hasDiagnostic: false },
      { outcome: "accepted", hasDiagnostic: false },
    ]);
    expect(behavior.failedResults.map((result: { outcome: string; reasonCode?: string }) => ({
      outcome: result.outcome, reasonCode: result.reasonCode,
    }))).toEqual([
      { outcome: "accepted", reasonCode: undefined },
      { outcome: "failed", reasonCode: "paddle_runner_diagnostic_shape_invalid" },
      { outcome: "failed", reasonCode: "paddle_runner_diagnostic_shape_invalid" },
      { outcome: "accepted", reasonCode: undefined },
      { outcome: "accepted", reasonCode: undefined },
    ]);
    expect(source).toContain("rawDiagnostics:");
    expect(source).toContain("failedDiagnostics:");
    expect(source).not.toMatch(/diagnostic\.(text|bbox|coordinate)/u);
    const normalResult = runner.slice(runner.indexOf("layout = ["));
    expect(normalResult).toContain('final_polygons = ocr_res.get("rec_polys", [])');
    expect(normalResult).toContain("len(texts) == len(scores) == len(boxes) == len(final_polygons)");
    expect(normalResult).not.toContain("len(detector_boxes)");
  });

  it("continues a bounded read-only inventory after a content-free page failure", async () => {
    const png = Buffer.from("fixture");
    const pages = [1, 2, 3].map((pageNumber) => ({ pageNumber, png, imageSha256: hash(String(pageNumber)) }));
    const result = await runPaddlePageBatch(pages, {
      recognize: async (input) => {
        if (input.imageSha256 === hash("2")) throw new Error("paddle_runner_ocr_shape_invalid");
        return { page: input.imageSha256 } as never;
      },
      diagnose: async (input) => ({ width: input.imageSha256.length }) as never,
    });
    expect(result.recognized.map((page) => page.pageNumber)).toEqual([1, 3]);
    expect(result.failures).toEqual([{ pageNumber: 2, reasonCode: "paddle_runner_ocr_shape_invalid",
      diagnostic: { width: 64 } }]);
    expect(JSON.stringify(result)).not.toMatch(/fixture/u);
  });

  it("stops a full-inventory batch at the first failed page and retains its content-free diagnostic", async () => {
    const png = Buffer.from("fixture");
    const pages = [1, 2, 3].map((pageNumber) => ({ pageNumber, png,
      pageId: `10000000-0000-4000-8000-00000000000${pageNumber}`,
      pageContentHash: hash(String(pageNumber + 3)), imageSha256: hash(String(pageNumber)) }));
    let batchCalls = 0;
    const result = await runPaddleFullInventoryPageBatch(pages, {
      processBatch: async (input) => {
        batchCalls += 1;
        return input.map((page, index) => index === 1
          ? { ...page, outcome: "failed" as const, reasonCode: "paddle_runner_ocr_shape_invalid",
            diagnostic: { image: page.imageSha256 } as never }
          : { ...page, outcome: "accepted" as const,
            result: { regions: [{}], lines: [], page: page.imageSha256 } as never });
      },
    });
    expect(result.recognized.map((page) => page.pageNumber)).toEqual([1]);
    expect(result.failure).toEqual({ pageNumber: 2, imageSha256: hash("2"),
      reasonCode: "paddle_runner_ocr_shape_invalid", diagnostic: { image: hash("2") } });
    expect(batchCalls).toBe(1);
  });

  it("does not advance past a strict-zero accepted page whose required diagnostic is missing", async () => {
    const png = Buffer.from("fixture");
    const pages = [1, 2, 3].map((pageNumber) => ({ pageNumber, png,
      pageId: `10000000-0000-4000-8000-00000000000${pageNumber}`,
      pageContentHash: hash(String(pageNumber + 3)), imageSha256: hash(String(pageNumber)) }));
    const result = await runPaddleFullInventoryPageBatch(pages, {
      processBatch: async (input) => input.map((page, index) => ({ ...page, outcome: "accepted" as const,
        result: index === 1 ? { regions: [], lines: [] } as never : { regions: [{}], lines: [] } as never })),
    });
    expect(result.recognized.map((page) => page.pageNumber)).toEqual([1]);
    expect(result.failure).toEqual({ pageNumber: 2, imageSha256: hash("2"),
      reasonCode: "paddle_runner_diagnostic_required" });
  });
});
