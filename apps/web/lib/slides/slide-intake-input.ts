import { createHash } from "node:crypto";

import JSZip from "jszip";

export const MAX_SLIDE_INTAKE_BYTES = 20 * 1024 * 1024;
export const SLIDE_INTAKE_BUCKET = "slide-intakes";

export type SlideIntakeMime =
  | "application/pdf"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  | "text/plain";

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export type ParsedSlideIntakeFile =
  | {
    ok: true;
    filename: string;
    mimeType: SlideIntakeMime;
    sizeBytes: number;
    contentSha256: string;
    bytes: Uint8Array;
  }
  | { ok: false; error: "invalid_filename" | "invalid_file_size" | "invalid_file_type" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9_:-]{7,127}$/u;

const FILE_TYPES: Record<SlideIntakeMime, { mime: SlideIntakeMime; extension: "pdf" | "docx" | "txt" }> = {
  "application/pdf": { mime: "application/pdf", extension: "pdf" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: "docx",
  },
  "text/plain": { mime: "text/plain", extension: "txt" },
};

function safeFilename(filename: string): boolean {
  return filename.length >= 1
    && filename.length <= 255
    && filename === filename.trim()
    && !filename.includes("/")
    && !filename.includes("\\")
    && !/[\u0000-\u001f\u007f]/u.test(filename);
}

function hasPrefix(bytes: Uint8Array, prefix: string): boolean {
  if (bytes.byteLength < prefix.length) return false;
  return prefix.split("").every((character, index) => bytes[index] === character.charCodeAt(0));
}

async function bytesMatchMime(bytes: Uint8Array, mime: SlideIntakeMime): Promise<boolean> {
  if (mime === "application/pdf") return hasPrefix(bytes, "%PDF-");
  if (mime === "text/plain") {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return !text.includes("\u0000");
    } catch {
      return false;
    }
  }

  if (!hasPrefix(bytes, "PK\u0003\u0004")) return false;
  try {
    const archive = await JSZip.loadAsync(bytes, { checkCRC32: false });
    return Boolean(
      archive.file("[Content_Types].xml")
      && archive.file("word/document.xml"),
    );
  } catch {
    return false;
  }
}

export async function parseSlideIntakeFile(file: File): Promise<ParsedSlideIntakeFile> {
  if (!safeFilename(file.name)) return { ok: false, error: "invalid_filename" };
  if (file.size < 1 || file.size > MAX_SLIDE_INTAKE_BYTES) {
    return { ok: false, error: "invalid_file_size" };
  }

  const declared = FILE_TYPES[file.type as SlideIntakeMime];
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (!declared || extension !== declared.extension) {
    return { ok: false, error: "invalid_file_type" };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!(await bytesMatchMime(bytes, declared.mime))) {
    return { ok: false, error: "invalid_file_type" };
  }

  return {
    ok: true,
    filename: file.name,
    mimeType: declared.mime,
    sizeBytes: bytes.byteLength,
    contentSha256: createHash("sha256").update(bytes).digest("hex"),
    bytes,
  };
}

export function parseSlideIntakeIdempotencyKey(value: string | null): Parsed<string> {
  if (!value || !IDEMPOTENCY_KEY.test(value)) {
    return { ok: false, error: "invalid_idempotency_key" };
  }
  return { ok: true, value };
}

export function slideIntakeStoragePath(
  organizationId: string,
  userId: string,
  intakeId: string,
  mime: SlideIntakeMime,
): string {
  if (![organizationId, userId, intakeId].every((value) => UUID.test(value))) {
    throw new Error("invalid_slide_intake_identity");
  }
  const extension = FILE_TYPES[mime].extension;
  return `${organizationId.toLowerCase()}/${userId.toLowerCase()}/${intakeId.toLowerCase()}.${extension}`;
}
