import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import {
  MAX_SLIDE_INTAKE_BYTES,
  parseSlideIntakeFile,
  parseSlideIntakeIdempotencyKey,
  slideIntakeStoragePath,
} from "../lib/slides/slide-intake-input.js";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function file(name: string, type: string, bytes: Uint8Array | Buffer): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], name, { type });
}

async function docx(entries: Record<string, string>): Promise<Uint8Array> {
  const archive = new JSZip();
  for (const [path, content] of Object.entries(entries)) archive.file(path, content);
  return archive.generateAsync({ type: "uint8array" });
}

describe("parseSlideIntakeFile", () => {
  it("accepts PDF bytes and hashes the exact payload", async () => {
    const parsed = await parseSlideIntakeFile(
      file("lesson.pdf", "application/pdf", Buffer.from("%PDF-1.7\n")),
    );
    expect(parsed).toMatchObject({
      ok: true,
      filename: "lesson.pdf",
      mimeType: "application/pdf",
      sizeBytes: 9,
    });
    if (parsed.ok) expect(parsed.contentSha256).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("rejects forged MIME types, mismatched extensions, unsafe names, empty and oversized input", async () => {
    await expect(parseSlideIntakeFile(
      file("lesson.pdf", "application/pdf", Buffer.from("PK\x03\x04")),
    )).resolves.toEqual({ ok: false, error: "invalid_file_type" });
    await expect(parseSlideIntakeFile(
      file("lesson.txt", "application/pdf", Buffer.from("%PDF-1.7\n")),
    )).resolves.toEqual({ ok: false, error: "invalid_file_type" });
    await expect(parseSlideIntakeFile(
      file("../lesson.pdf", "application/pdf", Buffer.from("%PDF-1.7\n")),
    )).resolves.toEqual({ ok: false, error: "invalid_filename" });
    await expect(parseSlideIntakeFile(
      file("bad\u0000name.pdf", "application/pdf", Buffer.from("%PDF-1.7\n")),
    )).resolves.toEqual({ ok: false, error: "invalid_filename" });
    await expect(parseSlideIntakeFile(file("empty.txt", "text/plain", new Uint8Array()))).resolves.toEqual({
      ok: false,
      error: "invalid_file_size",
    });
    await expect(parseSlideIntakeFile(
      file("large.txt", "text/plain", new Uint8Array(MAX_SLIDE_INTAKE_BYTES + 1)),
    )).resolves.toEqual({ ok: false, error: "invalid_file_size" });
  });

  it("accepts only fatal UTF-8 text without NUL bytes", async () => {
    await expect(parseSlideIntakeFile(
      file("lesson.txt", "text/plain", Buffer.from("Giáo án phân số", "utf8")),
    )).resolves.toMatchObject({ ok: true, mimeType: "text/plain" });
    await expect(parseSlideIntakeFile(
      file("lesson.txt", "text/plain", Buffer.from([0xff, 0xfe, 0x00])),
    )).resolves.toEqual({ ok: false, error: "invalid_file_type" });
    await expect(parseSlideIntakeFile(
      file("lesson.txt", "text/plain", Buffer.from([0x61, 0x00, 0x62])),
    )).resolves.toEqual({ ok: false, error: "invalid_file_type" });
  });

  it("requires a real DOCX package with its content types and Word document", async () => {
    const missingDocument = await docx({ "[Content_Types].xml": "<Types />" });
    await expect(parseSlideIntakeFile(file("lesson.docx", DOCX, missingDocument))).resolves.toEqual({
      ok: false,
      error: "invalid_file_type",
    });

    const valid = await docx({
      "[Content_Types].xml": "<Types />",
      "word/document.xml": "<w:document />",
    });
    await expect(parseSlideIntakeFile(file("lesson.docx", DOCX, valid))).resolves.toMatchObject({
      ok: true,
      filename: "lesson.docx",
      mimeType: DOCX,
    });
  });
});

describe("slide intake object identity", () => {
  it("requires a bounded idempotency key and builds a non-user-controlled path", () => {
    expect(parseSlideIntakeIdempotencyKey("upload-2026-09-21")).toEqual({
      ok: true,
      value: "upload-2026-09-21",
    });
    expect(parseSlideIntakeIdempotencyKey("../escape")).toEqual({ ok: false, error: "invalid_idempotency_key" });
    expect(parseSlideIntakeIdempotencyKey(null)).toEqual({ ok: false, error: "invalid_idempotency_key" });
    expect(slideIntakeStoragePath(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      "application/pdf",
    )).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/cccccccc-cccc-4ccc-8ccc-cccccccccccc.pdf");
  });
});
