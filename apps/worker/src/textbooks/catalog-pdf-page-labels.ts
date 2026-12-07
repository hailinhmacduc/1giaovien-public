import { execFile as nodeExecFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

type ExecFileResult = { stdout: string; stderr: string };
type ExecFile = (command: string, args: string[]) => Promise<ExecFileResult>;
type ResolveBinaryPath = (path: string) => Promise<string>;
type ReadBinary = (path: string) => Promise<Buffer>;

export type PdfPageLabelDictionary = { S?: string; St?: number; P?: string };
export type PdfPageLabelNumberTree = {
  nums?: Array<{ index: number; label: PdfPageLabelDictionary }>;
  kids?: PdfPageLabelNumberTree[];
};

export type PdfPageLabelParseResult = {
  metadataHash: string;
  labelCount: number;
} & (
  | { status: "absent" | "unusable"; labels: [] }
  | { status: "invalid"; reasonCode: "malformed" | "duplicate_index" | "duplicate_label" | "out_of_range"; labels: [] }
  | { status: "usable"; coverage: "complete" | "partial";
    labels: Array<{ physicalPageNumber: number; printedPage: number }> }
);

export type QpdfPageLabelsReadiness = {
  qpdfVersion: string;
  qpdfBinarySha256: string;
  qpdfVersionHash: string;
  qpdfCommand: string;
};

export type VerifiedPdfPageLabelResult = PdfPageLabelParseResult & QpdfPageLabelsReadiness;

export type ExtractVerifiedPdfPageLabelsOptions = {
  expectedBytes: number;
  expectedSha256: string;
  pageCount: number;
  privateRoot: string;
  expectedQpdfVersionHash: string;
  readiness?: QpdfPageLabelsReadiness;
  execFile?: ExecFile;
  resolveBinaryPath?: ResolveBinaryPath;
  readBinary?: ReadBinary;
};

const SHA256 = /^[a-f0-9]{64}$/u;
const MAX_PRINTED_PAGE = 600;
const MAX_TREE_DEPTH = 32;
const MAX_ENTRIES = 10_000;

const defaultExecFile: ExecFile = (command, args) => new Promise((resolveRun, rejectRun) => {
  nodeExecFile(command, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 120_000 },
    (error, stdout, stderr) => error ? rejectRun(error) : resolveRun({ stdout, stderr }));
});

export function parsePdfPageLabelNumberTree(tree: unknown, pageCount: number): PdfPageLabelParseResult {
  const metadataHash = sha256(stableJson(tree));
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) return invalid(metadataHash, "out_of_range");
  const flattened: Array<{ index: number; label: PdfPageLabelDictionary }> = [];
  const seenNodes = new WeakSet<object>();
  const flatten = (value: unknown, depth: number): boolean => {
    if (!isRecord(value) || depth > MAX_TREE_DEPTH || seenNodes.has(value)
      || Object.keys(value).some((key) => key !== "nums" && key !== "kids")) return false;
    seenNodes.add(value);
    const hasNums = value.nums !== undefined;
    const hasKids = value.kids !== undefined;
    if (hasNums === hasKids) return false;
    if (hasNums) {
      if (!Array.isArray(value.nums) || value.nums.length < 1 || flattened.length + value.nums.length > MAX_ENTRIES) return false;
      for (const item of value.nums) {
        if (!isRecord(item) || Object.keys(item).some((key) => key !== "index" && key !== "label")
          || !Number.isSafeInteger(item.index) || !validLabelDictionary(item.label)) return false;
        flattened.push({ index: Number(item.index), label: normalizeDictionary(item.label as Record<string, unknown>) });
      }
      return true;
    }
    if (!Array.isArray(value.kids) || value.kids.length < 1) return false;
    return value.kids.every((child) => flatten(child, depth + 1));
  };
  if (!flatten(tree, 0)) return invalid(metadataHash, "malformed");
  const ordered = [...flattened].sort((left, right) => left.index - right.index);
  if (new Set(ordered.map((entry) => entry.index)).size !== ordered.length) {
    return invalid(metadataHash, "duplicate_index");
  }
  if (ordered.some((entry) => entry.index < 0 || entry.index >= pageCount)) {
    return invalid(metadataHash, "out_of_range");
  }
  const labels: Array<{ physicalPageNumber: number; printedPage: number }> = [];
  for (const [entryIndex, entry] of ordered.entries()) {
    const endIndex = ordered[entryIndex + 1]?.index ?? pageCount;
    const style = normalizeStyle(entry.label.S);
    if (style === null) return invalid(metadataHash, "malformed");
    const prefix = normalizePrefix(entry.label.P);
    if (prefix === null) return invalid(metadataHash, "malformed");
    if (entry.label.St !== undefined && style === "none") return invalid(metadataHash, "malformed");
    if (style !== "decimal" || prefix.length > 0) continue;
    const start = entry.label.St ?? 1;
    if (!Number.isSafeInteger(start) || start < 1 || start > MAX_PRINTED_PAGE) {
      return invalid(metadataHash, "out_of_range");
    }
    for (let physicalIndex = entry.index; physicalIndex < endIndex; physicalIndex += 1) {
      const printedPage = start + physicalIndex - entry.index;
      if (printedPage > MAX_PRINTED_PAGE) return invalid(metadataHash, "out_of_range");
      labels.push({ physicalPageNumber: physicalIndex + 1, printedPage });
    }
  }
  if (labels.length === 0) return { status: "unusable", labels: [], labelCount: 0, metadataHash };
  if (new Set(labels.map((label) => label.printedPage)).size !== labels.length) {
    return invalid(metadataHash, "duplicate_label");
  }
  return { status: "usable", coverage: labels.length === pageCount ? "complete" : "partial",
    labels, labelCount: labels.length, metadataHash };
}

export function parseQpdfPageLabelsJson(value: unknown, pageCount: number): PdfPageLabelParseResult {
  const absentHash = sha256("[]");
  if (!isRecord(value) || !Array.isArray(value.pagelabels)) return invalid(sha256(stableJson(value)), "malformed");
  if (value.pagelabels.length === 0) return { status: "absent", labels: [], labelCount: 0, metadataHash: absentHash };
  const nums: Array<{ index: number; label: PdfPageLabelDictionary }> = [];
  for (const item of value.pagelabels) {
    if (!isRecord(item) || Object.keys(item).some((key) => key !== "index" && key !== "label")
      || !Number.isSafeInteger(item.index) || !validQpdfDictionary(item.label)) {
      return invalid(sha256(stableJson(value.pagelabels)), "malformed");
    }
    nums.push({ index: Number(item.index), label: normalizeDictionary(item.label as Record<string, unknown>) });
  }
  return parsePdfPageLabelNumberTree({ nums }, pageCount);
}

export async function probeQpdfPageLabelsReadiness(
  options: { execFile?: ExecFile; resolveBinaryPath?: ResolveBinaryPath; readBinary?: ReadBinary } = {},
): Promise<QpdfPageLabelsReadiness> {
  const run = options.execFile ?? defaultExecFile;
  let located: ExecFileResult;
  try {
    located = await run("which", ["qpdf"]);
  } catch (error) {
    if (isMissingBinary(error)) throw new Error("catalog_qpdf_unavailable");
    throw new Error("catalog_qpdf_path_probe_failed");
  }
  const locatedPath = located.stdout.trim();
  if (!locatedPath.startsWith(sep) || locatedPath.includes("\n")) throw new Error("catalog_qpdf_path_invalid");
  let qpdfCommand: string;
  let binary: Buffer;
  try {
    qpdfCommand = await (options.resolveBinaryPath ?? realpath)(locatedPath);
    binary = await (options.readBinary ?? readFile)(qpdfCommand);
  } catch {
    throw new Error("catalog_qpdf_binary_unreadable");
  }
  if (!qpdfCommand.startsWith(sep) || binary.byteLength < 1) throw new Error("catalog_qpdf_binary_invalid");
  let versionOutput: ExecFileResult;
  try {
    versionOutput = await run(qpdfCommand, ["--version"]);
  } catch (error) {
    if (isMissingBinary(error)) throw new Error("catalog_qpdf_unavailable");
    throw new Error("catalog_qpdf_probe_failed");
  }
  const match = /^qpdf version ([0-9][0-9A-Za-z.+-]*)/imu.exec(`${versionOutput.stdout}\n${versionOutput.stderr}`);
  if (!match) throw new Error("catalog_qpdf_version_invalid");
  const qpdfVersion = match[1]!;
  const qpdfBinarySha256 = sha256(binary);
  return { qpdfVersion, qpdfBinarySha256, qpdfCommand,
    qpdfVersionHash: sha256(`catalog-qpdf-page-labels-v1|${qpdfVersion}|${qpdfBinarySha256}|--show-npages|--json-key=pagelabels|--json-stream-data=none`) };
}

export async function extractVerifiedPdfPageLabels(
  sourcePdf: Buffer,
  options: ExtractVerifiedPdfPageLabelsOptions,
): Promise<VerifiedPdfPageLabelResult> {
  assertSourceIdentity(sourcePdf, options);
  if (!SHA256.test(options.expectedQpdfVersionHash)) throw new Error("catalog_qpdf_version_invalid");
  const privateRoot = await assertPrivateRoot(options.privateRoot);
  const readiness = options.readiness ?? await probeQpdfPageLabelsReadiness({
    ...(options.execFile ? { execFile: options.execFile } : {}),
    ...(options.resolveBinaryPath ? { resolveBinaryPath: options.resolveBinaryPath } : {}),
    ...(options.readBinary ? { readBinary: options.readBinary } : {}),
  });
  if (readiness.qpdfVersionHash !== options.expectedQpdfVersionHash) throw new Error("catalog_qpdf_version_changed");
  const directory = await mkdtemp(join(privateRoot, ".catalog-page-labels-"));
  await chmod(directory, 0o700);
  const sourcePath = join(directory, "source.pdf");
  const metadataPath = join(directory, "page-labels.json");
  const run = options.execFile ?? defaultExecFile;
  try {
    await writeFile(sourcePath, sourcePdf, { mode: 0o600, flag: "wx" });
    await chmod(sourcePath, 0o600);
    let pageCountOutput: ExecFileResult;
    try {
      pageCountOutput = await run(readiness.qpdfCommand, ["--show-npages", sourcePath]);
    } catch (error) {
      if (isMissingBinary(error)) throw new Error("catalog_qpdf_unavailable");
      throw new Error("catalog_qpdf_page_count_failed");
    }
    const actualPageCount = Number(pageCountOutput.stdout.trim());
    if (!Number.isSafeInteger(actualPageCount) || actualPageCount !== options.pageCount) {
      throw new Error("catalog_source_page_count_mismatch");
    }
    let jsonOutput: ExecFileResult;
    try {
      jsonOutput = await run(readiness.qpdfCommand,
        ["--json", "--json-key=pagelabels", "--json-stream-data=none", sourcePath]);
    } catch (error) {
      if (isMissingBinary(error)) throw new Error("catalog_qpdf_unavailable");
      throw new Error("catalog_qpdf_page_labels_failed");
    }
    await writeFile(metadataPath, jsonOutput.stdout, { mode: 0o600, flag: "wx" });
    await chmod(metadataPath, 0o600);
    const metadata = await lstat(metadataPath);
    if (!metadata.isFile() || metadata.isSymbolicLink() || (metadata.mode & 0o077) !== 0 || metadata.size > 16 * 1024 * 1024) {
      throw new Error("catalog_qpdf_metadata_invalid");
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(await readFile(metadataPath, "utf8"));
    } catch {
      throw new Error("catalog_qpdf_metadata_invalid");
    }
    return { ...parseQpdfPageLabelsJson(parsedJson, options.pageCount), ...readiness };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function normalizeDictionary(value: Record<string, unknown>): PdfPageLabelDictionary {
  const style = value.S ?? value["/S"];
  const start = value.St ?? value["/St"];
  const prefix = value.P ?? value["/P"];
  return { ...(style !== undefined ? { S: String(style) } : {}),
    ...(start !== undefined ? { St: Number(start) } : {}),
    ...(prefix !== undefined ? { P: String(prefix) } : {}) };
}

function validLabelDictionary(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).every((key) => new Set(["S", "St", "P"]).has(key))
    && (value.S === undefined || typeof value.S === "string")
    && (value.St === undefined || Number.isSafeInteger(value.St))
    && (value.P === undefined || typeof value.P === "string");
}

function validQpdfDictionary(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).every((key) => new Set(["/S", "/St", "/P"]).has(key))
    && (value["/S"] === undefined || typeof value["/S"] === "string")
    && (value["/St"] === undefined || Number.isSafeInteger(value["/St"]))
    && (value["/P"] === undefined || typeof value["/P"] === "string");
}

function normalizeStyle(value: string | undefined): "decimal" | "other" | "none" | null {
  if (value === undefined) return "none";
  const normalized = value.startsWith("/") ? value.slice(1) : value;
  if (normalized === "D") return "decimal";
  if (new Set(["r", "R", "a", "A"]).has(normalized)) return "other";
  return null;
}

function normalizePrefix(value: string | undefined): string | null {
  if (value === undefined) return "";
  if (value.startsWith("u:")) return value.slice(2);
  if (value.startsWith("b:")) return null;
  return value;
}

function invalid(metadataHash: string, reasonCode: Extract<PdfPageLabelParseResult, { status: "invalid" }>["reasonCode"]): PdfPageLabelParseResult {
  return { status: "invalid", reasonCode, labels: [], labelCount: 0, metadataHash };
}

function assertSourceIdentity(
  sourcePdf: Buffer,
  options: Pick<ExtractVerifiedPdfPageLabelsOptions, "expectedBytes" | "expectedSha256" | "pageCount">,
): void {
  if (!Number.isSafeInteger(options.expectedBytes) || options.expectedBytes < 1
    || !Number.isSafeInteger(options.pageCount) || options.pageCount < 1 || !SHA256.test(options.expectedSha256)
    || sourcePdf.byteLength !== options.expectedBytes || sha256(sourcePdf) !== options.expectedSha256) {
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

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMissingBinary(error: unknown): boolean {
  return isRecord(error) && error.code === "ENOENT";
}
