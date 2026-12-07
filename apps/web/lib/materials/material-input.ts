export const MAX_MATERIAL_BYTES = 20 * 1024 * 1024;

export const MATERIAL_MIME_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  txt: "text/plain",
  csv: "text/csv",
} as const;

export interface MaterialUploadMeta {
  filename: string;
  mimeType: (typeof MATERIAL_MIME_TYPES)[keyof typeof MATERIAL_MIME_TYPES];
  sizeBytes: number;
}

export type ParseMaterialUploadResult =
  | { ok: true; value: MaterialUploadMeta }
  | { ok: false; error: "missing_file" | "unsupported_type" | "empty_file" | "file_too_large" | "invalid_filename" };

export interface MaterialScope {
  gradeId: number | null;
  subjectId: string | null;
}

export type MaterialPatch =
  | ({ action: "metadata"; filename: string } & MaterialScope)
  | { action: "retry" };

export interface MaterialFilters {
  status: "pending" | "processing" | "ready" | "failed" | null;
  gradeId: number | null;
  subjectId: string | null;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; issues: string[] };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{16,128}$/;
const MATERIAL_STATUSES = ["pending", "processing", "ready", "failed"] as const;

export function parseMaterialUpload(input: { name?: unknown; type?: unknown; size?: unknown }): ParseMaterialUploadResult {
  if (typeof input.name !== "string" || typeof input.type !== "string" || typeof input.size !== "number") {
    return { ok: false, error: "missing_file" };
  }
  const filename = input.name.trim().normalize("NFC");
  if (!isSafeMaterialFilename(filename)) {
    return { ok: false, error: "invalid_filename" };
  }
  if (!Object.values(MATERIAL_MIME_TYPES).includes(input.type as MaterialUploadMeta["mimeType"])) {
    return { ok: false, error: "unsupported_type" };
  }
  if (!filenameMatchesMaterialMime(filename, input.type)) return { ok: false, error: "unsupported_type" };
  if (!Number.isInteger(input.size) || input.size <= 0) return { ok: false, error: "empty_file" };
  if (input.size > MAX_MATERIAL_BYTES) return { ok: false, error: "file_too_large" };

  return {
    ok: true,
    value: {
      filename,
      mimeType: input.type as MaterialUploadMeta["mimeType"],
      sizeBytes: input.size,
    },
  };
}

export function parseMaterialUploadScope(input: { gradeId?: unknown; subjectId?: unknown }): Parsed<MaterialScope> {
  const issues: string[] = [];
  const gradeId = parseNullableGrade(input.gradeId);
  const subjectId = parseNullableSubject(input.subjectId);
  if (gradeId === undefined) issues.push("gradeId");
  if (subjectId === undefined) issues.push("subjectId");
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: { gradeId: gradeId ?? null, subjectId: subjectId ?? null } };
}

export function parseMaterialPatch(input: unknown): Parsed<MaterialPatch> {
  if (!isRecord(input)) return { ok: false, issues: ["body"] };
  const allowed = input.action === "retry" ? new Set(["action"]) : new Set(["filename", "gradeId", "subjectId"]);
  const issues = Object.keys(input).filter((key) => !allowed.has(key)).sort();
  if (input.action === "retry") {
    return issues.length > 0 ? { ok: false, issues } : { ok: true, value: { action: "retry" } };
  }

  const filename = typeof input.filename === "string" ? input.filename.trim() : "";
  const gradeId = parseNullableGrade(input.gradeId);
  const subjectId = parseNullableSubject(input.subjectId);
  if (!isSafeMaterialFilename(filename)) issues.push("filename");
  if (gradeId === undefined) issues.push("gradeId");
  if (subjectId === undefined) issues.push("subjectId");
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: { action: "metadata", filename, gradeId: gradeId ?? null, subjectId: subjectId ?? null } };
}

export function parseMaterialFilters(searchParams: URLSearchParams): Parsed<MaterialFilters> {
  const issues: string[] = [];
  const rawStatus = searchParams.get("status");
  const rawGrade = searchParams.get("grade");
  const rawSubject = searchParams.get("subjectId");
  const status = rawStatus === null || rawStatus === "" ? null : MATERIAL_STATUSES.find((candidate) => candidate === rawStatus);
  const gradeId = parseNullableGrade(rawGrade);
  const subjectId = parseNullableSubject(rawSubject);
  if (status === undefined) issues.push("status");
  if (gradeId === undefined) issues.push("grade");
  if (subjectId === undefined) issues.push("subjectId");
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: { status: status ?? null, gradeId: gradeId ?? null, subjectId: subjectId ?? null } };
}

export function parseMaterialId(value: string): Parsed<string> {
  return UUID_PATTERN.test(value)
    ? { ok: true, value: value.toLocaleLowerCase("en-US") }
    : { ok: false, issues: ["id"] };
}

export function parseMaterialIdempotencyKey(value: string | null): Parsed<string> {
  return value && IDEMPOTENCY_KEY_PATTERN.test(value)
    ? { ok: true, value }
    : { ok: false, issues: ["idempotency-key"] };
}

export function isSafeMaterialFilename(filename: string): boolean {
  return filename.length > 0
    && filename.length <= 255
    && filename !== "."
    && filename !== ".."
    && !/[\\/\u0000-\u001f\u007f]/.test(filename);
}

export function filenameMatchesMaterialMime(filename: string, mimeType: string): boolean {
  const normalized = filename.toLocaleLowerCase("en-US");
  const extensionByMime: Record<string, string> = {
    [MATERIAL_MIME_TYPES.pdf]: ".pdf",
    [MATERIAL_MIME_TYPES.docx]: ".docx",
    [MATERIAL_MIME_TYPES.xlsx]: ".xlsx",
    [MATERIAL_MIME_TYPES.xls]: ".xls",
    [MATERIAL_MIME_TYPES.txt]: ".txt",
    [MATERIAL_MIME_TYPES.csv]: ".csv",
  };
  const extension = extensionByMime[mimeType];
  return Boolean(extension && normalized.endsWith(extension));
}

function parseNullableGrade(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  const parsed = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Number.NaN;
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 12 ? parsed : undefined;
}

function parseNullableSubject(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  return typeof value === "string" && UUID_PATTERN.test(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
