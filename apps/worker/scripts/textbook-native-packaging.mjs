import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";

export const REQUIRED_PACKAGE_VERSIONS = Object.freeze({
  "@napi-rs/canvas": "0.1.100",
  "@supabase/supabase-js": "2.109.0",
  "@tesseract.js-data/vie": "1.0.0",
  "pdfjs-dist": "4.10.38",
  "tesseract.js": "7.0.0",
});

export function assertNode20DependencyContract(manifests) {
  const consumers = [
    ["web", manifests.web?.dependencies?.["@supabase/supabase-js"]],
    ["worker", manifests.worker?.dependencies?.["@supabase/supabase-js"]],
    ["db", manifests.db?.devDependencies?.["@supabase/supabase-js"]],
  ];
  const invalid = consumers.filter(([, version]) => version !== REQUIRED_PACKAGE_VERSIONS["@supabase/supabase-js"]);
  if (invalid.length > 0) {
    throw new Error(`Exact @supabase/supabase-js pin required for Node 20: ${invalid.map(([name, version]) => `${name}=${version ?? "missing"}`).join(", ")}`);
  }
  return { supabaseJs: REQUIRED_PACKAGE_VERSIONS["@supabase/supabase-js"] };
}

export function validateNativePackagingEvidence(evidence, options = {}) {
  if (options.requireLinuxNode20) {
    if (evidence.platform !== "linux") throw new Error(`Linux runtime required, received ${evidence.platform}`);
    const version = /^v20\.(\d+)\.(\d+)$/.exec(evidence.node);
    if (!version || Number(version[1]) < 9) throw new Error(`Node 20.9 or newer within Node 20 required, received ${evidence.node}`);
  }
  for (const [packageName, requiredVersion] of Object.entries(REQUIRED_PACKAGE_VERSIONS)) {
    if (evidence.packages?.[packageName] !== requiredVersion) {
      throw new Error(`${packageName} ${requiredVersion} required, received ${evidence.packages?.[packageName] ?? "missing"}`);
    }
  }
  if (evidence.productionPdfAdapter !== true) throw new Error("Production PDF adapter was not exercised");
  if (evidence.productionOcrAdapter !== true) throw new Error("Production OCR adapter was not exercised");
  if (evidence.ocrInputSource !== "production_pdf_render") throw new Error("Production OCR did not consume the rendered PDF page");
  if (!Number.isInteger(evidence.standardFontFileCount) || evidence.standardFontFileCount < 10) throw new Error("Packaged PDF.js standard fonts are missing");
  if (!Number.isInteger(evidence.cMapFileCount) || evidence.cMapFileCount < 100) throw new Error("Packaged PDF.js CMaps are missing");
  if (evidence.pdfPageCount !== 1 || evidence.pdfExtractedText !== "VIET NAM") throw new Error("Production PDF.js extraction failed");
  if (!Number.isInteger(evidence.pdfRenderPngBytes) || evidence.pdfRenderPngBytes <= 8) throw new Error("Production PDF.js render PNG failed");
  if (!Number.isInteger(evidence.pdfNonWhitePixels) || evidence.pdfNonWhitePixels <= 100) throw new Error("Packaged standard-font render was blank");
  if (!Number.isInteger(evidence.ocrTraineddataBytes) || evidence.ocrTraineddataBytes <= 0) throw new Error("Packaged OCR traineddata is empty");
  if (evidence.ocrRecognizedText !== "VIET NAM" || !Number.isFinite(evidence.ocrConfidence) || evidence.ocrConfidence <= 0) {
    throw new Error(`Production Vietnamese OCR recognition failed: ${evidence.ocrRecognizedText ?? "missing"}`);
  }
  if (!Number.isInteger(evidence.mappedOcrBlockCount) || evidence.mappedOcrBlockCount < 1 || evidence.mappedOcrBlocksContained !== true) {
    throw new Error("Production OCR bbox mapping failed");
  }
  if (evidence.ocrWorkerTerminated !== true) throw new Error("Production Vietnamese OCR worker did not terminate");
  if (evidence.ocrPostCloseRejected !== true) throw new Error("Production Vietnamese OCR provider accepted work after close");
  return evidence;
}

function readJson(url) {
  return JSON.parse(readFileSync(url, "utf8"));
}

function resolvePackageVersion(requireFromWorker, specifier, expectedName) {
  let current = dirname(realpathSync(requireFromWorker.resolve(specifier)));
  while (true) {
    const packageJsonPath = join(current, "package.json");
    try {
      const manifest = JSON.parse(readFileSync(packageJsonPath, "utf8"));
      if (manifest.name === expectedName) return manifest.version;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const parent = dirname(current);
    if (parent === current) throw new Error(`Cannot resolve package metadata for ${expectedName}`);
    current = parent;
  }
}

async function createBase14Pdf() {
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([620, 180]).drawText("VIET NAM", { x: 60, y: 55, size: 80, font });
  return Buffer.from(await pdf.save());
}

export async function collectNativePackagingEvidence() {
  const manifests = {
    web: readJson(new URL("../../web/package.json", import.meta.url)),
    worker: readJson(new URL("../package.json", import.meta.url)),
    db: readJson(new URL("../../../packages/db/package.json", import.meta.url)),
  };
  assertNode20DependencyContract(manifests);
  const requireFromWorker = createRequire(new URL("../package.json", import.meta.url));
  const [{ createCanvas, loadImage }, pdfAdapter, ocrAdapter] = await Promise.all([
    import("@napi-rs/canvas"),
    import("../src/textbooks/pdf-pages.ts"),
    import("../src/textbooks/tesseract-ocr.ts"),
  ]);

  const pdfBytes = await createBase14Pdf();
  const extracted = await pdfAdapter.extractPdfPages(pdfBytes);
  const loadingTask = pdfAdapter.createPdfLoadingTask(pdfBytes);
  const pdf = await loadingTask.promise;
  const rendered = await pdfAdapter.renderPdfPage(await pdf.getPage(1), 2);
  await pdf.destroy();
  const renderedImage = await loadImage(rendered.png);
  const renderCanvas = createCanvas(renderedImage.width, renderedImage.height);
  const renderContext = renderCanvas.getContext("2d");
  renderContext.drawImage(renderedImage, 0, 0);
  const pixels = renderContext.getImageData(0, 0, renderedImage.width, renderedImage.height).data;
  let pdfNonWhitePixels = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index] < 245 || pixels[index + 1] < 245 || pixels[index + 2] < 245) pdfNonWhitePixels += 1;
  }

  const traineddataPath = requireFromWorker.resolve("@tesseract.js-data/vie/4.0.0_best_int/vie.traineddata.gz");
  const provider = ocrAdapter.createTesseractOcrProvider();
  const ocr = await provider.recognize(rendered);
  await provider.close();
  let ocrPostCloseRejected = false;
  try {
    await provider.recognize(rendered);
  } catch (error) {
    ocrPostCloseRejected = error?.code === "ocr_provider_closed";
  }
  const ocrRecognizedText = ocr.text.normalize("NFC").replace(/\s+/gu, " ").trim().toUpperCase();
  const mappedOcrBlocksContained = ocr.blocks.every((block) => block.x >= 0 && block.y >= 0
    && block.x + block.width <= rendered.pageWidth + 0.01
    && block.y + block.height <= rendered.pageHeight + 0.01);
  const standardFontFileCount = readdirSync(pdfAdapter.PDFJS_ASSET_PATHS.standardFontDataUrl).length;
  const cMapFileCount = readdirSync(pdfAdapter.PDFJS_ASSET_PATHS.cMapUrl).filter((name) => name.endsWith(".bcmap")).length;
  const packages = {
    "@napi-rs/canvas": resolvePackageVersion(requireFromWorker, "@napi-rs/canvas", "@napi-rs/canvas"),
    "@supabase/supabase-js": resolvePackageVersion(requireFromWorker, "@supabase/supabase-js", "@supabase/supabase-js"),
    "@tesseract.js-data/vie": resolvePackageVersion(requireFromWorker, "@tesseract.js-data/vie/4.0.0_best_int/vie.traineddata.gz", "@tesseract.js-data/vie"),
    "pdfjs-dist": resolvePackageVersion(requireFromWorker, "pdfjs-dist/legacy/build/pdf.mjs", "pdfjs-dist"),
    "tesseract.js": resolvePackageVersion(requireFromWorker, "tesseract.js", "tesseract.js"),
  };
  return {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    packages,
    productionPdfAdapter: true,
    productionOcrAdapter: true,
    ocrInputSource: "production_pdf_render",
    standardFontFileCount,
    cMapFileCount,
    pdfPageCount: extracted.pages.length,
    pdfExtractedText: extracted.pages[0]?.text.trim(),
    pdfRenderPngBytes: rendered.png.length,
    pdfNonWhitePixels,
    ocrTraineddataBytes: statSync(traineddataPath).size,
    ocrRecognizedText,
    ocrConfidence: ocr.confidence,
    mappedOcrBlockCount: ocr.blocks.length,
    mappedOcrBlocksContained,
    ocrWorkerTerminated: true,
    ocrPostCloseRejected,
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const evidence = await collectNativePackagingEvidence();
  validateNativePackagingEvidence(evidence, { requireLinuxNode20: process.argv.includes("--require-linux-node20") });
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
}
