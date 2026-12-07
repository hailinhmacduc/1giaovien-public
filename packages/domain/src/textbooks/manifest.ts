import { parse as parseCsv } from "csv-parse/sync";
import { z } from "zod";
import { educationLevelForGrade } from "../lesson-plan/create-input.js";
import type {
  ReserveTextbookImportInput,
  TextbookImportBatchRowV1,
  TextbookImportManifestV1,
} from "./contracts.js";
import { TEXTBOOK_RESOURCE_LIMITS, TextbookResourceLimitError } from "./resource-limits.js";

type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const sha256Pattern = /^[a-f0-9]{64}$/i;

const manifestFields = [
  "schemaVersion",
  "seriesSlug",
  "seriesNameVi",
  "publisherName",
  "gradeId",
  "subjectSlug",
  "title",
  "volume",
  "editionLabel",
  "publicationYear",
  "rightsStatus",
] as const;

const batchFields = [...manifestFields, "originalFilename", "sizeBytes", "sha256"] as const;

const csvBatchFields = [
  "schema_version",
  "series_slug",
  "series_name_vi",
  "publisher_name",
  "grade_id",
  "subject_slug",
  "title",
  "volume",
  "edition_label",
  "publication_year",
  "rights_status",
  "original_filename",
  "size_bytes",
  "sha256",
] as const;

const normalizedString = z.string().transform((value) => value.trim().normalize("NFC"));
const requiredString = normalizedString.pipe(z.string().min(1));
const slug = requiredString.refine((value) => slugPattern.test(value), "Must be a lowercase URL slug");

const manifestSchema = z
  .object({
    schemaVersion: z.literal("textbook-import-v1"),
    seriesSlug: slug,
    seriesNameVi: requiredString,
    publisherName: requiredString,
    gradeId: z.number().int(),
    subjectSlug: slug,
    title: requiredString,
    volume: normalizedString.nullable().transform((value) => value || null),
    editionLabel: requiredString,
    publicationYear: z.number().int().min(2000).max(2100).nullable(),
    rightsStatus: z.enum(["licensed", "restricted", "unverified", "expired"]),
  })
  .strict()
  .superRefine(({ gradeId }, context) => {
    try {
      educationLevelForGrade(gradeId);
    } catch {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["gradeId"],
        message: "Must be an integer in 1..12",
      });
    }
  });

/** Normalizes the manifest strings without adding any authorization fields. */
export function normalizeTextbookManifest(manifest: TextbookImportManifestV1): TextbookImportManifestV1 {
  return {
    ...manifest,
    seriesSlug: manifest.seriesSlug.trim().normalize("NFC"),
    seriesNameVi: manifest.seriesNameVi.trim().normalize("NFC"),
    publisherName: manifest.publisherName.trim().normalize("NFC"),
    subjectSlug: manifest.subjectSlug.trim().normalize("NFC"),
    title: manifest.title.trim().normalize("NFC"),
    volume: manifest.volume?.trim().normalize("NFC") || null,
    editionLabel: manifest.editionLabel.trim().normalize("NFC"),
  };
}

export function parseTextbookManifest(input: unknown): ParseResult<TextbookImportManifestV1> {
  const parsed = manifestSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: normalizeTextbookManifest(parsed.data) };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
}

/**
 * Parses a JSON batch (camelCase fields) or a BOM-safe CSV batch (snake_case
 * headers) before an import service reserves any database rows.
 */
export function parseTextbookImportBatch(input: unknown): TextbookImportBatchRowV1[] {
  const rows = typeof input === "string" ? parseCsvRows(input) : parseJsonRows(input);
  const parsedRows = rows.map((row, index) => parseBatchRow(row, index + 1));
  assertUnique(parsedRows, (row) => row.originalFilename, "filename");
  assertUnique(parsedRows, (row) => row.sha256, "SHA-256");
  return parsedRows;
}

function parseCsvRows(csv: string): unknown[] {
  let headersValidated = false;
  const records = parseCsv(csv, {
    columns: (headers: string[]) => {
      validateCsvHeaders(headers);
      headersValidated = true;
      return headers;
    },
    skip_empty_lines: true,
    bom: true,
  }) as Record<string, string>[];
  if (!headersValidated) throw new Error("Textbook import CSV requires the exact header set");

  return records.map((record) => ({
    schemaVersion: record.schema_version,
    seriesSlug: record.series_slug,
    seriesNameVi: record.series_name_vi,
    publisherName: record.publisher_name,
    gradeId: parseRequiredInteger(record.grade_id, "grade_id"),
    subjectSlug: record.subject_slug,
    title: record.title,
    volume: record.volume === "" ? null : record.volume,
    editionLabel: record.edition_label,
    publicationYear: record.publication_year === "" ? null : parseRequiredInteger(record.publication_year, "publication_year"),
    rightsStatus: record.rights_status,
    originalFilename: record.original_filename,
    sizeBytes: parseRequiredInteger(record.size_bytes, "size_bytes"),
    sha256: record.sha256,
  }));
}

function validateCsvHeaders(headers: string[]): void {
  const allowed = new Set<string>(csvBatchFields);
  const seen = new Set<string>();
  for (const header of headers) {
    if (seen.has(header)) throw new Error(`Duplicate CSV header: ${header}`);
    seen.add(header);
    if (!allowed.has(header)) throw new Error(`Unknown CSV header: ${header}`);
  }

  const missing = csvBatchFields.filter((header) => !seen.has(header));
  if (missing.length > 0) throw new Error(`Missing CSV header: ${missing.join(", ")}`);
}

function parseJsonRows(input: unknown): unknown[] {
  if (!Array.isArray(input)) throw new Error("Textbook import batch must be a CSV string or JSON array");
  return input;
}

function parseBatchRow(input: unknown, rowNumber: number): TextbookImportBatchRowV1 {
  if (!isRecord(input)) throw new Error(`Invalid textbook import row ${rowNumber}`);

  const flatInput = "manifest" in input ? flattenNestedRow(input, rowNumber) : input;
  assertKnownFields(flatInput, batchFields, rowNumber);

  const parsedManifest = parseTextbookManifest(pick(flatInput, manifestFields));
  if (!parsedManifest.ok) throw new Error(`Invalid textbook import row ${rowNumber}: ${parsedManifest.errors.join("; ")}`);

  const originalFilename = requiredValue(flatInput.originalFilename, "original filename", rowNumber);
  const sizeBytes = positiveInteger(flatInput.sizeBytes, "size bytes", rowNumber);
  const sha256 = requiredValue(flatInput.sha256, "SHA-256", rowNumber).toLowerCase();
  if (!sha256Pattern.test(sha256)) throw new Error(`Invalid SHA-256 in textbook import row ${rowNumber}`);

  return {
    manifest: parsedManifest.value,
    originalFilename,
    sizeBytes,
    sha256,
  };
}

function flattenNestedRow(input: Record<string, unknown>, rowNumber: number): Record<string, unknown> {
  assertKnownFields(input, ["manifest", "originalFilename", "sizeBytes", "sha256"], rowNumber);
  if (!isRecord(input.manifest)) throw new Error(`Invalid textbook manifest in row ${rowNumber}`);
  return { ...input.manifest, originalFilename: input.originalFilename, sizeBytes: input.sizeBytes, sha256: input.sha256 };
}

function assertKnownFields(input: Record<string, unknown>, allowed: readonly string[], rowNumber: number): void {
  const unknownFields = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unknownFields.length > 0) throw new Error(`Unknown fields in textbook import row ${rowNumber}: ${unknownFields.join(", ")}`);
}

function pick(input: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, input[key]]));
}

function requiredValue(value: unknown, field: string, rowNumber: number): string {
  if (typeof value !== "string") throw new Error(`Missing ${field} in textbook import row ${rowNumber}`);
  const normalized = value.trim().normalize("NFC");
  if (!normalized) throw new Error(`Missing ${field} in textbook import row ${rowNumber}`);
  return normalized;
}

function positiveInteger(value: unknown, field: string, rowNumber: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Invalid ${field} in textbook import row ${rowNumber}`);
  }
  if (field === "size bytes" && value > TEXTBOOK_RESOURCE_LIMITS.sourceBytes) {
    throw new TextbookResourceLimitError("sourceBytes");
  }
  return value;
}

function parseRequiredInteger(value: string | undefined, field: string): number {
  if (!value || !/^\d+$/.test(value.trim())) throw new Error(`Invalid ${field} in textbook import CSV`);
  return Number(value);
}

function assertUnique<T>(rows: T[], value: (row: T) => string, label: string): void {
  const seen = new Set<string>();
  for (const row of rows) {
    const candidate = value(row);
    if (seen.has(candidate)) throw new Error(`Duplicate ${label} in textbook import batch`);
    seen.add(candidate);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
