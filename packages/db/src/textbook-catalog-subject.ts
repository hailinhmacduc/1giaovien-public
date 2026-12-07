import type { SupabaseClient } from "@supabase/supabase-js";

export type TextbookCatalogSubjectEvidenceKind = "source_filename" | "lesson_catalog" | "source_and_catalog";

export type TextbookCatalogSubjectResolution = {
  textbookId: string;
  sourceSubjectId: string;
  canonicalSubjectId: string;
  assignment: {
    evidenceKind: TextbookCatalogSubjectEvidenceKind;
    evidenceHash: string;
  } | null;
};

type Row = Record<string, unknown>;

// PostgreSQL's uuid type also accepts the seeded legacy deterministic UUIDs,
// whose version/variant nibbles are not necessarily RFC-4122 values.
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const HASH_RE = /^[a-f0-9]{64}$/u;
const MAX_TEXTBOOKS = 999;
const FILTER_BATCH = 100;
const EVIDENCE_KINDS = new Set(["source_filename", "lesson_catalog", "source_and_catalog"]);

/** Resolve immutable canonical subjects while rechecking every frozen source identity. */
export async function resolveTextbookCatalogSubjects(
  db: SupabaseClient,
  textbookIds: readonly string[],
): Promise<Map<string, TextbookCatalogSubjectResolution>> {
  const uniqueIds = [...new Set(textbookIds)];
  if (uniqueIds.length > MAX_TEXTBOOKS || uniqueIds.some((id) => !UUID_RE.test(id))) {
    throw new Error("invalid_textbook_catalog_subject_scope");
  }
  if (uniqueIds.length === 0) return new Map();

  const textbooks = await rowsByIds(db, "textbooks", "id", uniqueIds, (query, batch) => query
    .select("id, subject_id")
    .in("id", batch));
  if (textbooks.length !== uniqueIds.length) throw new Error("textbook_catalog_subject_missing");

  const resolutions = new Map<string, TextbookCatalogSubjectResolution>();
  for (const textbook of textbooks) {
    if (!isUuid(textbook.id) || !isUuid(textbook.subject_id) || resolutions.has(textbook.id)) {
      throw new Error("textbook_catalog_subject_invalid");
    }
    resolutions.set(textbook.id, {
      textbookId: textbook.id,
      sourceSubjectId: textbook.subject_id,
      canonicalSubjectId: textbook.subject_id,
      assignment: null,
    });
  }

  const assignments = await rowsByIds(
    db,
    "textbook_catalog_subject_assignments",
    "textbook_id",
    uniqueIds,
    (query, batch) => query
      .select("textbook_id, source_subject_id, canonical_subject_id, evidence_kind, evidence_hash")
      .in("textbook_id", batch),
  );
  const assigned = new Set<string>();
  for (const assignment of assignments) {
    if (!isUuid(assignment.textbook_id) || assigned.has(assignment.textbook_id)) {
      throw new Error("textbook_catalog_subject_assignment_invalid");
    }
    const current = resolutions.get(assignment.textbook_id);
    if (!current || assignment.source_subject_id !== current.sourceSubjectId
      || !isUuid(assignment.canonical_subject_id)
      || typeof assignment.evidence_kind !== "string" || !EVIDENCE_KINDS.has(assignment.evidence_kind)
      || typeof assignment.evidence_hash !== "string" || !HASH_RE.test(assignment.evidence_hash)
      || assignment.canonical_subject_id === assignment.source_subject_id) {
      throw new Error("textbook_catalog_subject_assignment_invalid");
    }
    assigned.add(assignment.textbook_id);
    resolutions.set(assignment.textbook_id, {
      ...current,
      canonicalSubjectId: assignment.canonical_subject_id,
      assignment: {
        evidenceKind: assignment.evidence_kind as TextbookCatalogSubjectEvidenceKind,
        evidenceHash: assignment.evidence_hash,
      },
    });
  }
  return resolutions;
}

/** Lightweight subject-id view used by content-free catalog routes. */
export async function resolveTextbookCatalogSubjectIds(
  db: SupabaseClient,
  textbookIds: readonly string[],
): Promise<Map<string, string>> {
  const detailed = await resolveTextbookCatalogSubjects(db, textbookIds);
  return new Map([...detailed].map(([id, resolution]) => [id, resolution.canonicalSubjectId]));
}

async function rowsByIds(
  db: SupabaseClient,
  table: string,
  _column: string,
  ids: string[],
  build: (query: any, batch: string[]) => any,
): Promise<Row[]> {
  const result: Row[] = [];
  for (let cursor = 0; cursor < ids.length; cursor += FILTER_BATCH) {
    const batch = ids.slice(cursor, cursor + FILTER_BATCH);
    const { data, error } = await build(db.from(table), batch);
    if (error) throw error;
    if (!Array.isArray(data) || data.length > batch.length) {
      throw new Error("textbook_catalog_subject_operational_limit_exceeded");
    }
    result.push(...data as Row[]);
  }
  if (result.length > MAX_TEXTBOOKS) throw new Error("textbook_catalog_subject_operational_limit_exceeded");
  return result;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}
