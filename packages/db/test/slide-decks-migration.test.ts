import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @ts-ignore Shared destructive-target validation is executable plain ESM.
import { assertLocalPostgresTarget, assertResolvedLocalPostgresTarget } from "../scripts/local-target-safety.mjs";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const migrationsDirectory = join(testDirectory, "..", "migrations");
const adminUrl = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

let client: pg.Client;
let databaseName: string;
let organizationAId: string;
let organizationBId: string;
let subjectId: string;
let versionId: string;

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const PEER_ID = "22222222-2222-4222-8222-222222222222";
const OUTSIDER_ID = "33333333-3333-4333-8333-333333333333";

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

async function createDisposableDatabase(): Promise<void> {
  assertLocalPostgresTarget(adminUrl);
  const admin = new pg.Client({ connectionString: adminUrl });
  assertResolvedLocalPostgresTarget(
    (admin as unknown as { connectionParameters: Record<string, unknown> }).connectionParameters,
  );
  await admin.connect();
  databaseName = `slide_decks_contract_${crypto.randomUUID().replaceAll("-", "")}`;
  try {
    await admin.query(`create database ${quoteIdentifier(databaseName)}`);
  } finally {
    await admin.end();
  }

  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  await client.query(`
    create schema extensions;
    create extension pgcrypto with schema extensions;
    create schema auth;
    create table auth.users (
      id uuid primary key default gen_random_uuid(),
      email text,
      created_at timestamptz not null default now()
    );
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create schema storage;
    create table storage.buckets (
      id text primary key,
      name text not null,
      public boolean not null default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    create table storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text,
      name text,
      metadata jsonb
    );
  `);

  const migrations = (await readdir(migrationsDirectory))
    .filter((filename) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(filename))
    .sort();
  for (const filename of migrations) {
    const sql = await readFile(join(migrationsDirectory, filename), "utf8");
    const requiresSupabaseAdmin = filename === "0071_sgk_system_verifier_execution_boundary.sql"
      || filename >= "0086_lesson_generation_quota_settlement.sql";
    if (requiresSupabaseAdmin) {
      const ownerUrl = new URL(url);
      ownerUrl.username = "supabase_admin";
      const owner = new pg.Client({ connectionString: ownerUrl.toString() });
      await owner.connect();
      try {
        await owner.query(sql);
      } finally {
        await owner.end();
      }
    } else {
      await client.query(sql);
    }
  }

  await client.query(
    "insert into auth.users (id, email) values ($1, $2), ($3, $4), ($5, $6)",
    [
      OWNER_ID, "owner@example.test",
      PEER_ID, "peer@example.test",
      OUTSIDER_ID, "outsider@example.test",
    ],
  );
  await client.query(`
    insert into public.education_levels (code, name_vi)
      values ('primary', 'Tiểu học') on conflict do nothing;
    insert into public.grades (id, education_level_code, name_vi)
      values (4, 'primary', 'Lớp 4') on conflict do nothing;
  `);
  const orgs = await client.query<{ id: string; name: string }>(
    "insert into public.organizations (name) values ('Trường A'), ('Trường B') returning id, name",
  );
  organizationAId = orgs.rows.find((row) => row.name === "Trường A")!.id;
  organizationBId = orgs.rows.find((row) => row.name === "Trường B")!.id;
  const subject = await client.query<{ id: string }>(
    "insert into public.subjects (name_vi, slug) values ('Toán', 'toan-slide-deck') returning id",
  );
  subjectId = subject.rows[0]!.id;
  await client.query(`
    insert into public.organization_members (organization_id, user_id, role) values
      ($1, '${OWNER_ID}', 'owner'), ($1, '${PEER_ID}', 'teacher'), ($2, '${OUTSIDER_ID}', 'owner')
  `, [organizationAId, organizationBId]);

  const lessonPlan = await client.query<{ id: string }>(`
    insert into public.lesson_plans
      (organization_id, owner_user_id, title, grade_id, subject_id, education_level_code, duration_minutes)
    values ($1, '${OWNER_ID}', 'Giáo án gốc', 4, $2, 'primary', 35)
    returning id
  `, [organizationAId, subjectId]);
  const version = await client.query<{ id: string }>(`
    insert into public.lesson_plan_versions (lesson_plan_id, version_number, content)
    values ($1, 1, '{}'::jsonb)
    returning id
  `, [lessonPlan.rows[0]!.id]);
  versionId = version.rows[0]!.id;

  await client.query(`
    insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, title)
    values ($1, '${OWNER_ID}', $2, 'Bài của tôi')
  `, [organizationAId, versionId]);
}

async function dropDisposableDatabase(): Promise<void> {
  await client?.end().catch(() => undefined);
  if (!databaseName) return;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(
      "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
      [databaseName],
    );
    await admin.query(`drop database if exists ${quoteIdentifier(databaseName)}`);
  } finally {
    await admin.end();
  }
}

async function queryAsAuthenticated<Row extends pg.QueryResultRow>(
  userId: string,
  sql: string,
  parameters: unknown[] = [],
): Promise<pg.QueryResult<Row>> {
  await client.query("begin");
  try {
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await client.query("set local role authenticated");
    return await client.query<Row>(sql, parameters);
  } finally {
    await client.query("rollback");
  }
}

async function isForceRls(tableName: string): Promise<boolean> {
  const result = await client.query<{ forced: boolean }>(
    `select class.relforcerowsecurity as forced
       from pg_class class
       join pg_namespace namespace on namespace.oid = class.relnamespace
      where namespace.nspname = 'public' and class.relname = $1`,
    [tableName],
  );
  return result.rows[0]?.forced ?? false;
}

async function canTablePrivilege(role: string, tableName: string, privilege: string): Promise<boolean> {
  const result = await client.query<{ allowed: boolean }>(
    "select has_table_privilege($1, 'public.' || $2, $3) as allowed",
    [role, tableName, privilege],
  );
  return result.rows[0]!.allowed;
}

async function routineExecuteRoles(signature: string): Promise<string[]> {
  const result = await client.query<{ role: string }>(
    `select distinct case when privileges.grantee = 0 then 'public' else roles.rolname end as role
       from pg_proc procedure
       cross join lateral aclexplode(coalesce(procedure.proacl, acldefault('f', procedure.proowner))) privileges
       left join pg_roles roles on roles.oid = privileges.grantee
      where procedure.oid = $1::regprocedure
        and privileges.privilege_type = 'EXECUTE'
      order by role`,
    [signature],
  );
  return result.rows.map((row) => row.role);
}

beforeAll(createDisposableDatabase, 90_000);
afterAll(dropDisposableDatabase, 30_000);

describe("slide decks migration", () => {
  it("chỉ chủ sở hữu đọc được dàn ý của mình", async () => {
    const ownerRows = await queryAsAuthenticated<{ title: string }>(
      OWNER_ID,
      "select title from public.slide_decks order by title",
    );
    expect(ownerRows.rows.map((row) => row.title)).toEqual(["Bài của tôi"]);
  });

  it("authenticated không được insert/update thẳng vào slide_decks", async () => {
    expect(await canTablePrivilege("authenticated", "slide_decks", "insert")).toBe(false);
    expect(await canTablePrivilege("authenticated", "slide_decks", "update")).toBe(false);
  });

  it("bật force row level security cho cả hai bảng", async () => {
    expect(await isForceRls("slide_decks")).toBe(true);
    expect(await isForceRls("slide_deck_slide_revisions")).toBe(true);
  });

  it("chỉ nhận status trong danh sách cho phép", async () => {
    await expect(client.query(
      "insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, status, title) values ($1,$2,$3,'banana','x')",
      [organizationAId, OWNER_ID, versionId],
    )).rejects.toThrow(/slide_decks_status_check/);
  });

  it("claim_slide_deck_planning chỉ dành cho service_role", async () => {
    const roles = await routineExecuteRoles("public.claim_slide_deck_planning(uuid,uuid)");
    expect(roles).toContain("service_role");
    expect(roles).not.toContain("authenticated");
  });

  it("claim_slide_deck_compose chỉ dành cho service_role", async () => {
    const roles = await routineExecuteRoles("public.claim_slide_deck_compose(uuid,uuid)");
    expect(roles).toContain("service_role");
    expect(roles).not.toContain("authenticated");
  });

  it("claim_slide_deck_planning: claim draft rồi từ chối claim lần hai, và từ chối deck đang awaiting_review", async () => {
    const draft = await client.query<{ id: string }>(`
      insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, title)
      values ($1, '${OWNER_ID}', $2, 'Draft để claim')
      returning id
    `, [organizationAId, versionId]);
    const deckId = draft.rows[0]!.id;

    const firstClaim = await client.query<{ claim_slide_deck_planning: boolean }>(
      "select public.claim_slide_deck_planning($1, gen_random_uuid()) as claim_slide_deck_planning",
      [deckId],
    );
    expect(firstClaim.rows[0]!.claim_slide_deck_planning).toBe(true);

    const status = await client.query<{ status: string }>(
      "select status from public.slide_decks where id = $1",
      [deckId],
    );
    expect(status.rows[0]!.status).toBe("planning");

    const secondClaim = await client.query<{ claim_slide_deck_planning: boolean }>(
      "select public.claim_slide_deck_planning($1, gen_random_uuid()) as claim_slide_deck_planning",
      [deckId],
    );
    expect(secondClaim.rows[0]!.claim_slide_deck_planning).toBe(false);

    const reviewDeck = await client.query<{ id: string }>(`
      insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, status, title)
      values ($1, '${OWNER_ID}', $2, 'awaiting_review', 'Đang chờ duyệt')
      returning id
    `, [organizationAId, versionId]);
    const reviewClaim = await client.query<{ claim_slide_deck_planning: boolean }>(
      "select public.claim_slide_deck_planning($1, gen_random_uuid()) as claim_slide_deck_planning",
      [reviewDeck.rows[0]!.id],
    );
    expect(reviewClaim.rows[0]!.claim_slide_deck_planning).toBe(false);
  });

  it("claim_slide_deck_planning: claim deck failed xoá error_code cũ", async () => {
    const failedDeck = await client.query<{ id: string }>(`
      insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, status, title, error_code)
      values ($1, '${OWNER_ID}', $2, 'failed', 'Thất bại ở bước lập kế hoạch', 'planner_model_error')
      returning id
    `, [organizationAId, versionId]);
    const deckId = failedDeck.rows[0]!.id;

    const claim = await client.query<{ claim_slide_deck_planning: boolean }>(
      "select public.claim_slide_deck_planning($1, gen_random_uuid()) as claim_slide_deck_planning",
      [deckId],
    );
    expect(claim.rows[0]!.claim_slide_deck_planning).toBe(true);

    const row = await client.query<{ status: string; error_code: string | null }>(
      "select status, error_code from public.slide_decks where id = $1",
      [deckId],
    );
    expect(row.rows[0]).toEqual({ status: "planning", error_code: null });
  });

  it("claim_slide_deck_compose: claim deck awaiting_review/ready rồi từ chối claim lần hai, và từ chối deck còn ở draft", async () => {
    const reviewDeck = await client.query<{ id: string }>(`
      insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, status, title)
      values ($1, '${OWNER_ID}', $2, 'awaiting_review', 'Sẵn sàng dựng lại')
      returning id
    `, [organizationAId, versionId]);
    const deckId = reviewDeck.rows[0]!.id;

    const firstClaim = await client.query<{ claim_slide_deck_compose: boolean }>(
      "select public.claim_slide_deck_compose($1, gen_random_uuid()) as claim_slide_deck_compose",
      [deckId],
    );
    expect(firstClaim.rows[0]!.claim_slide_deck_compose).toBe(true);

    const status = await client.query<{ status: string }>(
      "select status from public.slide_decks where id = $1",
      [deckId],
    );
    expect(status.rows[0]!.status).toBe("composing");

    const secondClaim = await client.query<{ claim_slide_deck_compose: boolean }>(
      "select public.claim_slide_deck_compose($1, gen_random_uuid()) as claim_slide_deck_compose",
      [deckId],
    );
    expect(secondClaim.rows[0]!.claim_slide_deck_compose).toBe(false);

    const readyDeck = await client.query<{ id: string }>(`
      insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, status, title)
      values ($1, '${OWNER_ID}', $2, 'ready', 'Đã sẵn sàng')
      returning id
    `, [organizationAId, versionId]);
    const readyClaim = await client.query<{ claim_slide_deck_compose: boolean }>(
      "select public.claim_slide_deck_compose($1, gen_random_uuid()) as claim_slide_deck_compose",
      [readyDeck.rows[0]!.id],
    );
    expect(readyClaim.rows[0]!.claim_slide_deck_compose).toBe(true);

    const draftDeck = await client.query<{ id: string }>(`
      insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, title)
      values ($1, '${OWNER_ID}', $2, 'Vẫn còn nháp')
      returning id
    `, [organizationAId, versionId]);
    const draftClaim = await client.query<{ claim_slide_deck_compose: boolean }>(
      "select public.claim_slide_deck_compose($1, gen_random_uuid()) as claim_slide_deck_compose",
      [draftDeck.rows[0]!.id],
    );
    expect(draftClaim.rows[0]!.claim_slide_deck_compose).toBe(false);
  });

  it("claim_slide_deck_compose: deck kẹt 'composing' quá 15 phút thì claim lại được, còn mới thì không", async () => {
    // Worker chết giữa lúc dựng (deploy rơi đúng lúc chạy AI) để lại hàng ở
    // 'composing'. Không có nhánh này thì deck kẹt vĩnh viễn: claim trả false,
    // BullMQ thử lại vô ích, và patchSlideDeckSlide cũng từ chối vì nó đòi
    // 'ready'/'failed'.
    const staleDeck = await client.query<{ id: string }>(`
      insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, status, title, processing_token, processing_started_at)
      values ($1, '${OWNER_ID}', $2, 'composing', 'Kẹt từ lượt deploy trước', gen_random_uuid(), now() - interval '16 minutes')
      returning id
    `, [organizationAId, versionId]);
    const staleToken = await client.query<{ processing_token: string }>(
      "select processing_token from public.slide_decks where id = $1",
      [staleDeck.rows[0]!.id],
    );

    const staleClaim = await client.query<{ claim_slide_deck_compose: boolean }>(
      "select public.claim_slide_deck_compose($1, gen_random_uuid()) as claim_slide_deck_compose",
      [staleDeck.rows[0]!.id],
    );
    expect(staleClaim.rows[0]!.claim_slide_deck_compose).toBe(true);

    // Chủ sở hữu job đổi sang worker mới, nên worker cũ có sống dậy cũng không ghi được nữa.
    const reclaimed = await client.query<{ processing_token: string }>(
      "select processing_token from public.slide_decks where id = $1",
      [staleDeck.rows[0]!.id],
    );
    expect(reclaimed.rows[0]!.processing_token).not.toBe(staleToken.rows[0]!.processing_token);

    // Deck đang dựng THẬT (mới bắt đầu) vẫn phải được bảo vệ: hai worker cùng
    // dựng một deck là đúng thứ processing_token sinh ra để ngăn.
    const freshDeck = await client.query<{ id: string }>(`
      insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, status, title, processing_token, processing_started_at)
      values ($1, '${OWNER_ID}', $2, 'composing', 'Đang dựng thật', gen_random_uuid(), now() - interval '2 minutes')
      returning id
    `, [organizationAId, versionId]);
    const freshClaim = await client.query<{ claim_slide_deck_compose: boolean }>(
      "select public.claim_slide_deck_compose($1, gen_random_uuid()) as claim_slide_deck_compose",
      [freshDeck.rows[0]!.id],
    );
    expect(freshClaim.rows[0]!.claim_slide_deck_compose).toBe(false);
  });

  it("claim_slide_deck_compose: claim deck failed (retry sau lỗi giữa chừng khi dựng) và xoá error_code cũ", async () => {
    const failedDeck = await client.query<{ id: string }>(`
      insert into public.slide_decks (organization_id, owner_user_id, lesson_plan_version_id, status, title, error_code)
      values ($1, '${OWNER_ID}', $2, 'failed', 'Lỗi khi dựng deck', 'compose_render_error')
      returning id
    `, [organizationAId, versionId]);
    const deckId = failedDeck.rows[0]!.id;

    const claim = await client.query<{ claim_slide_deck_compose: boolean }>(
      "select public.claim_slide_deck_compose($1, gen_random_uuid()) as claim_slide_deck_compose",
      [deckId],
    );
    expect(claim.rows[0]!.claim_slide_deck_compose).toBe(true);

    const row = await client.query<{ status: string; error_code: string | null }>(
      "select status, error_code from public.slide_decks where id = $1",
      [deckId],
    );
    expect(row.rows[0]).toEqual({ status: "composing", error_code: null });
  });
});
