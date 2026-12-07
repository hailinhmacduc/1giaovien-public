import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// @ts-ignore The executable smoke is plain ESM so Node can run it without a build step.
import { REQUIRED_PACKAGE_VERSIONS, assertNode20DependencyContract, validateNativePackagingEvidence } from "../scripts/textbook-native-packaging.mjs";

const manifests = {
  web: { dependencies: { "@supabase/supabase-js": "2.109.0" } },
  worker: { dependencies: { "@supabase/supabase-js": "2.109.0" } },
  db: { devDependencies: { "@supabase/supabase-js": "2.109.0" } },
};

describe("textbook worker native packaging", () => {
  it("requires exact Node-20-compatible dependency pins in every workspace consumer", () => {
    expect(assertNode20DependencyContract(manifests)).toEqual({ supabaseJs: "2.109.0" });
    expect(() => assertNode20DependencyContract({
      ...manifests,
      worker: { dependencies: { "@supabase/supabase-js": "^2.45.0" } },
    })).toThrow(/exact @supabase\/supabase-js pin/i);
  });

  it("keeps every actual Supabase consumer pinned to the Node-20-compatible release", () => {
    const actualManifests = {
      web: JSON.parse(readFileSync(new URL("../../web/package.json", import.meta.url), "utf8")),
      worker: JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")),
      db: JSON.parse(readFileSync(new URL("../../../packages/db/package.json", import.meta.url), "utf8")),
    };

    expect(assertNode20DependencyContract(actualManifests)).toEqual({ supabaseJs: "2.109.0" });
  });

  it("accepts only Linux Node 20 evidence from exercised native renderers and packaged OCR data", () => {
    const evidence = {
      platform: "linux",
      arch: "x64",
      node: "v20.9.0",
      packages: REQUIRED_PACKAGE_VERSIONS,
      productionPdfAdapter: true,
      productionOcrAdapter: true,
      ocrInputSource: "production_pdf_render",
      standardFontFileCount: 16,
      cMapFileCount: 100,
      pdfPageCount: 1,
      pdfExtractedText: "VIET NAM",
      pdfRenderPngBytes: 100,
      pdfNonWhitePixels: 101,
      ocrTraineddataBytes: 100,
      ocrRecognizedText: "VIET NAM",
      ocrConfidence: 0.92,
      mappedOcrBlockCount: 1,
      mappedOcrBlocksContained: true,
      ocrWorkerTerminated: true,
      ocrPostCloseRejected: true,
    };

    expect(validateNativePackagingEvidence(evidence, { requireLinuxNode20: true })).toEqual(evidence);
    expect(() => validateNativePackagingEvidence({ ...evidence, platform: "darwin" }, { requireLinuxNode20: true })).toThrow(/Linux/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, node: "v25.5.0" }, { requireLinuxNode20: true })).toThrow(/Node 20/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, productionPdfAdapter: false }, { requireLinuxNode20: true })).toThrow(/PDF adapter/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, productionOcrAdapter: false }, { requireLinuxNode20: true })).toThrow(/OCR adapter/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, ocrInputSource: "synthetic_canvas" }, { requireLinuxNode20: true })).toThrow(/rendered PDF/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, standardFontFileCount: 0 }, { requireLinuxNode20: true })).toThrow(/standard fonts/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, cMapFileCount: 0 }, { requireLinuxNode20: true })).toThrow(/CMaps/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, pdfRenderPngBytes: 0 }, { requireLinuxNode20: true })).toThrow(/PDF.js render/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, pdfNonWhitePixels: 0 }, { requireLinuxNode20: true })).toThrow(/blank/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, ocrRecognizedText: "" }, { requireLinuxNode20: true })).toThrow(/OCR recognition/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, mappedOcrBlockCount: 0 }, { requireLinuxNode20: true })).toThrow(/bbox/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, ocrWorkerTerminated: false }, { requireLinuxNode20: true })).toThrow(/terminate/i);
    expect(() => validateNativePackagingEvidence({ ...evidence, ocrPostCloseRejected: false }, { requireLinuxNode20: true })).toThrow(/close/i);
  });
});
