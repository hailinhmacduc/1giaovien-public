import {
  resolveTextbookCatalogSubjectIds,
  resolveCurrentGroundingCatalogLessonIds,
  type GroundingCatalogEditionIdentity,
  type GroundingCatalogLessonIdentity,
} from "@soanday/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { allowSystemGroundingForWeb, resolveAuthenticatedOrganizationId } from "../../../../lib/textbooks/system-grounding-policy.js";

const MAX_CATALOG_ROWS = 999;
const POSTGREST_LOOKAHEAD_ROWS = 1_000;
const POSTGREST_FILTER_BATCH = 100;
const MAX_SOURCE_CANDIDATES = 999;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

const querySchema = z.object({
  grade: z.coerce.number().int().min(1).max(12),
  subjectId: z.string().uuid(),
  editionId: z.string().uuid().optional(),
});

type Row = Record<string, unknown>;

/**
 * Authenticated, content-free candidate catalog. It validates immutable source
 * headers only; the selected package is fully verified by the generation API
 * before quota consumption so this list stays fast as the corpus grows.
 */
export async function GET(request: Request) {
  const session = await createServerSupabase();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    grade: url.searchParams.get("grade"),
    subjectId: url.searchParams.get("subjectId"),
    editionId: url.searchParams.get("editionId") ?? undefined,
  });
  if (!parsed.success) return NextResponse.json({ error: "invalid_query" }, { status: 400 });

  try {
    const db = createServiceSupabase();
    const organizationId = await resolveAuthenticatedOrganizationId(db, user.id);
    if (!organizationId) return NextResponse.json({ error: "no_organization" }, { status: 403 });
    const nativeBooks = await rows(db, "textbooks", (query) => query
      .select("id, title")
      .eq("grade_id", parsed.data.grade)
      .eq("subject_id", parsed.data.subjectId)
      .order("id", { ascending: true })
      .limit(POSTGREST_LOOKAHEAD_ROWS));
    const assignments = await rows(db, "textbook_catalog_subject_assignments", (query) => query
      .select("textbook_id")
      .eq("canonical_subject_id", parsed.data.subjectId)
      .order("textbook_id", { ascending: true })
      .limit(POSTGREST_LOOKAHEAD_ROWS));
    const assignedBookIds = assignments.map((assignment) => assignment.textbook_id).filter(isUuid);
    const assignedBooks = await rowsByValues(db, "textbooks", "id", assignedBookIds, (query) => query
      .select("id, title")
      .eq("grade_id", parsed.data.grade));
    const bookById = new Map<string, Row>();
    for (const book of [...nativeBooks, ...assignedBooks]) {
      if (isUuid(book.id)) bookById.set(book.id, book);
    }
    if (bookById.size > MAX_CATALOG_ROWS) throw new Error("catalog_operational_limit_exceeded");
    const canonicalSubjects = await resolveTextbookCatalogSubjectIds(db, [...bookById.keys()]);
    const books = [...bookById.values()].filter((book) => isUuid(book.id)
      && canonicalSubjects.get(book.id) === parsed.data.subjectId);
    const bookIds = books.map((book) => book.id).filter(isUuid);
    if (bookIds.length === 0) return NextResponse.json({ editions: [], lessons: [] });

    const editions = await rowsByValues(db, "textbook_editions", "textbook_id", bookIds, (query) => {
      let filtered = query
        .select("id, textbook_id, edition_label, content_status, rights_status, active_ingestion_run_id, created_at")
        .eq("rights_status", "licensed");
      if (parsed.data.editionId) filtered = filtered.eq("id", parsed.data.editionId);
      return filtered.order("created_at", { ascending: false }).order("id", { ascending: true });
    });
    editions.sort(compareCreatedAtDescendingThenId);
    if (parsed.data.editionId && editions.length === 0) {
      return NextResponse.json({ error: "edition_not_found" }, { status: 409 });
    }

    const editionIds = editions.map((edition) => edition.id).filter(isUuid);
    if (editionIds.length === 0) return NextResponse.json({ editions: [], lessons: [] });
    const lessons = await rowsByValues(db, "textbook_lessons", "edition_id", editionIds, (query) => query
      .select("id, edition_id, chapter_title, lesson_code, lesson_title, page_start, page_end, sort_order")
      .order("sort_order", { ascending: true }).order("id", { ascending: true }));
    lessons.sort(compareSortOrderThenId);
    const validEditions = editions.filter(isCatalogEdition) as GroundingCatalogEditionIdentity[];
    const validLessons = lessons.filter(isCatalogLesson) as Array<GroundingCatalogLessonIdentity & { sort_order: number }>;
    const eligibleLessonIds = await resolveCurrentGroundingCatalogLessonIds(
      db,
      validEditions,
      validLessons,
      MAX_SOURCE_CANDIDATES,
      allowSystemGroundingForWeb(organizationId),
    );
    const safeLessons = validLessons.filter((lesson) => eligibleLessonIds.has(lesson.id));
    const safeEditionIds = new Set(safeLessons.map((lesson) => lesson.edition_id));
    const titleByBook = new Map(books.filter((book) => isUuid(book.id) && typeof book.title === "string")
      .map((book) => [book.id as string, book.title as string]));
    const safeEditions = editions.filter((edition) => isUuid(edition.id) && safeEditionIds.has(edition.id)).map((edition) => ({
      id: edition.id,
      textbookId: edition.textbook_id,
      textbookTitle: titleByBook.get(edition.textbook_id as string) ?? "SGK",
      editionLabel: typeof edition.edition_label === "string" ? edition.edition_label : "",
    }));
    if (parsed.data.editionId && safeEditions.length === 0) {
      return NextResponse.json({ error: "edition_not_found" }, { status: 409 });
    }
    return NextResponse.json({
      editions: safeEditions,
      lessons: safeLessons.map((lesson) => ({
        id: lesson.id,
        edition_id: lesson.edition_id,
        chapter_title: lesson.chapter_title,
        lesson_code: lesson.lesson_code,
        lesson_title: lesson.lesson_title,
        page_start: lesson.page_start,
        page_end: lesson.page_end,
        sort_order: lesson.sort_order,
      })),
    });
  } catch {
    console.error("GET /api/textbooks/grounding-options failed");
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

async function rows(db: SupabaseClient, table: string, build: (query: any) => any): Promise<Row[]> {
  const { data, error } = await build(db.from(table));
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("invalid_catalog_rows");
  if (data.length >= POSTGREST_LOOKAHEAD_ROWS) throw new Error("catalog_operational_limit_exceeded");
  return data as Row[];
}

async function rowsByValues(
  db: SupabaseClient,
  table: string,
  column: string,
  values: string[],
  build: (query: any) => any,
): Promise<Row[]> {
  const result: Row[] = [];
  for (let cursor = 0; cursor < values.length; cursor += POSTGREST_FILTER_BATCH) {
    const batch = values.slice(cursor, cursor + POSTGREST_FILTER_BATCH);
    const next = await rows(db, table, (query) => build(query).in(column, batch).limit(POSTGREST_LOOKAHEAD_ROWS));
    if (result.length + next.length > MAX_CATALOG_ROWS) throw new Error("catalog_operational_limit_exceeded");
    result.push(...next);
  }
  return result;
}

function compareCreatedAtDescendingThenId(left: Row, right: Row): number {
  return String(right.created_at ?? "").localeCompare(String(left.created_at ?? ""))
    || String(left.id ?? "").localeCompare(String(right.id ?? ""));
}

function compareSortOrderThenId(left: Row, right: Row): number {
  const leftOrder = Number.isInteger(left.sort_order) ? left.sort_order as number : Number.MAX_SAFE_INTEGER;
  const rightOrder = Number.isInteger(right.sort_order) ? right.sort_order as number : Number.MAX_SAFE_INTEGER;
  return leftOrder - rightOrder || String(left.id ?? "").localeCompare(String(right.id ?? ""));
}

function isCatalogEdition(value: Row): value is Row & GroundingCatalogEditionIdentity {
  return isUuid(value.id) && isUuid(value.active_ingestion_run_id);
}

function isCatalogLesson(value: Row): value is Row & GroundingCatalogLessonIdentity & { sort_order: number } {
  return isUuid(value.id) && isUuid(value.edition_id) && typeof value.lesson_title === "string"
    && (typeof value.chapter_title === "string" || value.chapter_title === null)
    && (typeof value.lesson_code === "string" || value.lesson_code === null)
    && Number.isInteger(value.page_start) && Number.isInteger(value.page_end)
    && (value.page_start as number) > 0 && (value.page_end as number) >= (value.page_start as number)
    && Number.isInteger(value.sort_order);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}
