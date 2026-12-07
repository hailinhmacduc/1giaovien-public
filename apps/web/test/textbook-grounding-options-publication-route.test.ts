import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
  rows: {} as Record<string, Row[]>,
  errors: {} as Record<string, { message: string }>,
  verifier: new Map<string, boolean>(),
  humanVerifier: new Map<string, boolean>(),
  serverMaxRows: 1_000,
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({
  createServerSupabase: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: mocks.user } })) },
  })),
}));

vi.mock("../lib/supabase/service.js", () => ({
  createServiceSupabase: vi.fn(() => ({ from: mocks.from, rpc: mocks.rpc })),
}));

import { GET } from "../app/api/textbooks/grounding-options/route.js";

function uuid(value: number): string {
  return `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
}

const ids = {
  organization: uuid(100),
  subject: uuid(1), otherSubject: uuid(2), book: uuid(3), otherBook: uuid(4),
  humanEdition: uuid(5), systemEdition: uuid(6), emptyEdition: uuid(7),
  humanRun: uuid(8), systemRun: uuid(9), staleRun: uuid(10),
  humanFile: uuid(11), systemFile: uuid(12), humanLesson: uuid(13),
  systemLesson: uuid(14), staleLesson: uuid(15), ambiguousLesson: uuid(16),
  malformedLesson: uuid(17), catalogOnlyLesson: uuid(18), duplicateLesson: uuid(19),
  humanPublication: uuid(20), duplicatePublication: uuid(21), validCertification: uuid(22),
  duplicateCertification: uuid(23), staleCertification: uuid(24),
  ambiguousCertificationA: uuid(25), ambiguousCertificationB: uuid(26), malformedCertification: uuid(27),
  systemPreparation: uuid(28),
};

function createQuery(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  const orders: Array<{ column: string; ascending: boolean }> = [];
  let rowLimit: number | null = null;
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn((column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return chain;
    }),
    in: vi.fn((column: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[column]));
      return chain;
    }),
    limit: vi.fn((limit: number) => {
      rowLimit = limit;
      return chain;
    }),
    order: vi.fn((column: string, options?: { ascending?: boolean }) => {
      orders.push({ column, ascending: options?.ascending !== false });
      return chain;
    }),
    then: (resolve: (value: { data: Row[] | null; error: { message: string } | null }) => unknown) => {
      const error = mocks.errors[table] ?? null;
      let data = error ? null : [...(mocks.rows[table] ?? [])].filter((row) => filters.every((filter) => filter(row)));
      if (data) {
        for (const order of orders.reverse()) {
          data.sort((left, right) => {
            const comparison = String(left[order.column] ?? "").localeCompare(String(right[order.column] ?? ""));
            return order.ascending ? comparison : -comparison;
          });
        }
        data = data.slice(0, Math.min(rowLimit ?? mocks.serverMaxRows, mocks.serverMaxRows));
      }
      return Promise.resolve({ data, error }).then(resolve);
    },
  };
  return chain;
}

function sha(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function installRows() {
  const humanFileSha = sha("human-file");
  const approvedSourceHash = sha("human-approved-source");
  const humanScopeHash = sha("human-scope");
  const duplicateScopeHash = sha("duplicate-scope");
  const humanFingerprint = sha(`${humanFileSha}|${approvedSourceHash}|${ids.humanLesson}|10|14|${humanScopeHash}`);
  const duplicateFingerprint = sha(`${humanFileSha}|${approvedSourceHash}|${ids.duplicateLesson}|20|21|${duplicateScopeHash}`);
  const systemAuthority = {
    file_id: ids.systemFile,
    ingestion_run_id: ids.systemRun,
    preparation_run_id: ids.systemPreparation,
    source_fingerprint: sha("system-source"),
  };

  mocks.rows = {
    organization_members: [{ organization_id: ids.organization, user_id: mocks.user!.id }],
    textbooks: [
      { id: ids.book, grade_id: 12, subject_id: ids.subject, title: "Toán 12" },
      { id: ids.otherBook, grade_id: 11, subject_id: ids.otherSubject, title: "Không thuộc bộ lọc" },
    ],
    textbook_editions: [
      { id: ids.humanEdition, textbook_id: ids.book, edition_label: "Kết nối tri thức", content_status: "review", rights_status: "licensed", active_ingestion_run_id: ids.humanRun, created_at: "2026-08-25T03:00:00Z" },
      { id: ids.systemEdition, textbook_id: ids.book, edition_label: "Cánh diều", content_status: "processing", rights_status: "licensed", active_ingestion_run_id: ids.systemRun, created_at: "2026-08-25T02:00:00Z" },
      { id: ids.emptyEdition, textbook_id: ids.book, edition_label: "Chân trời sáng tạo", content_status: "processing", rights_status: "licensed", active_ingestion_run_id: ids.systemRun, created_at: "2026-08-25T01:00:00Z" },
    ],
    textbook_files: [
      { id: ids.humanFile, edition_id: ids.humanEdition, current_ingestion_run_id: ids.humanRun, ai_source_revision: 1, sha256: humanFileSha },
      { id: ids.systemFile, edition_id: ids.systemEdition, current_ingestion_run_id: ids.systemRun, ai_source_revision: 2, sha256: sha("system-file") },
    ],
    textbook_ingestion_runs: [
      { id: ids.humanRun, file_id: ids.humanFile, status: "completed", approved_at: "2026-08-24T00:00:00Z", approved_source_hash: approvedSourceHash },
      { id: ids.systemRun, file_id: ids.systemFile, status: "completed", approved_at: null, approved_source_hash: null },
      { id: ids.staleRun, file_id: ids.systemFile, status: "completed", approved_at: null, approved_source_hash: null },
    ],
    textbook_lesson_publications: [
      { id: ids.humanPublication, edition_id: ids.humanEdition, lesson_id: ids.humanLesson, file_id: ids.humanFile, ingestion_run_id: ids.humanRun, lesson_title: "Nguyên hàm", page_start: 10, page_end: 14, lesson_scope_review_hash: humanScopeHash, source_fingerprint: humanFingerprint, publication_hash: sha("human-package"), status: "published", published_at: "2026-08-24T00:00:00Z" },
      { id: ids.duplicatePublication, edition_id: ids.humanEdition, lesson_id: ids.duplicateLesson, file_id: ids.humanFile, ingestion_run_id: ids.humanRun, lesson_title: "Tích phân", page_start: 20, page_end: 21, lesson_scope_review_hash: duplicateScopeHash, source_fingerprint: duplicateFingerprint, publication_hash: sha("duplicate-package"), status: "published", published_at: "2026-08-24T00:00:00Z" },
      { id: uuid(90), edition_id: ids.systemEdition, lesson_id: ids.staleLesson, file_id: ids.systemFile, ingestion_run_id: ids.staleRun, lesson_title: "Nguồn cũ", page_start: 30, page_end: 31, lesson_scope_review_hash: sha("stale-scope"), source_fingerprint: sha("stale-fingerprint"), publication_hash: sha("stale-package"), status: "published", published_at: "2026-08-23T00:00:00Z" },
      { id: uuid(91), edition_id: ids.systemEdition, lesson_id: ids.malformedLesson, file_id: ids.systemFile, ingestion_run_id: ids.systemRun, lesson_title: "Sai hash", page_start: 40, page_end: 41, lesson_scope_review_hash: sha("malformed-scope"), source_fingerprint: "not-a-hash", publication_hash: sha("malformed-package"), status: "published", published_at: "2026-08-24T00:00:00Z" },
    ],
    textbook_lessons: [
      { id: ids.humanLesson, edition_id: ids.humanEdition, chapter_title: "Chương 2", lesson_code: "3", lesson_title: "Nguyên hàm", page_start: 10, page_end: 14, sort_order: 3 },
      { id: ids.duplicateLesson, edition_id: ids.humanEdition, chapter_title: "Chương 3", lesson_code: "1", lesson_title: "Tích phân", page_start: 20, page_end: 21, sort_order: 4 },
      { id: ids.systemLesson, edition_id: ids.systemEdition, chapter_title: "Chương 4", lesson_code: "2", lesson_title: "Xác suất", page_start: 22, page_end: 25, sort_order: 1 },
      { id: ids.staleLesson, edition_id: ids.systemEdition, chapter_title: "Chương 4", lesson_code: "3", lesson_title: "Nguồn cũ", page_start: 30, page_end: 31, sort_order: 2 },
      { id: ids.ambiguousLesson, edition_id: ids.systemEdition, chapter_title: "Chương 4", lesson_code: "4", lesson_title: "Hai gói hiện hành", page_start: 32, page_end: 35, sort_order: 3 },
      { id: ids.malformedLesson, edition_id: ids.systemEdition, chapter_title: "Chương 4", lesson_code: "5", lesson_title: "Sai hash", page_start: 40, page_end: 41, sort_order: 4 },
      { id: ids.catalogOnlyLesson, edition_id: ids.emptyEdition, chapter_title: null, lesson_code: null, lesson_title: "Chỉ có danh mục", page_start: 1, page_end: 2, sort_order: 1 },
    ],
    textbook_system_lesson_certifications: [
      { ...systemAuthority, id: ids.validCertification, edition_id: ids.systemEdition, lesson_id: ids.systemLesson, lesson_title: "Xác suất", chapter_title: "Chương 4", lesson_code: "2", page_start: 22, page_end: 25, capabilities: ["text"], certification_hash: sha("valid-system"), certification_version: "sgk-system-cert-v1", status: "certified", certified_at: "2026-08-25T00:00:00Z" },
      { ...systemAuthority, id: ids.duplicateCertification, edition_id: ids.humanEdition, lesson_id: ids.duplicateLesson, lesson_title: "Tích phân", chapter_title: "Chương 3", lesson_code: "1", page_start: 20, page_end: 21, capabilities: ["text"], certification_hash: sha("duplicate-system"), certification_version: "sgk-system-cert-v1", status: "certified", certified_at: "2026-08-25T00:00:00Z" },
      { ...systemAuthority, id: ids.staleCertification, ingestion_run_id: ids.staleRun, edition_id: ids.systemEdition, lesson_id: ids.staleLesson, lesson_title: "Nguồn cũ", chapter_title: "Chương 4", lesson_code: "3", page_start: 30, page_end: 31, capabilities: ["text"], certification_hash: sha("stale-system"), certification_version: "sgk-system-cert-v1", status: "certified", certified_at: "2026-08-25T00:00:00Z" },
      { ...systemAuthority, id: ids.ambiguousCertificationA, edition_id: ids.systemEdition, lesson_id: ids.ambiguousLesson, lesson_title: "Hai gói hiện hành", chapter_title: "Chương 4", lesson_code: "4", page_start: 32, page_end: 35, capabilities: ["text"], certification_hash: sha("ambiguous-a"), certification_version: "sgk-system-cert-v1", status: "certified", certified_at: "2026-08-25T00:00:00Z" },
      { ...systemAuthority, id: ids.ambiguousCertificationB, edition_id: ids.systemEdition, lesson_id: ids.ambiguousLesson, lesson_title: "Hai gói hiện hành", chapter_title: "Chương 4", lesson_code: "4", page_start: 32, page_end: 35, capabilities: ["text"], certification_hash: sha("ambiguous-b"), certification_version: "sgk-system-cert-v1", status: "certified", certified_at: "2026-08-25T00:00:00Z" },
      { ...systemAuthority, id: ids.malformedCertification, edition_id: ids.systemEdition, lesson_id: ids.malformedLesson, lesson_title: "Sai hash", chapter_title: "Chương 4", lesson_code: "5", page_start: 40, page_end: 41, capabilities: ["formula"], certification_hash: "not-a-hash", certification_version: "sgk-system-cert-v1", status: "certified", certified_at: "2026-08-25T00:00:00Z" },
    ],
  };
  mocks.verifier = new Map([
    [ids.validCertification, true], [ids.duplicateCertification, true], [ids.staleCertification, false],
    [ids.ambiguousCertificationA, true], [ids.ambiguousCertificationB, true], [ids.malformedCertification, false],
  ]);
  mocks.humanVerifier = new Map([
    [ids.humanPublication, true],
    [ids.duplicatePublication, true],
  ]);
}

function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) collectKeys(item, keys);
  else if (value && typeof value === "object") for (const [key, nested] of Object.entries(value)) {
    keys.push(key);
    collectKeys(nested, keys);
  }
  return keys;
}

describe("grounding options expose only exact-current, teacher-safe SGK lessons", () => {
  beforeEach(() => {
    mocks.user = { id: "11111111-1111-4111-8111-111111111111" };
    mocks.errors = {};
    mocks.serverMaxRows = 1_000;
    mocks.from.mockReset();
    mocks.rpc.mockReset();
    installRows();
    mocks.from.mockImplementation((table: string) => createQuery(table));
    process.env.SGK_SYSTEM_GROUNDING_MODE = "canary";
    process.env.SGK_SYSTEM_GROUNDING_CANARY_ORG_IDS = ids.organization;
    mocks.rpc.mockImplementation(async (name: string, args: {
      target_certification_id?: string;
      target_publication_ids?: string[];
      target_certification_ids?: string[];
    }) => {
      if (name === "list_valid_textbook_human_grounding_packages") {
        return { data: (args.target_publication_ids ?? []).filter((id) => mocks.humanVerifier.get(id))
          .map((id) => ({ package_id: id, lesson_id: mocks.rows.textbook_lesson_publications
            ?.find((row) => row.id === id)?.lesson_id })), error: null };
      }
      if (name === "list_valid_textbook_system_grounding_packages") {
        return { data: (args.target_certification_ids ?? []).filter((id) => mocks.verifier.get(id))
          .map((id) => ({ package_id: id, lesson_id: mocks.rows.textbook_system_lesson_certifications
            ?.find((row) => row.id === id)?.lesson_id })), error: null };
      }
      return { data: name === "verify_textbook_system_grounding_package"
        ? mocks.verifier.get(args.target_certification_id ?? "") ?? false : null, error: null };
    });
  });

  afterEach(() => {
    delete process.env.SGK_SYSTEM_GROUNDING_MODE;
    delete process.env.SGK_SYSTEM_GROUNDING_CANARY_ORG_IDS;
  });

  it("keeps human catalog visible while global system grounding is off", async () => {
    process.env.SGK_SYSTEM_GROUNDING_MODE = "off";
    delete process.env.SGK_SYSTEM_GROUNDING_CANARY_ORG_IDS;
    const response = await GET(new Request(`http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.subject}`));
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.lessons.map((lesson: Row) => lesson.id)).toEqual([ids.humanLesson, ids.duplicateLesson]);
    expect(mocks.from.mock.calls.map(([table]) => table)).not.toContain("textbook_system_lesson_certifications");
  });

  it("returns valid human and system lessons once while excluding stale, ambiguous, malformed and catalog-only rows", async () => {
    const response = await GET(new Request(`http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.subject}`));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({
      editions: [
        { id: ids.humanEdition, textbookId: ids.book, textbookTitle: "Toán 12", editionLabel: "Kết nối tri thức" },
        { id: ids.systemEdition, textbookId: ids.book, textbookTitle: "Toán 12", editionLabel: "Cánh diều" },
      ],
      lessons: [
        { id: ids.systemLesson, edition_id: ids.systemEdition, chapter_title: "Chương 4", lesson_code: "2", lesson_title: "Xác suất", page_start: 22, page_end: 25, sort_order: 1 },
        { id: ids.humanLesson, edition_id: ids.humanEdition, chapter_title: "Chương 2", lesson_code: "3", lesson_title: "Nguyên hàm", page_start: 10, page_end: 14, sort_order: 3 },
        { id: ids.duplicateLesson, edition_id: ids.humanEdition, chapter_title: "Chương 3", lesson_code: "1", lesson_title: "Tích phân", page_start: 20, page_end: 21, sort_order: 4 },
      ],
    });
    expect(collectKeys(payload).join(" ")).not.toMatch(/ready|review|certif|package|published/iu);
    expect(JSON.stringify(payload)).not.toMatch(/ready|review|certif|package|published/iu);
    expect(payload.lessons.filter((lesson: Row) => lesson.id === ids.duplicateLesson)).toHaveLength(1);
    expect(mocks.rpc.mock.calls.map(([name]) => name)).not.toEqual(expect.arrayContaining([
      "list_valid_textbook_human_grounding_packages",
      "list_valid_textbook_system_grounding_packages",
    ]));
    expect(mocks.from.mock.calls.map(([table]) => table)).not.toEqual(expect.arrayContaining([
      "textbook_chunks",
      "textbook_ai_prepared_chunks",
      "textbook_assets",
      "textbook_system_certification_pages",
      "textbook_system_certification_chunks",
      "textbook_system_certification_assets",
    ]));
  });

  it("returns an assignment-backed textbook only under its canonical subject", async () => {
    const assignedBook = uuid(101);
    const assignedEdition = uuid(102);
    const assignedRun = uuid(103);
    const assignedLesson = uuid(104);
    const assignedPublication = uuid(105);
    mocks.rows.textbooks?.push({
      id: assignedBook,
      grade_id: 12,
      subject_id: ids.otherSubject,
      title: "Khoa học tự nhiên 12",
    });
    mocks.rows.textbook_catalog_subject_assignments = [{
      id: uuid(106),
      textbook_id: assignedBook,
      source_subject_id: ids.otherSubject,
      canonical_subject_id: ids.subject,
      evidence_kind: "lesson_catalog",
      evidence_hash: sha("assigned-khtn-12"),
    }];
    mocks.rows.textbook_editions?.push({
      id: assignedEdition,
      textbook_id: assignedBook,
      edition_label: "Nguồn Drive",
      content_status: "review",
      rights_status: "licensed",
      active_ingestion_run_id: assignedRun,
      created_at: "2026-08-26T00:00:00Z",
    });
    mocks.rows.textbook_lessons?.push({
      id: assignedLesson,
      edition_id: assignedEdition,
      chapter_title: "Chương 1",
      lesson_code: "Bài 1",
      lesson_title: "Năng lượng và cuộc sống",
      page_start: 8,
      page_end: 15,
      sort_order: 1,
    });
    mocks.rows.textbook_lesson_publications?.push({
      id: assignedPublication,
      edition_id: assignedEdition,
      lesson_id: assignedLesson,
      file_id: uuid(107),
      ingestion_run_id: assignedRun,
      lesson_title: "Năng lượng và cuộc sống",
      page_start: 8,
      page_end: 15,
      lesson_scope_review_hash: sha("assigned-scope"),
      source_fingerprint: sha("assigned-source"),
      publication_hash: sha("assigned-package"),
      status: "published",
      published_at: "2026-08-26T00:00:00Z",
    });

    const canonicalResponse = await GET(new Request(
      `http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.subject}`,
    ));
    const canonicalPayload = await canonicalResponse.json();
    expect(canonicalResponse.status).toBe(200);
    expect(canonicalPayload.editions).toContainEqual({
      id: assignedEdition,
      textbookId: assignedBook,
      textbookTitle: "Khoa học tự nhiên 12",
      editionLabel: "Nguồn Drive",
    });
    expect(canonicalPayload.lessons.map((lesson: Row) => lesson.id)).toContain(assignedLesson);

    const rawResponse = await GET(new Request(
      `http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.otherSubject}`,
    ));
    expect((await rawResponse.json()).lessons.map((lesson: Row) => lesson.id)).not.toContain(assignedLesson);
  });

  it("applies the exact optional edition filter to both safe collections", async () => {
    const response = await GET(new Request(`http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.subject}&editionId=${ids.systemEdition}`));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      editions: [{ id: ids.systemEdition, textbookId: ids.book, textbookTitle: "Toán 12", editionLabel: "Cánh diều" }],
      lessons: [{ id: ids.systemLesson, edition_id: ids.systemEdition, chapter_title: "Chương 4", lesson_code: "2", lesson_title: "Xác suất", page_start: 22, page_end: 25, sort_order: 1 }],
    });
  });

  it("rejects an edition outside the exact grade and subject catalog", async () => {
    const response = await GET(new Request(`http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.subject}&editionId=${uuid(999)}`));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "edition_not_found" });
  });

  it("requires authentication before allocating the service client", async () => {
    mocks.user = null;
    const response = await GET(new Request(`http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.subject}`));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "unauthorized" });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("keeps invalid filters content-free and rejects them before database reads", async () => {
    const response = await GET(new Request("http://localhost/api/textbooks/grounding-options?grade=13&subjectId=not-a-uuid"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_query" });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("returns a safe internal error without logging database details", async () => {
    mocks.errors.textbook_system_lesson_certifications = { message: "secret corpus path /private/sgk.pdf" };
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await GET(new Request(`http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.subject}`));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "internal_error" });
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("secret corpus path");
    errorSpy.mockRestore();
  });

  it("keeps catalog listing header-only while selected-source generation owns cryptographic authorization", async () => {
    mocks.humanVerifier.set(ids.humanPublication, false);

    const response = await GET(new Request(`http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.subject}`));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.lessons.some((lesson: Row) => lesson.id === ids.humanLesson)).toBe(true);
    expect(payload.lessons.some((lesson: Row) => lesson.id === ids.duplicateLesson)).toBe(true);
    expect(mocks.rpc.mock.calls.map(([name]) => name)).not.toContain("list_valid_textbook_human_grounding_packages");
  });

  it.each([
    { total: 999, expectedStatus: 200 },
    { total: 1_000, expectedStatus: 500 },
    { total: 1_001, expectedStatus: 500 },
  ])("uses a 999-row operational cap with a 1000-row lookahead ($total candidates)", async ({ total, expectedStatus }) => {
    const fillerCount = total === 999 ? 998 : 999;
    const fillers = Array.from({ length: fillerCount }, (_, index) => ({
      id: uuid(10_000 + index), edition_id: ids.humanEdition, lesson_id: ids.humanLesson,
      lesson_title: "Không khớp", chapter_title: null, lesson_code: null, page_start: 1, page_end: 1,
      capabilities: ["text"], certification_hash: sha(`bounded-${index}`),
      certification_version: "sgk-system-cert-v1", status: "certified", certified_at: "2026-08-25T00:00:00Z",
    }));
    const valid = mocks.rows.textbook_system_lesson_certifications?.find((row) => row.id === ids.validCertification)!;
    const hiddenDuplicateId = uuid(30_000);
    mocks.rows.textbook_system_lesson_certifications = [
      ...fillers,
      valid,
      ...(total === 1_001 ? [{ ...valid, id: hiddenDuplicateId, certification_hash: sha("hidden-duplicate") }] : []),
    ];
    mocks.verifier.set(hiddenDuplicateId, true);

    const response = await GET(new Request(`http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.subject}`));

    expect(response.status).toBe(expectedStatus);
    if (expectedStatus === 500) await expect(response.json()).resolves.toEqual({ error: "internal_error" });
    else expect((await response.json()).lessons.some((lesson: Row) => lesson.id === ids.systemLesson)).toBe(true);
  });

  it.each([
    { total: 999, expectedStatus: 200 },
    { total: 1_000, expectedStatus: 500 },
    { total: 1_001, expectedStatus: 500 },
  ])("fails closed at the PostgREST metadata boundary ($total books)", async ({ total, expectedStatus }) => {
    const current = mocks.rows.textbooks?.find((row) => row.id === ids.book)!;
    mocks.rows.textbooks = [
      current,
      ...Array.from({ length: total - 1 }, (_, index) => ({
        id: uuid(40_000 + index), grade_id: 12, subject_id: ids.subject, title: `SGK ${index}`,
      })),
    ];

    const response = await GET(new Request(`http://localhost/api/textbooks/grounding-options?grade=12&subjectId=${ids.subject}`));

    expect(response.status).toBe(expectedStatus);
    if (expectedStatus === 500) await expect(response.json()).resolves.toEqual({ error: "internal_error" });
    else expect((await response.json()).lessons.some((lesson: Row) => lesson.id === ids.humanLesson)).toBe(true);
  });
});
