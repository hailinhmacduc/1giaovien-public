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
  databaseName = `slide_intakes_contract_${crypto.randomUUID().replaceAll("-", "")}`;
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
    "insert into public.subjects (name_vi, slug) values ('Toán', 'toan-slide-intake') returning id",
  );
  subjectId = subject.rows[0]!.id;
  await client.query(`
    insert into public.organization_members (organization_id, user_id, role) values
      ($1, '${OWNER_ID}', 'owner'), ($1, '${PEER_ID}', 'teacher'), ($2, '${OUTSIDER_ID}', 'owner')
  `, [organizationAId, organizationBId]);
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

async function hasTable(tableName: string): Promise<boolean> {
  const result = await client.query<{ exists: boolean }>(
    "select to_regclass('public.' || $1) is not null as exists",
    [tableName],
  );
  return result.rows[0]!.exists;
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

describe("slide intake migration", () => {
  it("creates a forced-RLS private lifecycle and service-only finalization boundary", async () => {
    expect(await hasTable("slide_intakes")).toBe(true);
    expect(await isForceRls("slide_intakes")).toBe(true);
    expect(await canTablePrivilege("authenticated", "slide_intakes", "select")).toBe(true);
    expect(await canTablePrivilege("authenticated", "slide_intakes", "delete")).toBe(true);
    expect(await canTablePrivilege("authenticated", "slide_intakes", "insert")).toBe(false);
    expect(await canTablePrivilege("authenticated", "slide_intakes", "update")).toBe(false);
    expect(await routineExecuteRoles(
      "public.finalize_slide_intake(uuid,uuid,integer,jsonb,jsonb)",
    )).toEqual(["postgres", "service_role", "supabase_admin"]);

    const bucket = await client.query(
      "select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'slide-intakes'",
    );
    expect(bucket.rows).toEqual([{
      public: false,
      file_size_limit: "20971520",
      allowed_mime_types: [
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "text/plain",
      ],
    }]);
  });

  it("limits reads and deletes to the owning organization member", async () => {
    await client.query(`
      insert into public.slide_intakes
        (organization_id, owner_user_id, filename, mime_type, size_bytes, content_sha256, upload_idempotency_key)
      values
        ($1, '${OWNER_ID}', 'owner.pdf', 'application/pdf', 100, repeat('a', 64), 'owner-1'),
        ($1, '${PEER_ID}', 'peer.pdf', 'application/pdf', 100, repeat('b', 64), 'peer-1'),
        ($2, '${OUTSIDER_ID}', 'outside.pdf', 'application/pdf', 100, repeat('c', 64), 'outside-1')
    `, [organizationAId, organizationBId]);

    const ownerRows = await queryAsAuthenticated<{ filename: string }>(
      OWNER_ID,
      "select filename from public.slide_intakes order by filename",
    );
    expect(ownerRows.rows.map((row) => row.filename)).toEqual(["owner.pdf"]);

    const peerDelete = await queryAsAuthenticated(
      PEER_ID,
      "delete from public.slide_intakes where filename = 'owner.pdf'",
    );
    expect(peerDelete.rowCount).toBe(0);
    const ownerDelete = await queryAsAuthenticated(
      OWNER_ID,
      "delete from public.slide_intakes where filename = 'owner.pdf'",
    );
    expect(ownerDelete.rowCount).toBe(1);
  });

  it("enforces seven-day expiry, authored defaults, and idempotent owner-bound finalization", async () => {
    const defaultLesson = await client.query<{ source_mode: string }>(`
      insert into public.lesson_plans
        (organization_id, owner_user_id, title, grade_id, subject_id, education_level_code, duration_minutes)
      values ($1, '${OWNER_ID}', 'Giáo án thường', 4, $2, 'primary', 35)
      returning source_mode
    `, [organizationAId, subjectId]);
    expect(defaultLesson.rows[0]!.source_mode).toBe("authored");

    const confirmedBrief = {
      revision: 2,
      title: "Phân số bằng nhau",
      gradeId: 4,
      subjectId,
      educationLevel: "primary",
      durationMinutes: 35,
    };
    const intake = await client.query<{ id: string; exact_expiry: boolean }>(`
      insert into public.slide_intakes (
        organization_id, owner_user_id, status, filename, mime_type, size_bytes,
        content_sha256, storage_path, upload_idempotency_key, confirmed_brief, analysis_revision
      ) values (
        $1, '${OWNER_ID}', 'ready', 'ready.pdf', 'application/pdf', 100,
        repeat('d', 64), '${OWNER_ID}/ready.pdf', 'ready-1', $2::jsonb, 2
      ) returning id, expires_at = created_at + interval '7 days' as exact_expiry
    `, [organizationAId, JSON.stringify(confirmedBrief)]);
    expect(intake.rows[0]!.exact_expiry).toBe(true);

    const lesson = {
      schemaVersion: "lesson-plan-v1",
      metadata: {
        title: "Phân số bằng nhau",
        grade: 4,
        subjectId,
        subject: "Toán",
        educationLevel: "primary",
        durationMinutes: 35,
      },
      objectives: [],
      preparation: { teacher: [], students: [] },
      activities: [],
      assessment: { duringLesson: [], afterLesson: [] },
      citations: [],
      assumptions: [],
    };
    const snapshot = { mode: "slide_intake", intakeId: intake.rows[0]!.id };
    await expect(client.query(
      "select * from public.finalize_slide_intake($1, $2, $3, $4::jsonb, $5::jsonb)",
      [intake.rows[0]!.id, OWNER_ID, 1, JSON.stringify(lesson), JSON.stringify(snapshot)],
    )).rejects.toThrow(/slide_intake_revision_conflict/);
    const finalize = () => client.query<{ lesson_plan_id: string; lesson_plan_version_id: string }>(
      "select * from public.finalize_slide_intake($1, $2, $3, $4::jsonb, $5::jsonb)",
      [intake.rows[0]!.id, OWNER_ID, 2, JSON.stringify(lesson), JSON.stringify(snapshot)],
    );
    const first = await finalize();
    const replay = await finalize();
    expect(replay.rows).toEqual(first.rows);

    const persisted = await client.query<{ lessons: string; versions: string; source_mode: string; status: string }>(`
      select
        (select count(*) from public.lesson_plans where id = $1) as lessons,
        (select count(*) from public.lesson_plan_versions where lesson_plan_id = $1) as versions,
        plan.source_mode,
        plan.status::text
      from public.lesson_plans plan where plan.id = $1
    `, [first.rows[0]!.lesson_plan_id]);
    expect(persisted.rows).toEqual([{ lessons: "1", versions: "1", source_mode: "slide_intake", status: "ready" }]);

    await expect(client.query(
      "select * from public.finalize_slide_intake($1, $2, $3, $4::jsonb, $5::jsonb)",
      [intake.rows[0]!.id, PEER_ID, 2, JSON.stringify(lesson), JSON.stringify(snapshot)],
    )).rejects.toThrow(/slide_intake_owner_mismatch/);

    const expired = await client.query<{ id: string }>(`
      insert into public.slide_intakes (
        organization_id, owner_user_id, status, filename, mime_type, size_bytes,
        content_sha256, upload_idempotency_key, confirmed_brief, analysis_revision, created_at, expires_at
      ) values (
        $1, '${OWNER_ID}', 'ready', 'expired.pdf', 'application/pdf', 100,
        repeat('e', 64), 'expired-1', $2::jsonb, 2,
        now() - interval '8 days', now() - interval '1 day'
      ) returning id
    `, [organizationAId, JSON.stringify(confirmedBrief)]);
    await expect(client.query(
      "select * from public.finalize_slide_intake($1, $2, $3, $4::jsonb, $5::jsonb)",
      [expired.rows[0]!.id, OWNER_ID, 2, JSON.stringify(lesson), JSON.stringify(snapshot)],
    )).rejects.toThrow(/slide_intake_expired/);
  });
});
