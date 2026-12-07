import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";

export type TextbookCatalogSubjectManifestRow = {
  textbookId: string;
  sourceSubjectId: string;
  canonicalSubjectId: string;
  evidenceKind: "source_filename" | "lesson_catalog" | "source_and_catalog";
  evidenceHash: string;
};

export type TextbookCatalogSubjectEvidence = Omit<TextbookCatalogSubjectManifestRow, "evidenceHash"> & {
  gradeId: number;
  title: string;
  lessons: Array<{ code: string | null; title: string; sortOrder: number }>;
};

// PostgreSQL's uuid type accepts the repository's legacy deterministic UUIDs
// (for example the seeded Toán/Ngữ văn identities) even when their version or
// variant nibble is not RFC-4122. Keep the canonical textual shape strict.
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const HASH_RE = /^[a-f0-9]{64}$/u;
const EVIDENCE_KINDS = new Set(["source_filename", "lesson_catalog", "source_and_catalog"]);
const MAX_ASSIGNMENTS = 999;

export function parseTextbookCatalogSubjectManifest(value: unknown): TextbookCatalogSubjectManifestRow[] {
  const rows = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray((value as { assignments?: unknown }).assignments)
      ? (value as { assignments: unknown[] }).assignments
      : null;
  if (!rows || rows.length < 1 || rows.length > MAX_ASSIGNMENTS) {
    throw new Error("catalog_subject_manifest_invalid");
  }
  const seen = new Set<string>();
  return rows.map((value) => {
    if (!value || typeof value !== "object") throw new Error("catalog_subject_manifest_invalid");
    const row = value as Record<string, unknown>;
    if (typeof row.textbookId !== "string" || !UUID_RE.test(row.textbookId)
      || typeof row.sourceSubjectId !== "string" || !UUID_RE.test(row.sourceSubjectId)
      || typeof row.canonicalSubjectId !== "string" || !UUID_RE.test(row.canonicalSubjectId)
      || row.sourceSubjectId === row.canonicalSubjectId
      || typeof row.evidenceKind !== "string" || !EVIDENCE_KINDS.has(row.evidenceKind)
      || typeof row.evidenceHash !== "string" || !HASH_RE.test(row.evidenceHash)) {
      throw new Error("catalog_subject_manifest_invalid");
    }
    if (seen.has(row.textbookId)) throw new Error("catalog_subject_manifest_duplicate_textbook");
    seen.add(row.textbookId);
    return {
      textbookId: row.textbookId,
      sourceSubjectId: row.sourceSubjectId,
      canonicalSubjectId: row.canonicalSubjectId,
      evidenceKind: row.evidenceKind as TextbookCatalogSubjectManifestRow["evidenceKind"],
      evidenceHash: row.evidenceHash,
    };
  });
}

export function computeTextbookCatalogSubjectEvidenceHash(input: TextbookCatalogSubjectEvidence): string {
  const payload = {
    version: 1,
    textbookId: input.textbookId,
    sourceSubjectId: input.sourceSubjectId,
    canonicalSubjectId: input.canonicalSubjectId,
    evidenceKind: input.evidenceKind,
    source: input.evidenceKind === "lesson_catalog" ? null : {
      gradeId: input.gradeId,
      title: input.title.normalize("NFC"),
    },
    lessonCatalog: input.evidenceKind === "source_filename" ? null : input.lessons.map((lesson) => ({
      code: lesson.code?.normalize("NFC") ?? null,
      title: lesson.title.normalize("NFC"),
      sortOrder: lesson.sortOrder,
    })),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

async function main(): Promise<void> {
  const manifestArgument = process.argv.find((argument) => argument.startsWith("--manifest="));
  const manifestPath = manifestArgument?.slice("--manifest=".length);
  const apply = process.argv.includes("--apply");
  const dryRun = process.argv.includes("--dry-run") || !apply;
  if (!manifestPath || !isAbsolute(manifestPath) || (apply && dryRun && process.argv.includes("--dry-run"))) {
    throw new Error("catalog_subject_operator_arguments_invalid");
  }
  if (apply && (process.env.CERT_AUTHZ !== "apply"
    || !process.argv.includes("--operator-target=remote"))) {
    throw new Error("catalog_subject_apply_authorization_required");
  }
  if (!process.env.DATABASE_URL) throw new Error("database_url_required");
  const manifest = parseTextbookCatalogSubjectManifest(JSON.parse(await readFile(manifestPath, "utf8")));
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(apply ? "begin isolation level serializable" : "begin isolation level serializable read only");
    const textbookIds = manifest.map((row) => row.textbookId);
    const textbooks = await client.query<{
      id: string; grade_id: number; subject_id: string; title: string;
    }>(`select id::text, grade_id, subject_id::text, title
          from public.textbooks where id=any($1::uuid[]) order by id`, [textbookIds]);
    if (textbooks.rows.length !== manifest.length) throw new Error("catalog_subject_textbook_missing");
    const subjects = await client.query<{ id: string; name_vi: string }>(
      `select id::text,name_vi from public.subjects
        where id=any($1::uuid[]) order by id`,
      [[...new Set(manifest.flatMap((row) => [row.sourceSubjectId, row.canonicalSubjectId]))]],
    );
    const subjectById = new Map(subjects.rows.map((row) => [row.id, row]));
    const lessons = await client.query<{
      textbook_id: string; code: string | null; title: string; sort_order: number;
    }>(`select textbook.id::text textbook_id, lesson.lesson_code code,
               lesson.lesson_title title, lesson.sort_order
          from public.textbooks textbook
          join public.textbook_editions edition on edition.textbook_id=textbook.id
          join public.textbook_lessons lesson on lesson.edition_id=edition.id
         where textbook.id=any($1::uuid[])
         order by textbook.id, lesson.sort_order, lesson.id`, [textbookIds]);
    const lessonsByTextbook = new Map<string, TextbookCatalogSubjectEvidence["lessons"]>();
    for (const lesson of lessons.rows) {
      const current = lessonsByTextbook.get(lesson.textbook_id) ?? [];
      current.push({ code: lesson.code, title: lesson.title, sortOrder: lesson.sort_order });
      lessonsByTextbook.set(lesson.textbook_id, current);
    }
    const textbookById = new Map(textbooks.rows.map((row) => [row.id, row]));
    const existing = await client.query<{
      textbook_id: string; source_subject_id: string; canonical_subject_id: string;
      evidence_kind: TextbookCatalogSubjectManifestRow["evidenceKind"]; evidence_hash: string;
    }>(`select textbook_id::text,source_subject_id::text,canonical_subject_id::text,evidence_kind,evidence_hash
          from public.textbook_catalog_subject_assignments
         where textbook_id=any($1::uuid[]) order by textbook_id`, [textbookIds]);
    const existingByTextbook = new Map(existing.rows.map((row) => [row.textbook_id, row]));
    let alreadyApplied = 0;
    for (const row of manifest) {
      const textbook = textbookById.get(row.textbookId);
      const canonical = subjectById.get(row.canonicalSubjectId);
      if (!textbook || textbook.subject_id !== row.sourceSubjectId
        || !subjectById.has(row.sourceSubjectId) || !canonical
        || canonical.name_vi === "Môn học khác") {
        throw new Error("catalog_subject_source_identity_drift");
      }
      const evidenceHash = computeTextbookCatalogSubjectEvidenceHash({
        ...row,
        gradeId: textbook.grade_id,
        title: textbook.title,
        lessons: lessonsByTextbook.get(row.textbookId) ?? [],
      });
      if (evidenceHash !== row.evidenceHash) throw new Error("catalog_subject_evidence_hash_mismatch");
      const current = existingByTextbook.get(row.textbookId);
      if (current) {
        if (current.source_subject_id !== row.sourceSubjectId
          || current.canonical_subject_id !== row.canonicalSubjectId
          || current.evidence_kind !== row.evidenceKind
          || current.evidence_hash !== row.evidenceHash) {
          throw new Error("catalog_subject_existing_assignment_conflict");
        }
        alreadyApplied += 1;
      }
    }

    if (apply) {
      for (const row of manifest) {
        if (existingByTextbook.has(row.textbookId)) continue;
        await client.query(
          `insert into public.textbook_catalog_subject_assignments(
             textbook_id,source_subject_id,canonical_subject_id,evidence_kind,evidence_hash
           ) values ($1,$2,$3,$4,$5)`,
          [row.textbookId, row.sourceSubjectId, row.canonicalSubjectId, row.evidenceKind, row.evidenceHash],
        );
      }
      await client.query("commit");
    } else {
      await client.query("rollback");
    }
    process.stdout.write(`${JSON.stringify({
      mode: apply ? "apply" : "dry-run",
      manifestCount: manifest.length,
      alreadyApplied,
      inserted: apply ? manifest.length - alreadyApplied : 0,
      driftCount: 0,
    })}\n`);
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    const code = error instanceof Error ? error.message : "catalog_subject_operator_failed";
    process.stderr.write(`${JSON.stringify({ error: code })}\n`);
    process.exitCode = 1;
  });
}
