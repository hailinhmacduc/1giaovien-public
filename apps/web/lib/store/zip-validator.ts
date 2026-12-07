import { createHash } from "node:crypto";
import JSZip from "jszip";
import { StoreError } from "./errors.js";
import type { StoreCompatibilityDto } from "./types.js";

export const STORE_ZIP_LIMITS = {
  compressedBytes: 50 * 1024 * 1024,
  expandedBytes: 150 * 1024 * 1024,
  entries: 500,
} as const;

export type StoreExtractedDemoFile = {
  path: string;
  bytes: Uint8Array;
  contentType: string;
  sha256: string;
};

export type StoreValidatedMiniAppZip = {
  entrypoint: "index.html";
  files: StoreExtractedDemoFile[];
  sha256: string;
  expandedBytes: number;
};

const EXECUTABLE_EXTENSIONS = new Set([
  ".app", ".bat", ".cmd", ".com", ".dll", ".dylib", ".exe", ".msi", ".ps1", ".sh", ".so",
]);

const CONTENT_TYPES = new Map<string, string>([
  [".avif", "image/avif"],
  [".css", "text/css; charset=utf-8"],
  [".gif", "image/gif"],
  [".htm", "text/html; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".ogg", "application/ogg"],
  [".png", "image/png"],
  [".txt", "text/plain; charset=utf-8"],
  [".webm", "video/webm"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
]);

type EntryWithCompressedData = JSZip.JSZipObject & {
  _data?: { uncompressedSize?: unknown };
};

export async function validateMiniAppZip(
  buffer: Uint8Array,
  compatibility: StoreCompatibilityDto,
): Promise<StoreValidatedMiniAppZip> {
  validateConnectOrigins(compatibility?.allowedConnectOrigins);
  if (!(buffer instanceof Uint8Array) || buffer.byteLength === 0 || buffer.byteLength > STORE_ZIP_LIMITS.compressedBytes) {
    throw new StoreError("STORE_UPLOAD_INVALID");
  }
  preflightCentralDirectory(buffer);

  let archive: JSZip;
  try {
    archive = await JSZip.loadAsync(buffer, { checkCRC32: true, createFolders: false });
  } catch {
    throw new StoreError("STORE_UPLOAD_INVALID");
  }

  const entries = Object.values(archive.files) as EntryWithCompressedData[];
  if (entries.length === 0 || entries.length > STORE_ZIP_LIMITS.entries) throw new StoreError("STORE_UPLOAD_INVALID");

  const normalizedNames = new Set<string>();
  const files: Array<{ entry: EntryWithCompressedData; path: string; contentType: string }> = [];
  let declaredExpandedBytes = 0;

  for (const entry of entries) {
    const originalName = entry.unsafeOriginalName ?? entry.name;
    const normalized = normalizeArchivePath(originalName, entry.dir);
    if (isSymlink(entry.unixPermissions)) throw new StoreError("STORE_ZIP_UNSAFE_PATH");
    if (normalizedNames.has(normalized)) throw new StoreError("STORE_ZIP_UNSAFE_PATH");
    normalizedNames.add(normalized);

    const declaredSize = declaredEntrySize(entry);
    if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) throw new StoreError("STORE_UPLOAD_INVALID");
    declaredExpandedBytes += declaredSize;
    if (!Number.isSafeInteger(declaredExpandedBytes) || declaredExpandedBytes > STORE_ZIP_LIMITS.expandedBytes) {
      throw new StoreError("STORE_UPLOAD_INVALID");
    }

    if (entry.dir) continue;
    const extension = extensionOf(normalized);
    if (EXECUTABLE_EXTENSIONS.has(extension)) throw new StoreError("STORE_ZIP_EXECUTABLE");
    const contentType = CONTENT_TYPES.get(extension);
    if (!contentType) throw new StoreError("STORE_UPLOAD_INVALID");
    files.push({ entry, path: normalized, contentType });
  }

  const wrapper = commonSingleWrapper(files.map((file) => file.path));
  const finalNames = new Set<string>();
  for (const file of files) {
    file.path = wrapper === null ? file.path : file.path.slice(wrapper.length + 1);
    if (!file.path || file.path.includes("/") && file.path.startsWith("/")) throw new StoreError("STORE_ZIP_UNSAFE_PATH");
    if (finalNames.has(file.path)) throw new StoreError("STORE_ZIP_UNSAFE_PATH");
    finalNames.add(file.path);
  }
  if (!finalNames.has("index.html")) throw new StoreError("STORE_ZIP_ENTRYPOINT_MISSING");

  let expandedBytes = 0;
  const extracted: StoreExtractedDemoFile[] = [];
  for (const file of files.sort((left, right) => left.path.localeCompare(right.path, "en"))) {
    let bytes: Uint8Array;
    try {
      bytes = await file.entry.async("uint8array");
    } catch {
      throw new StoreError("STORE_UPLOAD_INVALID");
    }
    expandedBytes += bytes.byteLength;
    if (!Number.isSafeInteger(expandedBytes) || expandedBytes > STORE_ZIP_LIMITS.expandedBytes) {
      throw new StoreError("STORE_UPLOAD_INVALID");
    }
    if (hasExecutableMagic(bytes)) throw new StoreError("STORE_ZIP_EXECUTABLE");
    extracted.push({
      path: file.path,
      bytes,
      contentType: file.contentType,
      sha256: sha256(bytes),
    });
  }

  return {
    entrypoint: "index.html",
    files: extracted,
    sha256: sha256(buffer),
    expandedBytes,
  };
}

export function validateConnectOrigins(origins: unknown): string[] {
  if (!Array.isArray(origins) || origins.length > 20) throw new StoreError("STORE_UPLOAD_INVALID");
  const normalized = new Set<string>();
  for (const value of origins) {
    if (typeof value !== "string" || value.length === 0 || value.length > 256) throw new StoreError("STORE_UPLOAD_INVALID");
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new StoreError("STORE_UPLOAD_INVALID");
    }
    if (url.protocol !== "https:" || url.origin !== value || url.username || url.password) {
      throw new StoreError("STORE_UPLOAD_INVALID");
    }
    normalized.add(value);
  }
  return [...normalized].sort();
}

function normalizeArchivePath(value: string, directory: boolean): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 1024 || value.includes("\0") || value.includes("\\")) {
    throw new StoreError("STORE_ZIP_UNSAFE_PATH");
  }
  if (value.startsWith("/") || /^[a-z]:\//iu.test(value)) throw new StoreError("STORE_ZIP_UNSAFE_PATH");
  const rawSegments = value.split("/");
  if (directory && rawSegments.at(-1) === "") rawSegments.pop();
  if (rawSegments.length === 0 || rawSegments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new StoreError("STORE_ZIP_UNSAFE_PATH");
  }
  const segments = rawSegments.map((segment) => segment.normalize("NFC"));
  if (segments.some((segment) => /[\u0000-\u001f\u007f]/u.test(segment))) throw new StoreError("STORE_ZIP_UNSAFE_PATH");
  return `${segments.join("/")}${directory ? "/" : ""}`;
}

function isSymlink(value: number | string | null): boolean {
  const permissions = typeof value === "string" ? Number.parseInt(value, 8) : value;
  return typeof permissions === "number" && (permissions & 0o170000) === 0o120000;
}

function declaredEntrySize(entry: EntryWithCompressedData): number {
  if (entry.dir) return 0;
  const value = entry._data?.uncompressedSize;
  return typeof value === "number" ? value : Number.NaN;
}

function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

function commonSingleWrapper(paths: string[]): string | null {
  if (paths.length === 0 || paths.some((path) => !path.includes("/"))) return null;
  const wrapper = paths[0]!.slice(0, paths[0]!.indexOf("/"));
  return paths.every((path) => path.startsWith(`${wrapper}/`)) ? wrapper : null;
}

function hasExecutableMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  if (bytes.byteLength >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return true;
  if (bytes.byteLength >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21) return true;
  if (bytes.byteLength < 4) return false;
  const magic = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false);
  return magic === 0xfeedface
    || magic === 0xfeedfacf
    || magic === 0xcefaedfe
    || magic === 0xcffaedfe
    || magic === 0xcafebabe
    || magic === 0xbebafeca
    || magic === 0xcafebabf
    || magic === 0xbfbafeca;
}

function preflightCentralDirectory(bytes: Uint8Array): void {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocdOffset = findEndOfCentralDirectory(view);
    const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
    const entryCount = view.getUint16(eocdOffset + 10, true);
    const centralSize = view.getUint32(eocdOffset + 12, true);
    const centralOffset = view.getUint32(eocdOffset + 16, true);
    if (
      view.getUint16(eocdOffset + 4, true) !== 0
      || view.getUint16(eocdOffset + 6, true) !== 0
      || entriesOnDisk !== entryCount
      || entryCount === 0
      || entryCount > STORE_ZIP_LIMITS.entries
      || entryCount === 0xffff
      || centralSize === 0xffffffff
      || centralOffset === 0xffffffff
      || centralOffset + centralSize !== eocdOffset
    ) throw new StoreError("STORE_UPLOAD_INVALID");

    const normalizedNames = new Set<string>();
    let cursor = centralOffset;
    let declaredExpandedBytes = 0;
    for (let index = 0; index < entryCount; index += 1) {
      if (cursor + 46 > eocdOffset || view.getUint32(cursor, true) !== 0x02014b50) {
        throw new StoreError("STORE_UPLOAD_INVALID");
      }
      const versionMadeBy = view.getUint16(cursor + 4, true);
      const flags = view.getUint16(cursor + 8, true);
      const uncompressedSize = view.getUint32(cursor + 24, true);
      const nameLength = view.getUint16(cursor + 28, true);
      const extraLength = view.getUint16(cursor + 30, true);
      const commentLength = view.getUint16(cursor + 32, true);
      const diskStart = view.getUint16(cursor + 34, true);
      const externalAttributes = view.getUint32(cursor + 38, true);
      const recordEnd = cursor + 46 + nameLength + extraLength + commentLength;
      if (
        recordEnd > eocdOffset
        || nameLength === 0
        || diskStart !== 0
        || uncompressedSize === 0xffffffff
        || (flags & 0x0041) !== 0
      ) throw new StoreError("STORE_UPLOAD_INVALID");

      const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
      const name = decodeCentralDirectoryName(nameBytes, (flags & 0x0800) !== 0);
      const directory = name.endsWith("/");
      const normalized = normalizeArchivePath(name, directory);
      if (normalizedNames.has(normalized)) throw new StoreError("STORE_ZIP_UNSAFE_PATH");
      normalizedNames.add(normalized);

      const platform = versionMadeBy >>> 8;
      const unixMode = (externalAttributes >>> 16) & 0xffff;
      if (platform === 3 && isSymlink(unixMode)) throw new StoreError("STORE_ZIP_UNSAFE_PATH");

      if (!directory) {
        declaredExpandedBytes += uncompressedSize;
        if (declaredExpandedBytes > STORE_ZIP_LIMITS.expandedBytes) throw new StoreError("STORE_UPLOAD_INVALID");
      }
      cursor = recordEnd;
    }
    if (cursor !== eocdOffset) throw new StoreError("STORE_UPLOAD_INVALID");
  } catch (error) {
    if (error instanceof StoreError) throw error;
    throw new StoreError("STORE_UPLOAD_INVALID");
  }
}

function findEndOfCentralDirectory(view: DataView): number {
  if (view.byteLength < 22) throw new StoreError("STORE_UPLOAD_INVALID");
  const firstCandidate = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let offset = view.byteLength - 22; offset >= firstCandidate; offset -= 1) {
    if (view.getUint32(offset, true) !== 0x06054b50) continue;
    const commentLength = view.getUint16(offset + 20, true);
    if (offset + 22 + commentLength === view.byteLength) return offset;
  }
  throw new StoreError("STORE_UPLOAD_INVALID");
}

function decodeCentralDirectoryName(bytes: Uint8Array, utf8: boolean): string {
  if (!utf8 && bytes.some((value) => value > 0x7f)) throw new StoreError("STORE_UPLOAD_INVALID");
  try {
    return new TextDecoder(utf8 ? "utf-8" : "ascii", { fatal: true }).decode(bytes);
  } catch {
    throw new StoreError("STORE_UPLOAD_INVALID");
  }
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
