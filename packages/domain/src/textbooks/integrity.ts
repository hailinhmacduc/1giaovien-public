import { createHash } from "node:crypto";

export interface CanonicalTextbookUnit {
  unitType: string;
  code: string | null;
  title: string;
  pageStart: number;
  pageEnd: number;
  path: string;
  parentPath: string | null;
  depth: number;
  sortOrder: number;
  provenance: unknown;
  confidence: string;
  ambiguity: boolean;
}

export interface CanonicalTextbookSource {
  file: {
    id: string;
    editionId: string;
    storagePath: string;
    originalFilename: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    extractionVersion: string;
    pageCount: number;
  };
  ingestionRunId: string;
  pages: Array<{
    id: string;
    pdfPageNumber: number;
    rawText: string;
    normalizedText: string;
    layout: unknown;
    ocrUsed: boolean;
    ocrConfidence: number | null;
    renderedImagePath: string | null;
    contentHash: string;
  }>;
}

export function hashTextbookStructure(units: CanonicalTextbookUnit[]): string {
  return sha256(stableStringify({
    version: "textbook-structure-v1",
    units: [...units].sort(compareCanonicalUnits),
  }));
}

export function hashTextbookSource(source: CanonicalTextbookSource): string {
  return sha256(stableStringify({
    version: "textbook-source-v1",
    ...source,
    pages: [...source.pages].sort((left, right) => left.pdfPageNumber - right.pdfPageNumber || left.id.localeCompare(right.id)),
  }));
}

export function deterministicTextbookChunkId(identity: unknown): string {
  const bytes = createHash("sha256")
    .update("textbook-chunk-id-v1\n", "utf8")
    .update(stableStringify(identity), "utf8")
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function stableStringify(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("non_finite_canonical_number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter((entry) => entry[1] !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, nested]) => `${JSON.stringify(key)}:${stableStringify(nested)}`).join(",")}}`;
  }
  throw new Error("unsupported_canonical_value");
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function compareCanonicalUnits(left: CanonicalTextbookUnit, right: CanonicalTextbookUnit): number {
  return left.depth - right.depth || left.sortOrder - right.sortOrder || left.path.localeCompare(right.path);
}
