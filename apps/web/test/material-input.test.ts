import { describe, expect, it } from "vitest";
import {
  MAX_MATERIAL_BYTES,
  parseMaterialFilters,
  parseMaterialId,
  parseMaterialIdempotencyKey,
  parseMaterialPatch,
  parseMaterialUpload,
  parseMaterialUploadScope,
} from "../lib/materials/material-input.js";

describe("parseMaterialUpload", () => {
  it("rejects a missing file shape", () => {
    expect(parseMaterialUpload({})).toEqual({ ok: false, error: "missing_file" });
  });

  it("accepts a PDF with a safe filename", () => {
    const result = parseMaterialUpload({ name: "Bài học 1.pdf", type: "application/pdf", size: 1024 });

    expect(result).toEqual({ ok: true, value: { filename: "Bài học 1.pdf", mimeType: "application/pdf", sizeBytes: 1024 } });
  });

  it("normalizes decomposed Unicode filenames before they become Storage object keys", () => {
    const result = parseMaterialUpload({ name: "Giải đề cương GT3.pdf".normalize("NFD"), type: "application/pdf", size: 1_977_464 });

    expect(result).toEqual({ ok: true, value: { filename: "Giải đề cương GT3.pdf", mimeType: "application/pdf", sizeBytes: 1_977_464 } });
  });

  it.each(["../Bài học 1.pdf", "..\\Bài học 1.pdf", "/tmp/bai.pdf", "folder/bai.pdf", "folder\\bai.pdf"])(
    "rejects traversal or path-bearing filename %s",
    (name) => {
      expect(parseMaterialUpload({ name, type: "application/pdf", size: 1024 })).toEqual({ ok: false, error: "invalid_filename" });
    },
  );

  it("accepts DOCX and rejects unsupported MIME types", () => {
    expect(parseMaterialUpload({ name: "bai.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 100 }).ok).toBe(true);
    expect(parseMaterialUpload({ name: "bai.bin", type: "application/octet-stream", size: 100 }).ok).toBe(false);
    expect(parseMaterialUpload({ name: "bai.docx", type: "application/pdf", size: 100 })).toEqual({ ok: false, error: "unsupported_type" });
  });

  it.each([
    ["bang.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["bang.xls", "application/vnd.ms-excel"],
    ["ghi-chu.txt", "text/plain"],
    ["du-lieu.csv", "text/csv"],
  ])("accepts previewable document %s", (name, type) => {
    expect(parseMaterialUpload({ name, type, size: 100 })).toMatchObject({ ok: true });
  });

  it.each([
    ["bang.xlsx", "application/vnd.ms-excel"],
    ["ghi-chu.txt", "application/pdf"],
    ["du-lieu.csv", "text/plain"],
  ])("rejects a mismatched extension for %s", (name, type) => {
    expect(parseMaterialUpload({ name, type, size: 100 })).toEqual({ ok: false, error: "unsupported_type" });
  });

  it("rejects empty files, accepts exactly 20 MiB, and rejects one byte over", () => {
    expect(parseMaterialUpload({ name: "empty.pdf", type: "application/pdf", size: 0 }).ok).toBe(false);
    expect(parseMaterialUpload({ name: "boundary.pdf", type: "application/pdf", size: MAX_MATERIAL_BYTES }).ok).toBe(true);
    expect(parseMaterialUpload({ name: "large.pdf", type: "application/pdf", size: MAX_MATERIAL_BYTES + 1 }).ok).toBe(false);
  });

  it("validates optional upload scope instead of silently dropping malformed fields", () => {
    expect(parseMaterialUploadScope({ gradeId: "3", subjectId: "11111111-1111-1111-1111-111111111111" })).toEqual({
      ok: true,
      value: { gradeId: 3, subjectId: "11111111-1111-1111-1111-111111111111" },
    });
    expect(parseMaterialUploadScope({ gradeId: "13", subjectId: "not-a-uuid" })).toEqual({
      ok: false,
      issues: ["gradeId", "subjectId"],
    });
    expect(parseMaterialUploadScope({ gradeId: "", subjectId: "" })).toEqual({ ok: true, value: { gradeId: null, subjectId: null } });
  });

  it("validates strict metadata patches and retry actions", () => {
    expect(parseMaterialPatch({ filename: "  Phiếu học tập.docx  ", gradeId: 4, subjectId: null })).toEqual({
      ok: true,
      value: { action: "metadata", filename: "Phiếu học tập.docx", gradeId: 4, subjectId: null },
    });
    expect(parseMaterialPatch({ action: "retry" })).toEqual({ ok: true, value: { action: "retry" } });
    expect(parseMaterialPatch({ filename: "../secret.pdf", gradeId: 0, subjectId: "bad", extra: true })).toEqual({
      ok: false,
      issues: ["extra", "filename", "gradeId", "subjectId"],
    });
  });

  it("rejects malformed list filters with stable field issues", () => {
    expect(parseMaterialFilters(new URLSearchParams("status=failed&grade=3&subjectId=11111111-1111-1111-1111-111111111111"))).toEqual({
      ok: true,
      value: { status: "failed", gradeId: 3, subjectId: "11111111-1111-1111-1111-111111111111" },
    });
    expect(parseMaterialFilters(new URLSearchParams("status=unknown&grade=all&subjectId=nope"))).toEqual({
      ok: false,
      issues: ["status", "grade", "subjectId"],
    });
  });

  it("validates route UUIDs and bounded idempotency keys before database access", () => {
    expect(parseMaterialId("11111111-1111-1111-1111-111111111111")).toEqual({ ok: true, value: "11111111-1111-1111-1111-111111111111" });
    expect(parseMaterialId("not-a-uuid")).toEqual({ ok: false, issues: ["id"] });
    expect(parseMaterialIdempotencyKey("material-upload:1234567890")).toEqual({ ok: true, value: "material-upload:1234567890" });
    expect(parseMaterialIdempotencyKey(null)).toEqual({ ok: false, issues: ["idempotency-key"] });
    expect(parseMaterialIdempotencyKey("short")).toEqual({ ok: false, issues: ["idempotency-key"] });
  });
});
