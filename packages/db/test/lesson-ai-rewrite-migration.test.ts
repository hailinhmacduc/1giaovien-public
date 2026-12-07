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
  databaseName = `lesson_rewrite_contract_${crypto.randomUUID().replaceAll("-", "")}`;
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
      email text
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

async function canSelectAsAuthenticated(tableName: string): Promise<boolean> {
  const result = await client.query<{ allowed: boolean }>(
    "select has_table_privilege('authenticated', 'public.' || $1, 'select') as allowed",
    [tableName],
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

describe("lesson AI rewrite migration", () => {
  it("keeps rewrite instructions in a forced-RLS service-only table", async () => {
    expect(await hasTable("lesson_rewrite_requests")).toBe(true);
    expect(await isForceRls("lesson_rewrite_requests")).toBe(true);
    expect(await canSelectAsAuthenticated("lesson_rewrite_requests")).toBe(false);

    const columns = await client.query<{ column_name: string }>(
      `select column_name
         from information_schema.columns
        where table_schema = 'public' and table_name = 'lesson_rewrite_requests'
        order by ordinal_position`,
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      "generation_run_id",
      "base_version_id",
      "expected_revision",
      "request_hash",
      "instruction",
      "claimed_at",
      "terminal_at",
      "created_at",
    ]);
  });

  it.each([
    "public.create_lesson_rewrite_run(uuid,uuid,uuid,text,uuid,integer,text,text)",
    "public.reserve_lesson_rewrite_run(uuid,uuid,uuid,text,uuid,integer,text,text,uuid)",
    "public.get_lesson_rewrite_replay(uuid,uuid,uuid,text)",
    "public.claim_lesson_rewrite_request(uuid,uuid,uuid,uuid)",
    "public.commit_lesson_rewrite(uuid,uuid,uuid,uuid,integer,jsonb,text)",
    "public.fail_lesson_ai_run_and_refund(uuid,text)",
  ])("restricts %s to postgres and service_role with an empty search path", async (signature) => {
    expect(await routineExecuteRoles(signature)).toEqual(["postgres", "service_role", "supabase_admin"]);
    const metadata = await client.query<{ security_definer: boolean; config: string[] | null }>(
      `select prosecdef as security_definer, proconfig as config
         from pg_proc
        where oid = $1::regprocedure`,
      [signature],
    );
    expect(metadata.rows).toEqual([{ security_definer: true, config: ["search_path=\"\""] }]);
  });

  it("does not grant browser roles a rewrite RPC", async () => {
    const privileges = await client.query<{ role_name: string; can_execute: boolean }>(
      `select role_name,
              has_function_privilege(role_name, 'public.commit_lesson_rewrite(uuid,uuid,uuid,uuid,integer,jsonb,text)', 'execute') as can_execute
         from unnest(array['anon','authenticated','service_role','postgres']) role_name
        order by role_name`,
    );
    expect(privileges.rows).toEqual([
      { role_name: "anon", can_execute: false },
      { role_name: "authenticated", can_execute: false },
      { role_name: "postgres", can_execute: true },
      { role_name: "service_role", can_execute: true },
    ]);
  });

  it("provides an index-usable bounded dispatcher path for queued rewrite runs", async () => {
    const index = await client.query<{ columns: string[]; predicate: string }>(
      `select array_agg(attribute.attname::text order by key.ordinality) as columns,
              pg_get_expr(index.indpred, index.indrelid) as predicate
         from pg_index index
         join pg_class relation on relation.oid = index.indrelid
         join pg_namespace namespace on namespace.oid = relation.relnamespace
         join pg_class index_relation on index_relation.oid = index.indexrelid
         cross join lateral unnest(index.indkey) with ordinality as key(attnum, ordinality)
         join pg_attribute attribute on attribute.attrelid = relation.oid and attribute.attnum = key.attnum
        where namespace.nspname = 'public'
          and relation.relname = 'generation_runs'
          and index_relation.relname = 'generation_runs_lesson_rewrite_dispatch_idx'
        group by index.indpred, index.indrelid`,
    );

    expect(index.rows).toHaveLength(1);
    expect(index.rows[0]!.columns).toEqual(["created_at", "id"]);
    expect(index.rows[0]!.predicate).toContain("status = 'queued'::run_status");
    expect(index.rows[0]!.predicate).toContain("run_type = 'block_patch'::run_type");

    await client.query("set enable_seqscan = off");
    try {
      const explained = await client.query<{ "QUERY PLAN": unknown }>(
        `explain (format json, costs off)
         select run.id
           from public.generation_runs run
           join public.lesson_rewrite_requests request on request.generation_run_id = run.id
          where run.status = 'queued' and run.run_type = 'block_patch'
          order by run.created_at asc, run.id asc
          limit 100`,
      );
      expect(JSON.stringify(explained.rows[0]?.["QUERY PLAN"])).toContain("generation_runs_lesson_rewrite_dispatch_idx");
    } finally {
      await client.query("reset enable_seqscan");
    }
  });

  it.each([
    "private.normalize_lesson_ai_error_code(text)",
    "private.fail_lesson_ai_run_locked(uuid,text)",
  ])("keeps internal transition helper %s owner-only", async (signature) => {
    expect(await routineExecuteRoles(signature)).toEqual(["supabase_admin"]);
  });
});
