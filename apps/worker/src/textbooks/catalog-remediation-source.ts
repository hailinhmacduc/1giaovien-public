import { createHash } from "node:crypto";
import { execFile as nodeExecFile } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

type ExecFileResult = { stdout: string; stderr: string };
type ExecFile = (command: string, args: string[]) => Promise<ExecFileResult>;
type ResolveBinaryPath = (path: string) => Promise<string>;
type ReadBinary = (path: string) => Promise<Buffer>;

export type PdfLayoutExtractionOptions = {
  expectedBytes: number;
  expectedSha256: string;
  pageCount: number;
  privateRoot: string;
  execFile?: ExecFile;
};

export type PdfLayoutExtraction = {
  extractor: "pdftotext-layout";
  pageLines: string[][];
};

export type VerifiedLocalRender = {
  pageNumber: number;
  png: Buffer;
  imageSha256: string;
};

export type PdfPageRenderOptions = PdfLayoutExtractionOptions & {
  pageNumbers: number[];
  expectedRendererVersionHash: string;
  resolveBinaryPath?: ResolveBinaryPath;
  readBinary?: ReadBinary;
};

export type PdfPageRenderResult = {
  rendererVersionHash: string;
  pages: VerifiedLocalRender[];
};

export type PrintedPageBandCrop = {
  band: "header" | "header_left" | "header_right" | "footer_left" | "footer_right";
  variant: "raw" | "gray_contrast_2x";
  png: Buffer;
  cropSha256: string;
};

export type PrintedPageBandCropOptions = {
  privateRoot: string;
  expectedImageSha256: string;
  expectedCropperVersionHash: string;
  execFile?: ExecFile;
  resolveBinaryPath?: ResolveBinaryPath;
  readBinary?: ReadBinary;
  readiness?: {
    cropperVersion: string;
    cropperBinarySha256: string;
    cropperVersionHash: string;
    cropperCommand: string;
  };
};

export type OcrPreparationRenderVariant = VerifiedLocalRender & {
  variant: "gray_contrast_2x";
  profileHash: string;
};

export type OcrPreparationRenderOptions = {
  privateRoot: string;
  expectedImageSha256: string;
  expectedCropperVersionHash: string;
  execFile?: ExecFile;
  readiness?: Awaited<ReturnType<typeof probePrintedPageCropperReadiness>>;
};

const defaultExecFile: ExecFile = (command, args) => new Promise((resolveRun, rejectRun) => {
  nodeExecFile(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000 }, (error, stdout, stderr) => {
    if (error) rejectRun(error);
    else resolveRun({ stdout, stderr });
  });
});
const HASH_PATTERN = /^[a-f0-9]{64}$/u;
const MAX_RENDER_PAGES = 25;
const RENDER_DPI = 300;
const PRINTED_PAGE_BANDS = [
  { band: "header" as const, x: 0.10, y: 0, width: 0.80, height: 0.12 },
  { band: "header_left" as const, x: 0, y: 0, width: 0.45, height: 0.12 },
  { band: "header_right" as const, x: 0.55, y: 0, width: 0.45, height: 0.12 },
  { band: "footer_left" as const, x: 0, y: 0.88, width: 0.45, height: 0.12 },
  { band: "footer_right" as const, x: 0.55, y: 0.88, width: 0.45, height: 0.12 },
] as const;
const PRINTED_PAGE_VARIANTS = [
  { variant: "raw" as const, arguments: [] as string[] },
  { variant: "gray_contrast_2x" as const,
    arguments: ["-colorspace", "Gray", "-contrast-stretch", "2%x2%", "-resize", "200%"] },
] as const;

export async function probePdfTextLayoutReadiness(
  options: { execFile?: ExecFile } = {},
): Promise<{ engineVersion: string; extractorVersionHash: string }> {
  const run = options.execFile ?? defaultExecFile;
  let output: ExecFileResult;
  try {
    output = await run("pdftotext", ["-v"]);
  } catch (error) {
    if (isMissingBinary(error)) throw new Error("catalog_pdftotext_unavailable");
    throw new Error("catalog_pdftotext_probe_failed");
  }
  const match = /pdftotext\s+version\s+([0-9][0-9A-Za-z.+-]*)/iu.exec(`${output.stdout}\n${output.stderr}`);
  if (!match) throw new Error("catalog_pdftotext_version_invalid");
  const engineVersion = match[1]!;
  return {
    engineVersion,
    extractorVersionHash: createHash("sha256")
      .update(`pdftotext-layout|${engineVersion}|-layout|-enc|UTF-8`)
      .digest("hex"),
  };
}

export async function probePdfPageRendererReadiness(
  options: { execFile?: ExecFile; resolveBinaryPath?: ResolveBinaryPath; readBinary?: ReadBinary } = {},
): Promise<{
    pdfInfoVersion: string;
    rendererVersion: string;
    pdfInfoBinarySha256: string;
    rendererBinarySha256: string;
    rendererVersionHash: string;
    pdfInfoCommand: string;
    rendererCommand: string;
  }> {
  const run = options.execFile ?? defaultExecFile;
  const resolveBinaryPath = options.resolveBinaryPath ?? realpath;
  const readBinary = options.readBinary ?? readFile;
  const pdfInfo = await inspectPopplerBinary(run, "pdfinfo", resolveBinaryPath, readBinary);
  const renderer = await inspectPopplerBinary(run, "pdftocairo", resolveBinaryPath, readBinary);
  return {
    pdfInfoVersion: pdfInfo.version,
    rendererVersion: renderer.version,
    pdfInfoBinarySha256: pdfInfo.binarySha256,
    rendererBinarySha256: renderer.binarySha256,
    pdfInfoCommand: pdfInfo.command,
    rendererCommand: renderer.command,
    rendererVersionHash: createHash("sha256")
      .update(`pdf-page-render|pdfinfo:${pdfInfo.version}:${pdfInfo.binarySha256}|pdftocairo:${renderer.version}:${renderer.binarySha256}|-png|-singlefile|-r:${RENDER_DPI}`)
      .digest("hex"),
  };
}

export async function probePrintedPageCropperReadiness(
  options: { execFile?: ExecFile; resolveBinaryPath?: ResolveBinaryPath; readBinary?: ReadBinary } = {},
): Promise<{ cropperVersion: string; cropperBinarySha256: string; cropperVersionHash: string; cropperCommand: string }> {
  const run = options.execFile ?? defaultExecFile;
  const resolveBinaryPath = options.resolveBinaryPath ?? realpath;
  const readBinary = options.readBinary ?? readFile;
  let located: ExecFileResult;
  try {
    located = await run("which", ["magick"]);
  } catch (error) {
    if (isMissingBinary(error)) throw new Error("catalog_magick_unavailable");
    throw new Error("catalog_magick_path_probe_failed");
  }
  const locatedPath = located.stdout.trim();
  if (!locatedPath.startsWith(sep) || locatedPath.includes("\n")) throw new Error("catalog_magick_path_invalid");
  let cropperCommand: string;
  let binary: Buffer;
  try {
    cropperCommand = await resolveBinaryPath(locatedPath);
    binary = await readBinary(cropperCommand);
  } catch {
    throw new Error("catalog_magick_binary_unreadable");
  }
  if (!cropperCommand.startsWith(sep) || binary.byteLength < 1) throw new Error("catalog_magick_binary_invalid");
  let output: ExecFileResult;
  try {
    output = await run(cropperCommand, ["-version"]);
  } catch (error) {
    if (isMissingBinary(error)) throw new Error("catalog_magick_unavailable");
    throw new Error("catalog_magick_probe_failed");
  }
  const match = /ImageMagick\s+([0-9][0-9A-Za-z.+-]*)/iu.exec(`${output.stdout}\n${output.stderr}`);
  if (!match) throw new Error("catalog_magick_version_invalid");
  const cropperVersion = match[1]!;
  const cropperBinarySha256 = createHash("sha256").update(binary).digest("hex");
  return {
    cropperVersion,
    cropperBinarySha256,
    cropperCommand,
    cropperVersionHash: createHash("sha256")
      .update(`catalog-printed-page-crops-v2|magick:${cropperVersion}:${cropperBinarySha256}|header:10,0,80,12|header-left:0,0,45,12|header-right:55,0,45,12|footer-left:0,88,45,12|footer-right:55,88,45,12|raw|gray,contrast-stretch:2%x2%,resize:200%`)
      .digest("hex"),
  };
}

export async function cropPrintedPageBands(
  render: VerifiedLocalRender,
  options: PrintedPageBandCropOptions,
): Promise<PrintedPageBandCrop[]> {
  assertVerifiedLocalRender(render);
  if (!HASH_PATTERN.test(options.expectedImageSha256)
    || options.expectedImageSha256 !== render.imageSha256
    || !HASH_PATTERN.test(options.expectedCropperVersionHash)) {
    throw new Error("catalog_printed_page_crop_identity_invalid");
  }
  const { pixelWidth, pixelHeight } = pngDimensions(render.png);
  const privateRoot = await assertPrivateRoot(options.privateRoot);
  const workDirectory = await mkdtemp(join(privateRoot, ".catalog-anchor-crop-"));
  await chmod(workDirectory, 0o700);
  const inputPath = join(workDirectory, "page.png");
  const run = options.execFile ?? defaultExecFile;
  try {
    await writeFile(inputPath, render.png, { mode: 0o600, flag: "wx" });
    const readiness = options.readiness ?? await probePrintedPageCropperReadiness({ execFile: run,
      ...(options.resolveBinaryPath ? { resolveBinaryPath: options.resolveBinaryPath } : {}),
      ...(options.readBinary ? { readBinary: options.readBinary } : {}) });
    if (readiness.cropperVersionHash !== options.expectedCropperVersionHash) {
      throw new Error("catalog_printed_page_cropper_changed");
    }
    const crops: PrintedPageBandCrop[] = [];
    for (const band of PRINTED_PAGE_BANDS) {
      const x = Math.floor(pixelWidth * band.x);
      const y = Math.floor(pixelHeight * band.y);
      const width = Math.max(1, Math.floor(pixelWidth * band.width));
      const height = Math.max(1, Math.floor(pixelHeight * band.height));
      for (const variant of PRINTED_PAGE_VARIANTS) {
        const outputPath = join(workDirectory, `${band.band}-${variant.variant}.png`);
        try {
          await run(readiness.cropperCommand, [inputPath, "-crop", `${width}x${height}+${x}+${y}`,
            "+repage", ...variant.arguments, outputPath]);
        } catch (error) {
          if (isMissingBinary(error)) throw new Error("catalog_magick_unavailable");
          throw new Error("catalog_printed_page_crop_failed");
        }
        try {
          await chmod(outputPath, 0o600);
          const metadata = await lstat(outputPath);
          if (!metadata.isFile() || metadata.isSymbolicLink() || (metadata.mode & 0o077) !== 0 || metadata.size < 24) {
            throw new Error("catalog_printed_page_crop_invalid");
          }
          const png = await readFile(outputPath);
          pngDimensions(png);
          crops.push({ band: band.band, variant: variant.variant, png,
            cropSha256: createHash("sha256").update(png).digest("hex") });
        } catch (error) {
          if (error instanceof Error && error.message === "catalog_printed_page_crop_invalid") throw error;
          throw new Error("catalog_printed_page_crop_invalid");
        }
      }
    }
    return crops;
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

export async function preprocessVerifiedPdfPageForOcr(
  render: VerifiedLocalRender,
  options: OcrPreparationRenderOptions,
): Promise<OcrPreparationRenderVariant> {
  assertVerifiedLocalRender(render);
  if (!HASH_PATTERN.test(options.expectedImageSha256)
    || options.expectedImageSha256 !== render.imageSha256
    || !HASH_PATTERN.test(options.expectedCropperVersionHash)) {
    throw new Error("ocr_page_preprocess_identity_invalid");
  }
  const privateRoot = await assertPrivateRoot(options.privateRoot);
  const readiness = options.readiness ?? await probePrintedPageCropperReadiness({ execFile: options.execFile });
  if (readiness.cropperVersionHash !== options.expectedCropperVersionHash) {
    throw new Error("ocr_page_preprocess_tool_changed");
  }
  const workDirectory = await mkdtemp(join(privateRoot, ".ocr-page-preprocess-"));
  await chmod(workDirectory, 0o700);
  const inputPath = join(workDirectory, "page.png");
  const outputPath = join(workDirectory, "page-gray-contrast-2x.png");
  try {
    await writeFile(inputPath, render.png, { mode: 0o600, flag: "wx" });
    try {
      await (options.execFile ?? defaultExecFile)(readiness.cropperCommand, [inputPath,
        "-colorspace", "Gray", "-contrast-stretch", "2%x2%", "-resize", "200%", outputPath]);
    } catch {
      throw new Error("ocr_page_preprocess_failed");
    }
    await chmod(outputPath, 0o600);
    const metadata = await lstat(outputPath);
    if (!metadata.isFile() || metadata.isSymbolicLink() || (metadata.mode & 0o077) !== 0 || metadata.size < 1) {
      throw new Error("ocr_page_preprocess_output_invalid");
    }
    const png = await readFile(outputPath);
    return { pageNumber: render.pageNumber, png,
      imageSha256: createHash("sha256").update(png).digest("hex"),
      variant: "gray_contrast_2x",
      profileHash: createHash("sha256").update(
        `ocr-page-preprocess-v1|${readiness.cropperVersionHash}|gray|contrast-stretch:2%x2%|resize:200%`,
      ).digest("hex") };
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

export async function extractPdfLayoutLines(
  sourcePdf: Buffer,
  options: PdfLayoutExtractionOptions,
): Promise<PdfLayoutExtraction> {
  assertSourceIdentity(sourcePdf, options);
  const privateRoot = await assertPrivateRoot(options.privateRoot);
  const workDirectory = await mkdtemp(join(privateRoot, ".catalog-source-"));
  await chmod(workDirectory, 0o700);
  const sourcePath = join(workDirectory, "source.pdf");
  try {
    await writeFile(sourcePath, sourcePdf, { mode: 0o600, flag: "wx" });
    await chmod(sourcePath, 0o600);
    const run = options.execFile ?? defaultExecFile;
    let stdout: string;
    try {
      ({ stdout } = await run("pdftotext", ["-layout", "-enc", "UTF-8", sourcePath, "-"]));
    } catch (error) {
      if (isMissingBinary(error)) throw new Error("catalog_pdftotext_unavailable");
      throw new Error("catalog_pdftotext_failed");
    }
    const pageLines = parseLayoutPages(stdout, options.pageCount);
    return { extractor: "pdftotext-layout", pageLines };
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

export async function renderVerifiedPdfPages(
  sourcePdf: Buffer,
  options: PdfPageRenderOptions,
): Promise<PdfPageRenderResult> {
  assertSourceIdentity(sourcePdf, options);
  if (!HASH_PATTERN.test(options.expectedRendererVersionHash)) {
    throw new Error("catalog_pdf_renderer_version_invalid");
  }
  const pageNumbers = [...new Set(options.pageNumbers)].sort((left, right) => left - right);
  if (pageNumbers.length === 0 || pageNumbers.length > MAX_RENDER_PAGES
    || pageNumbers.some((page) => !Number.isSafeInteger(page) || page < 1 || page > options.pageCount)) {
    throw new Error("catalog_pdf_render_pages_invalid");
  }
  const privateRoot = await assertPrivateRoot(options.privateRoot);
  const workDirectory = await mkdtemp(join(privateRoot, ".catalog-render-"));
  await chmod(workDirectory, 0o700);
  const sourcePath = join(workDirectory, "source.pdf");
  const run = options.execFile ?? defaultExecFile;
  try {
    await writeFile(sourcePath, sourcePdf, { mode: 0o600, flag: "wx" });
    await chmod(sourcePath, 0o600);
    const readiness = await probePdfPageRendererReadiness({
      execFile: run,
      ...(options.resolveBinaryPath ? { resolveBinaryPath: options.resolveBinaryPath } : {}),
      ...(options.readBinary ? { readBinary: options.readBinary } : {}),
    });
    if (readiness.rendererVersionHash !== options.expectedRendererVersionHash) {
      throw new Error("catalog_pdf_renderer_version_changed");
    }
    let metadata: ExecFileResult;
    try {
      metadata = await run(readiness.pdfInfoCommand, [sourcePath]);
    } catch (error) {
      if (isMissingBinary(error)) throw new Error("catalog_pdfinfo_unavailable");
      throw new Error("catalog_pdfinfo_failed");
    }
    if (parsePdfPageCount(metadata.stdout) !== options.pageCount) {
      throw new Error("catalog_source_page_count_mismatch");
    }
    const pages: VerifiedLocalRender[] = [];
    for (const pageNumber of pageNumbers) {
      const outputBase = join(workDirectory, `page-${pageNumber}`);
      try {
        await run(readiness.rendererCommand, [
          "-png", "-singlefile", "-r", String(RENDER_DPI),
          "-f", String(pageNumber), "-l", String(pageNumber), sourcePath, outputBase,
        ]);
      } catch (error) {
        if (isMissingBinary(error)) throw new Error("catalog_pdftocairo_unavailable");
        throw new Error("catalog_pdf_page_render_failed");
      }
      const outputPath = `${outputBase}.png`;
      let metadata;
      try {
        await chmod(outputPath, 0o600);
        metadata = await lstat(outputPath);
      } catch {
        throw new Error("catalog_pdf_page_render_missing");
      }
      if (!metadata.isFile() || metadata.isSymbolicLink() || (metadata.mode & 0o077) !== 0 || metadata.size < 1) {
        throw new Error("catalog_pdf_page_render_invalid");
      }
      const png = await readFile(outputPath);
      pages.push({ pageNumber, png, imageSha256: createHash("sha256").update(png).digest("hex") });
    }
    return { rendererVersionHash: readiness.rendererVersionHash, pages };
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

export function assertVerifiedLocalRender(render: VerifiedLocalRender): void {
  if (!Number.isSafeInteger(render.pageNumber) || render.pageNumber < 1
    || !HASH_PATTERN.test(render.imageSha256)
    || createHash("sha256").update(render.png).digest("hex") !== render.imageSha256) {
    throw new Error("catalog_local_render_identity_changed");
  }
}

function assertSourceIdentity(sourcePdf: Buffer, options: PdfLayoutExtractionOptions): void {
  if (!Number.isSafeInteger(options.expectedBytes) || options.expectedBytes < 1
    || !Number.isSafeInteger(options.pageCount) || options.pageCount < 1
    || !HASH_PATTERN.test(options.expectedSha256)
    || sourcePdf.byteLength !== options.expectedBytes
    || createHash("sha256").update(sourcePdf).digest("hex") !== options.expectedSha256) {
    throw new Error("catalog_source_pdf_identity_mismatch");
  }
}

async function assertPrivateRoot(input: string): Promise<string> {
  if (!input || !resolve(input).startsWith(sep)) throw new Error("catalog_private_root_invalid");
  await mkdir(input, { recursive: true, mode: 0o700 });
  const canonical = await realpath(input);
  if (canonical !== resolve(input)) throw new Error("catalog_private_root_invalid");
  const metadata = await lstat(canonical);
  if (!metadata.isDirectory() || metadata.isSymbolicLink() || (metadata.mode & 0o077) !== 0) {
    throw new Error("catalog_private_root_not_private");
  }
  return canonical;
}

function parseLayoutPages(output: string, expectedPageCount: number): string[][] {
  const pages = output.split("\f");
  if (pages.at(-1) === "") pages.pop();
  if (pages.length !== expectedPageCount) throw new Error("catalog_source_page_count_mismatch");
  return pages.map((page) => page
    .split(/\r?\n/u)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0));
}

function parsePdfPageCount(output: string): number {
  const match = /^Pages:\s+([0-9]+)\s*$/imu.exec(output);
  const count = match ? Number(match[1]) : Number.NaN;
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("catalog_pdfinfo_page_count_invalid");
  return count;
}

function pngDimensions(png: Buffer): { pixelWidth: number; pixelHeight: number } {
  if (png.byteLength < 24 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    || png.subarray(12, 16).toString("ascii") !== "IHDR") {
    throw new Error("catalog_printed_page_crop_invalid");
  }
  const pixelWidth = png.readUInt32BE(16);
  const pixelHeight = png.readUInt32BE(20);
  if (pixelWidth < 1 || pixelHeight < 1 || pixelWidth > 20_000 || pixelHeight > 20_000) {
    throw new Error("catalog_printed_page_crop_invalid");
  }
  return { pixelWidth, pixelHeight };
}

async function inspectPopplerBinary(
  run: ExecFile,
  binaryName: "pdfinfo" | "pdftocairo",
  resolveBinaryPath: ResolveBinaryPath,
  readBinary: ReadBinary,
): Promise<{ command: string; version: string; binarySha256: string }> {
  let located: ExecFileResult;
  try {
    located = await run("which", [binaryName]);
  } catch (error) {
    if (isMissingBinary(error)) throw new Error(`catalog_${binaryName}_unavailable`);
    throw new Error(`catalog_${binaryName}_path_probe_failed`);
  }
  const locatedPath = located.stdout.trim();
  if (!locatedPath.startsWith(sep) || locatedPath.includes("\n")) {
    throw new Error(`catalog_${binaryName}_path_invalid`);
  }
  let command: string;
  let binary: Buffer;
  try {
    command = await resolveBinaryPath(locatedPath);
    binary = await readBinary(command);
  } catch {
    throw new Error(`catalog_${binaryName}_binary_unreadable`);
  }
  if (!command.startsWith(sep) || binary.byteLength < 1) {
    throw new Error(`catalog_${binaryName}_binary_invalid`);
  }
  let output: ExecFileResult;
  try {
    output = await run(command, ["-v"]);
  } catch (error) {
    if (isMissingBinary(error)) throw new Error(`catalog_${binaryName}_unavailable`);
    throw new Error(`catalog_${binaryName}_probe_failed`);
  }
  const match = new RegExp(`${binaryName}\\s+version\\s+([0-9][0-9A-Za-z.+-]*)`, "iu")
    .exec(`${output.stdout}\n${output.stderr}`);
  if (!match) throw new Error(`catalog_${binaryName}_version_invalid`);
  return {
    command,
    version: match[1]!,
    binarySha256: createHash("sha256").update(binary).digest("hex"),
  };
}

function isMissingBinary(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
