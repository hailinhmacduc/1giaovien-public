import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @ts-ignore The migration runner is executable plain ESM.
import { applyPendingMigrations } from "../scripts/migration-runner.mjs";
// @ts-ignore Shared destructive-target validation is executable plain ESM.
import { assertLocalPostgresTarget, assertResolvedLocalPostgresTarget } from "../scripts/local-target-safety.mjs";
import {
  enqueueTextbookAiPreparationRuns,
  getTextbookAiPreparationReadiness,
  reconcileTextbookAiPreparationJobs,
  TEXTBOOK_AI_PREPARATION_VERSION,
} from "../src/textbook-ai-preparation.js";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const migrationsDirectory = join(testDirectory, "..", "migrations");
const seedPath = join(testDirectory, "..", "seed.sql");
const adminUrl = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const databases = new Set<string>();

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function privilegedMigrationUrl(input: string | URL): string {
  const url = new URL(input.toString());
  url.username = "supabase_admin";
  return url.toString();
}

async function applyMigrationFile(client: pg.Client, filename: string): Promise<void> {
  const sql = await readFile(join(migrationsDirectory, filename), "utf8");
  const requiresSupabaseAdmin = filename === "0071_sgk_system_verifier_execution_boundary.sql"
    || filename >= "0086_lesson_generation_quota_settlement.sql";
  if (!requiresSupabaseAdmin) {
    await client.query(sql);
    return;
  }
  const parameters = (client as unknown as {
    connectionParameters: { database: string };
  }).connectionParameters;
  const ownerUrl = new URL(adminUrl);
  ownerUrl.pathname = `/${parameters.database}`;
  const owner = new pg.Client({ connectionString: privilegedMigrationUrl(ownerUrl) });
  await owner.connect();
  try {
    await owner.query(sql);
  } finally {
    await owner.end();
  }
}

async function createDatabase(): Promise<{ client: pg.Client; name: string }> {
  assertLocalPostgresTarget(adminUrl);
  const admin = new pg.Client({ connectionString: adminUrl });
  assertResolvedLocalPostgresTarget(
    (admin as unknown as { connectionParameters: Record<string, unknown> }).connectionParameters,
  );
  await admin.connect();
  const name = `textbook_plan_a_upgrade_${crypto.randomUUID().replaceAll("-", "")}`;
  databases.add(name);
  try {
    await admin.query(`create database ${quoteIdentifier(name)}`);
  } finally {
    await admin.end();
  }

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const client = new pg.Client({ connectionString: url.toString() });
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
  return { client, name };
}

async function applyLegacyPrefix(client: pg.Client, through: 3 | 4): Promise<void> {
  const files = [
    "0001_core.sql",
    "0002_rls.sql",
    "0003_save_working_content.sql",
    "0004_library_derivatives.sql",
  ].slice(0, through);
  for (const file of files) {
    await applyMigrationFile(client, file);
  }
  const seed = await readFile(seedPath, "utf8");
  await client.query(seed.split("-- 0072 is applied before this seed file")[0]!);
}

async function applyMigrationFilesThrough(client: pg.Client, through: string): Promise<void> {
  const files = (await readdir(migrationsDirectory))
    .filter((filename) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(filename) && filename <= through)
    .sort();
  for (const file of files) await applyMigrationFile(client, file);
  const parameters = (client as unknown as {
    connectionParameters: { database: string };
  }).connectionParameters;
  const ownerUrl = new URL(adminUrl);
  ownerUrl.pathname = `/${parameters.database}`;
  const owner = new pg.Client({ connectionString: privilegedMigrationUrl(ownerUrl) });
  await owner.connect();
  try {
    await owner.query(await readFile(seedPath, "utf8"));
  } finally {
    await owner.end();
  }
}

async function applyMigrationFilesBetween(client: pg.Client, after: string, through: string): Promise<void> {
  const files = (await readdir(migrationsDirectory))
    .filter((filename) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(filename) && filename > after && filename <= through)
    .sort();
  for (const file of files) await applyMigrationFile(client, file);
}

async function createAiPreparationMigrationFixture(client: pg.Client, suffix: string) {
  const seriesId = crypto.randomUUID();
  const textbookId = crypto.randomUUID();
  const editionId = crypto.randomUUID();
  const fileId = crypto.randomUUID();
  const ingestionRunId = crypto.randomUUID();
  const fileHash = createHash("sha256").update(`file:${suffix}`).digest("hex");
  const pageHash = createHash("sha256").update(`page:${suffix}`).digest("hex");
  await client.query("insert into textbook_series (id, slug, name_vi) values ($1,$2,'Bộ migration')", [seriesId, `migration-${suffix}`]);
  await client.query(
    `insert into textbooks
       (id, series_id, education_level_code, grade_id, subject_id, title, normalized_title)
     values ($1,$2,'upper_secondary',12,'11111111-1111-1111-1111-111111111111','Toán migration',$3)`,
    [textbookId, seriesId, `toan-migration-${suffix}`],
  );
  await client.query(
    "insert into textbook_editions (id, textbook_id, edition_label, rights_status, content_status) values ($1,$2,'Bản migration','licensed','processing')",
    [editionId, textbookId],
  );
  await client.query(
    `insert into textbook_files
       (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256, page_count,
        extraction_status, extraction_version, reservation_key, reservation_expires_at, upload_state, uploaded_at)
     values ($1,$2,$3,'fixture.pdf','application/pdf',10,$4,1,'ready','textbook-ingest-v1',$5,
             clock_timestamp() + interval '1 day','uploaded',clock_timestamp())`,
    [fileId, editionId, `${editionId}/${fileId}/fixture.pdf`, fileHash, `migration:${suffix}`],
  );
  await client.query(
    `insert into textbook_ingestion_runs (id, file_id, pipeline_version, status, stage, job_id)
     values ($1,$2,'textbook-ingest-v1','review','structure_review',$3)`,
    [ingestionRunId, fileId, `migration:${suffix}`],
  );
  await client.query("update textbook_files set current_ingestion_run_id = $2 where id = $1", [fileId, ingestionRunId]);
  await client.query(
    `insert into textbook_pages
       (edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text,
        layout, ocr_used, ocr_confidence, content_hash)
     values ($1,$2,$3,1,'Nội dung migration đủ dài.','Nội dung migration đủ dài.',$4::jsonb,false,null,$5)`,
    [editionId, fileId, ingestionRunId, JSON.stringify({ coordinateSpace: { width: 100, height: 100 } }), pageHash],
  );
  const fingerprint = (await client.query<{ value: string }>(
    "select private.textbook_ai_preparation_source_fingerprint($1,$2) as value",
    [fileId, ingestionRunId],
  )).rows[0]!.value;
  const run = await client.query<{ id: string }>(
    `insert into textbook_ai_preparation_runs
       (edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint)
     values ($1,$2,$3,'sgk-ai-prep-v1',$4) returning id`,
    [editionId, fileId, ingestionRunId, fingerprint],
  );
  const preparationRunId = run.rows[0]!.id;
  await client.query(
    `insert into textbook_ai_preparation_jobs (preparation_run_id, job_id, payload)
     values ($1::uuid,$2,jsonb_build_object('preparationRunId',($1::uuid)::text,'preparationVersion','sgk-ai-prep-v1'))`,
    [preparationRunId, `prepare:${preparationRunId}:sgk-ai-prep-v1`],
  );
  const page = (await client.query<{
    id: string;
    contentHash: string;
    rawText: string;
  }>(
    `select id, content_hash as "contentHash", raw_text as "rawText"
       from textbook_pages where ingestion_run_id = $1`,
    [ingestionRunId],
  )).rows[0]!;
  return { editionId, fileId, ingestionRunId, preparationRunId, page };
}

async function expectedLedger(): Promise<Array<{ filename: string; checksum: string }>> {
  const filenames = (await readdir(migrationsDirectory))
    .filter((filename) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(filename))
    .sort();
  expect(filenames.at(-1)).toBe("0106_admin_account_role_management.sql");
  return Promise.all(filenames.map(async (filename) => {
    const sql = await readFile(join(migrationsDirectory, filename), "utf8");
    return { filename, checksum: createHash("sha256").update(sql).digest("hex") };
  }));
}

async function dropDatabase(name: string): Promise<void> {
  const admin = new pg.Client({ connectionString: privilegedMigrationUrl(adminUrl) });
  await admin.connect();
  try {
    await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()", [name]);
    await admin.query(`drop database if exists ${quoteIdentifier(name)}`);
  } finally {
    await admin.end();
    databases.delete(name);
  }
}

beforeAll(() => {
  assertLocalPostgresTarget(adminUrl);
});

afterAll(async () => {
  for (const database of [...databases]) await dropDatabase(database);
});

describe.each([
  { through: 3 as const, baseline: "0003_save_working_content.sql" },
  { through: 4 as const, baseline: "0004_library_derivatives.sql" },
])("populated migration upgrade from 0001-$through", ({ through, baseline }) => {
  it("baselines verified legacy state, preserves rows, and applies only pending migrations", async () => {
    const fixture = await createDatabase();
    try {
      await applyLegacyPrefix(fixture.client, through);
      const ownerId = crypto.randomUUID();
      const organizationId = crypto.randomUUID();
      const lessonPlanId = crypto.randomUUID();
      const lessonVersionId = crypto.randomUUID();
      await fixture.client.query("insert into auth.users (id) values ($1)", [ownerId]);
      await fixture.client.query("insert into organizations (id, name) values ($1, 'preserved upgrade row')", [organizationId]);
      await fixture.client.query(
        "insert into organization_members (organization_id, user_id, role) values ($1, $2, 'owner')",
        [organizationId, ownerId],
      );
      await fixture.client.query(
        `insert into lesson_plans
           (id, organization_id, owner_user_id, title, grade_id, subject_id,
            education_level_code, duration_minutes)
         values ($1, $2, $3, 'Preserved lesson', 3,
                 '11111111-1111-1111-1111-111111111111', 'primary', 45)`,
        [lessonPlanId, organizationId, ownerId],
      );
      await fixture.client.query(
        `insert into lesson_plan_versions (id, lesson_plan_id, version_number, content)
         values ($1, $2, 1, '{"preserved":true}'::jsonb)`,
        [lessonVersionId, lessonPlanId],
      );
      await fixture.client.query("update lesson_plans set current_version_id = $2 where id = $1", [lessonPlanId, lessonVersionId]);
      if (through === 4) {
        await fixture.client.query(
          `insert into lesson_templates
             (organization_id, owner_user_id, name, grade_id, subject_id,
              education_level_code, duration_minutes)
           values ($1, $2, 'Preserved template', 3,
                   '11111111-1111-1111-1111-111111111111', 'primary', 45)`,
          [organizationId, ownerId],
        );
      }
      const helperOids = await fixture.client.query<{ memberOid: number; roleOid: number }>(
        `select 'public.is_org_member(uuid)'::regprocedure::oid as "memberOid",
                'public.has_org_role(uuid,public.org_role[])'::regprocedure::oid as "roleOid"`,
      );
      await fixture.client.end();

      const url = new URL(adminUrl);
      url.pathname = `/${fixture.name}`;
      const result = await applyPendingMigrations({
        connectionString: privilegedMigrationUrl(url),
        migrationsDirectory,
        baselineThrough: baseline,
      });

      expect(result.baselined).toHaveLength(through);
      expect(result.applied[0]).toBe(through === 3 ? "0004_library_derivatives.sql" : "0005_textbook_catalog_ingestion.sql");
      expect(result.seeded).toBe(false);

      const verify = new pg.Client({ connectionString: url.toString() });
      await verify.connect();
      try {
        await expect(verify.query("select name from organizations where id = $1", [organizationId]))
          .resolves.toMatchObject({ rows: [{ name: "preserved upgrade row" }] });
        await expect(verify.query("select content from lesson_plan_versions where id = $1", [lessonVersionId]))
          .resolves.toMatchObject({ rows: [{ content: { preserved: true } }] });
        if (through === 4) {
          await expect(verify.query("select name from lesson_templates where organization_id = $1", [organizationId]))
            .resolves.toMatchObject({ rows: [{ name: "Preserved template" }] });
        }
        const ledger = await verify.query<{ filename: string; checksum: string }>(
          "select filename, checksum from app_migrations.schema_migrations order by filename",
        );
        expect(ledger.rows).toEqual(await expectedLedger());
        expect(await verify.query("select count(*)::int as count from grades"))
          .toMatchObject({ rows: [{ count: 12 }] });
        expect(await verify.query(
          `select 'private.is_org_member(uuid)'::regprocedure::oid as "memberOid",
                  'private.has_org_role(uuid,public.org_role[])'::regprocedure::oid as "roleOid",
                  to_regprocedure('public.is_org_member(uuid)') as "publicMember",
                  to_regprocedure('public.has_org_role(uuid,public.org_role[])') as "publicRole"`,
        )).toMatchObject({
          rows: [{
            memberOid: helperOids.rows[0]!.memberOid,
            roleOid: helperOids.rows[0]!.roleOid,
            publicMember: null,
            publicRole: null,
          }],
        });
        expect(await verify.query(
          `select indexname, indexdef
             from pg_indexes
            where schemaname = 'public'
              and indexname in ('textbook_assets_reviewer_idx', 'textbook_assets_reviewer_user_fk_idx')
            order by indexname`,
        )).toMatchObject({
          rows: [
            {
              indexname: "textbook_assets_reviewer_idx",
              indexdef: expect.stringMatching(/where \(reviewed_by_user_id is not null\)$/iu),
            },
            {
              indexname: "textbook_assets_reviewer_user_fk_idx",
              indexdef: expect.not.stringMatching(/ where /iu),
            },
          ],
        });
      } finally {
        await verify.end();
      }

      const replay = await applyPendingMigrations({
        connectionString: privilegedMigrationUrl(url),
        migrationsDirectory,
        baselineThrough: baseline,
      });
      expect(replay).toMatchObject({ applied: [], baselined: [], seeded: false });
    } finally {
      await fixture.client.end().catch(() => undefined);
      await dropDatabase(fixture.name);
    }
  }, 30_000);
});

it("applies the full migration chain with service-role-only content-free catalog verifiers", async () => {
  const fixture = await createDatabase();
  try {
    await applyMigrationFilesThrough(fixture.client, "9999_latest.sql");
    const metadata = await fixture.client.query(
      `select procedure.proname as name, procedure.prosecdef as security_definer,
              procedure.provolatile as volatility, procedure.proconfig as config
         from pg_proc procedure
         join pg_namespace namespace on namespace.oid=procedure.pronamespace
        where namespace.nspname='public' and procedure.proname = any($1::text[])
        order by procedure.proname`,
      [[
        "list_valid_textbook_human_grounding_packages",
        "list_valid_textbook_system_grounding_packages",
        "verify_textbook_human_grounding_package",
      ]],
    );
    expect(metadata.rows).toEqual([
      { name: "list_valid_textbook_human_grounding_packages", security_definer: false, volatility: "s", config: ["search_path=\"\""] },
      { name: "list_valid_textbook_system_grounding_packages", security_definer: false, volatility: "s", config: ["search_path=\"\""] },
      { name: "verify_textbook_human_grounding_package", security_definer: false, volatility: "s", config: ["search_path=\"\""] },
    ]);
    const privileges = await fixture.client.query(
      `select role_name, signature,
              has_function_privilege(role_name, signature, 'execute') as can_execute
         from unnest(array['public','anon','authenticated','service_role']) role_name
         cross join unnest($1::text[]) signature
        order by signature, role_name`,
      [[
        "public.list_valid_textbook_human_grounding_packages(uuid[])",
        "public.list_valid_textbook_system_grounding_packages(uuid[])",
        "public.verify_textbook_human_grounding_package(uuid)",
      ]],
    );
    expect(privileges.rows.filter((row) => row.role_name === "service_role").every((row) => row.can_execute)).toBe(true);
    expect(privileges.rows.filter((row) => row.role_name !== "service_role").every((row) => !row.can_execute)).toBe(true);
  } finally {
    await fixture.client.end().catch(() => undefined);
    await dropDatabase(fixture.name);
  }
});

it("fails closed when a populated legacy database is not explicitly baselined", async () => {
  const fixture = await createDatabase();
  try {
    await applyLegacyPrefix(fixture.client, 3);
    await fixture.client.end();
    const url = new URL(adminUrl);
    url.pathname = `/${fixture.name}`;
    await expect(applyPendingMigrations({
      connectionString: privilegedMigrationUrl(url),
      migrationsDirectory,
    })).rejects.toThrow(/baseline-through/iu);
  } finally {
    await fixture.client.end().catch(() => undefined);
    await dropDatabase(fixture.name);
  }
}, 30_000);

it("keeps migration-first v1 producers compatible, preserves completed v1 chunks, and creates a new revision after mutation", async () => {
  const fixture = await createDatabase();
  try {
    await applyMigrationFilesThrough(fixture.client, "0042_textbook_ai_preparation.sql");
    const drainable = await createAiPreparationMigrationFixture(fixture.client, crypto.randomUUID().replaceAll("-", ""));
    const preserved = await createAiPreparationMigrationFixture(fixture.client, crypto.randomUUID().replaceAll("-", ""));
    await fixture.client.query(
      `update textbook_ai_preparation_runs
          set status = 'processing', attempt_count = 1, lease_token = gen_random_uuid(),
              lease_expires_at = clock_timestamp() + interval '1 minute'
        where id = $1`,
      [preserved.preparationRunId],
    );
    await fixture.client.query(
      `insert into textbook_ai_preparation_runs
         (edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint)
       select edition_id, file_id, ingestion_run_id, 'sgk-ai-prep-v1-legacy', source_fingerprint
         from textbook_ai_preparation_runs where id = $1`,
      [drainable.preparationRunId],
    );
    const preservedChunkId = crypto.randomUUID();
    await fixture.client.query(
      `insert into textbook_ai_prepared_chunks
         (id, preparation_run_id, chunk_index, source_page_id, source_page_content_hash,
          pdf_page_number, source_char_start, source_char_end, source_text, content,
          normalized_content, content_hash, token_count, quality_status, quality_reasons,
          retrieval_eligible)
       values ($1,$2,0,$3,$4,1,0,$5,$6,$6,$6,$7,8,'needs_review',
               array['low_ocr_confidence','very_short_text'],true)`,
      [preservedChunkId, preserved.preparationRunId, preserved.page.id, preserved.page.contentHash,
        preserved.page.rawText.length, preserved.page.rawText,
        createHash("sha256").update(preserved.page.rawText).digest("hex")],
    );
    await fixture.client.query(
      `update textbook_ai_preparation_runs
          set status = 'completed', lease_token = null, lease_expires_at = null
        where id = $1`,
      [preserved.preparationRunId],
    );

    await applyMigrationFilesBetween(
      fixture.client,
      "0042_textbook_ai_preparation.sql",
      "0052_textbook_ai_preparation_source_fence.sql",
    );
    expect((await fixture.client.query(
      `select retrieval_eligible as "retrievalEligible"
         from textbook_ai_prepared_chunks where id = $1`,
      [preservedChunkId],
    )).rows[0]).toEqual({ retrievalEligible: false });

    const fullQualityV2Run = (await fixture.client.query<{ id: string }>(
      `insert into textbook_ai_preparation_runs
         (edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint)
       values ($1,$2,$3,'sgk-ai-prep-v1',
         private.textbook_ai_preparation_source_fingerprint($2,$3))
       returning id`,
      [drainable.editionId, drainable.fileId, drainable.ingestionRunId],
    )).rows[0]!.id;

    const compatibilityMigration = await readFile(
      join(migrationsDirectory, "0053_textbook_ai_preparation_file_fence.sql"),
      "utf8",
    );
    await fixture.client.query(compatibilityMigration);
    await expect(fixture.client.query(compatibilityMigration)).resolves.toBeDefined();
    expect((await fixture.client.query(
      `select count(*)::int as count
         from textbook_ai_preparation_runs
        where ingestion_run_id = $1 and source_fingerprint = (
          select source_fingerprint from textbook_ai_preparation_runs where id = $2
        ) and source_revision is null`,
      [drainable.ingestionRunId, drainable.preparationRunId],
    )).rows[0]).toEqual({ count: 2 });
    expect((await fixture.client.query(
      `select run.status as "runStatus", run.error_code as "runError", job.status as "jobStatus",
              run.source_revision as "sourceRevision",
              private.textbook_ai_preparation_source_fingerprint_matches(
                run.file_id, run.ingestion_run_id, run.normalization_version, run.source_fingerprint
              ) as "sourceMatches"
         from textbook_ai_preparation_runs run
         join textbook_ai_preparation_jobs job on job.preparation_run_id = run.id
        where run.id = $1`,
      [drainable.preparationRunId],
    )).rows[0]).toEqual({
      runStatus: "queued",
      runError: null,
      jobStatus: "pending",
      sourceRevision: null,
      sourceMatches: true,
    });
    expect((await fixture.client.query(
      `select run.source_revision as "sourceRevision",
              private.textbook_ai_preparation_source_fingerprint_matches(
                run.file_id, run.ingestion_run_id, run.normalization_version, run.source_fingerprint
              ) as "sourceMatches",
              run.source_fingerprint = private.textbook_ai_preparation_v2_source_fingerprint(
                run.file_id, run.ingestion_run_id
              ) as "exactV2"
         from textbook_ai_preparation_runs run where run.id = $1`,
      [fullQualityV2Run],
    )).rows[0]).toEqual({ sourceRevision: null, sourceMatches: true, exactV2: true });
    expect((await fixture.client.query(
      `select run.status as "runStatus", job.status as "jobStatus", chunk.id as "chunkId",
              chunk.content_hash as "contentHash"
         from textbook_ai_preparation_runs run
         join textbook_ai_preparation_jobs job on job.preparation_run_id = run.id
         join textbook_ai_prepared_chunks chunk on chunk.preparation_run_id = run.id
        where run.id = $1`,
      [preserved.preparationRunId],
    )).rows[0]).toEqual({
      runStatus: "completed",
      jobStatus: "cancelled",
      chunkId: preservedChunkId,
      contentHash: createHash("sha256").update(preserved.page.rawText).digest("hex"),
    });

    // Simulate an old v1 producer after migration-first deployment. It uses
    // the current two-argument fingerprint but the v1 durable payload.
    const oldProducer = await createAiPreparationMigrationFixture(
      fixture.client,
      crypto.randomUUID().replaceAll("-", ""),
    );
    expect((await fixture.client.query(
      `select run.normalization_version as version, job.payload ->> 'preparationVersion' as "payloadVersion"
         from textbook_ai_preparation_runs run
         join textbook_ai_preparation_jobs job on job.preparation_run_id = run.id
        where run.id = $1`,
      [oldProducer.preparationRunId],
    )).rows[0]).toEqual({ version: "sgk-ai-prep-v1", payloadVersion: "sgk-ai-prep-v1" });
    expect((await fixture.client.query(
      "select source_revision as revision from textbook_ai_preparation_runs where id = $1",
      [oldProducer.preparationRunId],
    )).rows[0]).toEqual({ revision: null });

    // Simulate the migration-first race: an already-running old worker uses
    // its retained direct chunk grants and completes after 0053 commits but
    // before the new reconciler starts.
    const oldProducerChunkId = crypto.randomUUID();
    await fixture.client.query(
      `update textbook_ai_preparation_runs
          set status = 'processing', attempt_count = 1, lease_token = gen_random_uuid(),
              lease_expires_at = clock_timestamp() + interval '1 minute'
        where id = $1`,
      [oldProducer.preparationRunId],
    );
    await fixture.client.query(
      `insert into textbook_ai_prepared_chunks
         (id, preparation_run_id, chunk_index, source_page_id, source_page_content_hash,
          pdf_page_number, source_char_start, source_char_end, source_text, content,
          normalized_content, content_hash, token_count, quality_status, quality_reasons,
          retrieval_eligible)
       values ($1,$2,0,$3,$4,1,0,$5,$6,$6,$6,$7,8,'clean','{}',true)`,
      [oldProducerChunkId, oldProducer.preparationRunId, oldProducer.page.id,
        oldProducer.page.contentHash, oldProducer.page.rawText.length, oldProducer.page.rawText,
        createHash("sha256").update(oldProducer.page.rawText).digest("hex")],
    );
    await fixture.client.query(
      `update textbook_ai_preparation_runs
          set status = 'completed', lease_token = null, lease_expires_at = null
        where id = $1`,
      [oldProducer.preparationRunId],
    );
    await fixture.client.query(
      `update textbook_ai_preparation_jobs
          set status = 'dispatching', dispatch_attempts = dispatch_attempts + 1,
              lock_token = gen_random_uuid(), locked_until = clock_timestamp() + interval '1 minute'
        where preparation_run_id = $1`,
      [oldProducer.preparationRunId],
    );
    await fixture.client.query(
      `update textbook_ai_preparation_jobs
          set status = 'dispatched', dispatched_at = clock_timestamp(),
              lock_token = null, locked_until = null
        where preparation_run_id = $1`,
      [oldProducer.preparationRunId],
    );

    // Exact migration-first old repository conflict target must remain valid.
    await expect(fixture.client.query(
      `insert into textbook_ai_preparation_runs
         (edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint)
       select edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint
         from textbook_ai_preparation_runs where id = $1
       on conflict (ingestion_run_id, normalization_version, source_fingerprint) do nothing`,
      [oldProducer.preparationRunId],
    )).resolves.toMatchObject({ rowCount: 0 });
    expect((await fixture.client.query<{ oldUnique: boolean; revisionPartial: boolean }>(
      `select exists (
                select 1 from pg_constraint
                 where conrelid = 'textbook_ai_preparation_runs'::regclass
                   and pg_get_constraintdef(oid) like 'UNIQUE (ingestion_run_id, normalization_version, source_fingerprint)%'
              ) as "oldUnique",
              exists (
                select 1 from pg_indexes
                 where schemaname = 'public' and tablename = 'textbook_ai_preparation_runs'
                   and indexdef like '%(ingestion_run_id, normalization_version, source_revision)%WHERE (source_revision IS NOT NULL)%'
              ) as "revisionPartial"`,
    )).rows[0]).toEqual({ oldUnique: true, revisionPartial: true });
    expect((await getTextbookAiPreparationReadiness(fixture.client, { editionIds: [preserved.editionId] }))[0])
      .toMatchObject({ runStatus: null, preparedChunks: 0 });

    expect(TEXTBOOK_AI_PREPARATION_VERSION).toBe("sgk-ai-prep-v1");

    const url = new URL(adminUrl);
    url.pathname = `/${fixture.name}`;
    await expect(reconcileTextbookAiPreparationJobs({
      connectionString: url.toString(),
      dispatch: async () => undefined,
      limit: 10,
    })).resolves.toMatchObject({ dispatched: 3, failed: 0 });
    expect((await fixture.client.query(
      `select run.status as "runStatus", job.status as "jobStatus"
         from textbook_ai_preparation_runs run
         join textbook_ai_preparation_jobs job on job.preparation_run_id = run.id
        where run.id = $1`,
      [drainable.preparationRunId],
    )).rows[0]).toEqual({ runStatus: "failed", jobStatus: "cancelled" });
    const regenerated = await fixture.client.query<{ id: string; revision: string; fingerprint: string; jobStatus: string }>(
      `select run.id, run.source_revision as revision, run.source_fingerprint as fingerprint,
              job.status as "jobStatus"
         from textbook_ai_preparation_runs run
         join textbook_ai_preparation_jobs job on job.preparation_run_id = run.id
        where run.ingestion_run_id = $1 and run.source_revision is not null`,
      [drainable.ingestionRunId],
    );
    expect(regenerated.rows).toHaveLength(1);
    expect(regenerated.rows[0]).toMatchObject({ jobStatus: "dispatched" });
    expect((await fixture.client.query(
      `select run.status as "runStatus", job.status as "jobStatus",
              chunk.id as "chunkId", replacement.status as "replacementStatus",
              replacement_job.status as "replacementJobStatus"
         from textbook_ai_preparation_runs run
         join textbook_ai_preparation_jobs job on job.preparation_run_id = run.id
         join textbook_ai_prepared_chunks chunk on chunk.preparation_run_id = run.id
         join textbook_ai_preparation_runs replacement
           on replacement.ingestion_run_id = run.ingestion_run_id
          and replacement.normalization_version = run.normalization_version
          and replacement.source_revision is not null
         join textbook_ai_preparation_jobs replacement_job
           on replacement_job.preparation_run_id = replacement.id
        where run.id = $1`,
      [oldProducer.preparationRunId],
    )).rows[0]).toEqual({
      runStatus: "completed",
      jobStatus: "cancelled",
      chunkId: oldProducerChunkId,
      replacementStatus: "queued",
      replacementJobStatus: "dispatched",
    });
    expect((await fixture.client.query(
      `select count(*)::int as count
         from textbook_ai_preparation_runs legacy
         join textbook_files file on file.id = legacy.file_id
        where legacy.source_revision is null and legacy.status = 'completed'
          and legacy.normalization_version = $1
          and not exists (
            select 1 from textbook_ai_preparation_runs replacement
             where replacement.ingestion_run_id = legacy.ingestion_run_id
               and replacement.normalization_version = legacy.normalization_version
               and replacement.source_revision = file.ai_source_revision
          )`,
      [TEXTBOOK_AI_PREPARATION_VERSION],
    )).rows[0]).toEqual({ count: 0 });
    await expect(reconcileTextbookAiPreparationJobs({
      connectionString: url.toString(),
      dispatch: async () => undefined,
      limit: 10,
    })).resolves.toEqual({ claimed: 0, dispatched: 0, failed: 0 });

    await fixture.client.query(
      "update textbook_pages set raw_text = raw_text || ' thay đổi' where id = $1",
      [drainable.page.id],
    );
    expect((await fixture.client.query(
      `select run.status as "runStatus", job.status as "jobStatus"
         from textbook_ai_preparation_runs run
         join textbook_ai_preparation_jobs job on job.preparation_run_id = run.id
        where run.id = $1`,
      [drainable.preparationRunId],
    )).rows[0]).toEqual({ runStatus: "failed", jobStatus: "cancelled" });
    await fixture.client.query("begin");
    const refreshed = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [drainable.editionId] });
    await fixture.client.query("commit");
    expect(refreshed).toMatchObject({ created: 1, resumed: 0 });
    expect(refreshed.runs[0]?.preparationRunId).not.toBe(regenerated.rows[0]!.id);
  } finally {
    await fixture.client.end().catch(() => undefined);
    await dropDatabase(fixture.name);
  }
}, 60_000);

it("rejects an accidental 0003 baseline against a populated 0004 schema before creating a ledger", async () => {
  const fixture = await createDatabase();
  try {
    await applyLegacyPrefix(fixture.client, 4);
    await fixture.client.end();
    const url = new URL(adminUrl);
    url.pathname = `/${fixture.name}`;
    await expect(applyPendingMigrations({
      connectionString: url.toString(),
      migrationsDirectory,
      baselineThrough: "0003_save_working_content.sql",
    })).rejects.toThrow(/ahead of requested baseline/iu);
    const verify = new pg.Client({ connectionString: url.toString() });
    await verify.connect();
    try {
      expect(await verify.query("select to_regclass('app_migrations.schema_migrations') as ledger"))
        .toMatchObject({ rows: [{ ledger: null }] });
    } finally {
      await verify.end();
    }
  } finally {
    await fixture.client.end().catch(() => undefined);
    await dropDatabase(fixture.name);
  }
}, 30_000);

it("rejects a gapped ledger and checksum drift instead of replaying history", async () => {
  const fixture = await createDatabase();
  try {
    await fixture.client.end();
    const url = new URL(adminUrl);
    url.pathname = `/${fixture.name}`;
    await applyPendingMigrations({ connectionString: privilegedMigrationUrl(url), migrationsDirectory });

    const mutate = new pg.Client({ connectionString: privilegedMigrationUrl(url) });
    await mutate.connect();
    await mutate.query("delete from app_migrations.schema_migrations where filename = '0002_rls.sql'");
    await mutate.end();
    await expect(applyPendingMigrations({ connectionString: privilegedMigrationUrl(url), migrationsDirectory }))
      .rejects.toThrow(/contiguous prefix/iu);

    const restore = new pg.Client({ connectionString: privilegedMigrationUrl(url) });
    await restore.connect();
    const expected = await expectedLedger();
    await restore.query(
      "insert into app_migrations.schema_migrations (filename, checksum) values ('0002_rls.sql', $1)",
      [expected.find((row) => row.filename === "0002_rls.sql")!.checksum],
    );
    await restore.query("update app_migrations.schema_migrations set checksum = repeat('0', 64) where filename = '0003_save_working_content.sql'");
    await restore.end();
    await expect(applyPendingMigrations({ connectionString: privilegedMigrationUrl(url), migrationsDirectory }))
      .rejects.toThrow(/checksum mismatch/iu);
  } finally {
    await dropDatabase(fixture.name);
  }
}, 30_000);

it("fails fast when another migration runner holds the advisory lock", async () => {
  const fixture = await createDatabase();
  const lock = fixture.client;
  try {
    await lock.query("select pg_advisory_lock(hashtext('1giaovien'), hashtext('schema-migrations'))");
    const url = new URL(adminUrl);
    url.pathname = `/${fixture.name}`;
    const attempt = applyPendingMigrations({ connectionString: privilegedMigrationUrl(url), migrationsDirectory });
    const release = setTimeout(() => {
      void lock.query("select pg_advisory_unlock(hashtext('1giaovien'), hashtext('schema-migrations'))");
    }, 250);
    await expect(attempt).rejects.toThrow(/another migration runner/iu);
    clearTimeout(release);
  } finally {
    await lock.query("select pg_advisory_unlock(hashtext('1giaovien'), hashtext('schema-migrations'))").catch(() => undefined);
    await lock.end().catch(() => undefined);
    await dropDatabase(fixture.name);
  }
}, 30_000);

it("runs seed only with explicit opt-in", async () => {
  const fixture = await createDatabase();
  try {
    await fixture.client.end();
    const url = new URL(adminUrl);
    url.pathname = `/${fixture.name}`;
    const result = await applyPendingMigrations({
      connectionString: privilegedMigrationUrl(url),
      migrationsDirectory,
      includeSeed: true,
      seedPath,
    });
    expect(result.seeded).toBe(true);
    const verify = new pg.Client({ connectionString: url.toString() });
    await verify.connect();
    try {
      expect(await verify.query("select count(*)::int as count from grades"))
        .toMatchObject({ rows: [{ count: 12 }] });
    } finally {
      await verify.end();
    }
  } finally {
    await dropDatabase(fixture.name);
  }
}, 30_000);
