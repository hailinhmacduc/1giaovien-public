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

let databaseName: string;
let pool: pg.Pool;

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
  databaseName = `lesson_rewrite_lifecycle_${crypto.randomUUID().replaceAll("-", "")}`;
  try {
    await admin.query(`create database ${quoteIdentifier(databaseName)}`);
  } finally {
    await admin.end();
  }

  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  const setup = new pg.Client({ connectionString: url.toString() });
  await setup.connect();
  await setup.query(`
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
      await setup.query(sql);
    }
  }
  await setup.end();
  pool = new pg.Pool({ connectionString: url.toString(), max: 8, allowExitOnIdle: true });
}

async function dropDisposableDatabase(): Promise<void> {
  await pool?.end().catch(() => undefined);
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

interface RewriteFixture {
  organizationId: string;
  userId: string;
  lessonPlanId: string;
  baseVersionId: string;
  runId: string;
  expectedRevision: number;
  sourceSnapshot: Record<string, unknown>;
  idempotencyKey: string;
  requestHash: string;
  instruction: string;
  subscriptionId: string;
  periodId: string;
}

interface LegacyGenerationFixture {
  runId: string;
  lessonPlanId: string;
  userId: string;
  idempotencyKey: string;
}

async function seedRewriteFixture(suffix: string, options: { atomicReservation?: boolean } = {}): Promise<RewriteFixture> {
  const organizationId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const lessonPlanId = crypto.randomUUID();
  const baseVersionId = crypto.randomUUID();
  const subscriptionId = crypto.randomUUID();
  const periodId = crypto.randomUUID();
  const sourceSnapshot = {
    sourceIds: [`source-${suffix}`],
    nested: { exact: true, marker: suffix },
  };
  const idempotencyKey = `rewrite:${lessonPlanId}:${crypto.randomUUID()}`;
  const quotaKey = idempotencyKey.replace(/^rewrite:/u, "lesson-rewrite:");
  const requestHash = suffix.padEnd(64, "a").slice(0, 64).replace(/[^0-9a-f]/gu, "a");
  const instruction = `Viết lại ${suffix}`;

  await pool.query("insert into auth.users (id) values ($1)", [userId]);
  await pool.query("insert into public.organizations (id, name) values ($1, $2)", [organizationId, `Rewrite ${suffix}`]);
  await pool.query(
    "insert into public.organization_members (organization_id, user_id, role) values ($1, $2, 'teacher')",
    [organizationId, userId],
  );
  const subject = await pool.query<{ id: string }>(
    `insert into public.subjects (name_vi, slug)
     values ($1, $2) returning id`,
    [`Môn ${suffix}`, `rewrite-${suffix}-${crypto.randomUUID()}`],
  );
  await pool.query(
    `insert into public.education_levels (code, name_vi)
     values ('primary', 'Tiểu học') on conflict (code) do nothing`,
  );
  await pool.query(
    `insert into public.grades (id, education_level_code, name_vi)
     values (1, 'primary', 'Lớp 1') on conflict (id) do nothing`,
  );
  await pool.query(
    `insert into public.lesson_plans (
       id, organization_id, owner_user_id, title, grade_id, subject_id,
       education_level_code, duration_minutes, status, working_content,
       working_schema_version, working_revision
     ) values ($1,$2,$3,$4,1,$5,'primary',45,'ready',$6::jsonb,'lesson-plan-v2',7)`,
    [lessonPlanId, organizationId, userId, `Bài ${suffix}`, subject.rows[0]!.id, JSON.stringify({ title: `Bài ${suffix}`, body: "base" })],
  );
  await pool.query(
    `insert into public.lesson_plan_versions (
       id, lesson_plan_id, version_number, content, source_snapshot
     ) values ($1,$2,1,$3::jsonb,$4::jsonb)`,
    [baseVersionId, lessonPlanId, JSON.stringify({ title: `Bài ${suffix}`, body: "base" }), JSON.stringify(sourceSnapshot)],
  );
  await pool.query("update public.lesson_plans set current_version_id = $2 where id = $1", [lessonPlanId, baseVersionId]);

  const billing = await pool.query<{ plan_id: string; price_id: string }>(
    `select plan.id as plan_id, price.id as price_id
       from public.billing_plans plan
       join public.billing_prices price on price.plan_id = plan.id
      where plan.key = 'LITE' and price.billing_cycle = 'MONTHLY'`,
  );
  await pool.query(
    `insert into public.subscriptions (
       id, owner_user_id, team_id, plan_id, price_id, billing_cycle, status,
       current_period_start, current_period_end
     ) values ($1,$2,$3,$4,$5,'MONTHLY','ACTIVE',date_trunc('month', now()),date_trunc('month', now()) + interval '1 month')`,
    [subscriptionId, userId, organizationId, billing.rows[0]!.plan_id, billing.rows[0]!.price_id],
  );
  await pool.query(
    `insert into public.subscription_periods (id, subscription_id, period_start, period_end)
     values ($1,$2,date_trunc('month', now()),date_trunc('month', now()) + interval '1 month')`,
    [periodId, subscriptionId],
  );
  await pool.query(
    `insert into public.quota_buckets (
       subscription_period_id, meter_key, limit_units, used_units, scope, user_id
     ) values ($1,'lesson_plan_ai',10,$3,'USER',$2)`,
    [periodId, userId, options.atomicReservation ? 0 : 1],
  );
  if (!options.atomicReservation) {
    await pool.query(
      `insert into public.quota_events (
         subscription_id, period_id, user_id, meter_key, units, event_type,
         resource_id, idempotency_key
       ) values ($1,$2,$3,'lesson_plan_ai',1,'CONSUME',$4,$5)`,
      [subscriptionId, periodId, userId, lessonPlanId, quotaKey],
    );
  }

  const created = await pool.query<{ result: { ok: boolean; runId: string } }>(
    options.atomicReservation
      ? `select public.reserve_lesson_rewrite_run($1,$2,$3,$4,$5,7,$6,$7,$8) as result`
      : `select public.create_lesson_rewrite_run($1,$2,$3,$4,$5,7,$6,$7) as result`,
    options.atomicReservation
      ? [organizationId, userId, lessonPlanId, idempotencyKey, baseVersionId, requestHash, instruction, subscriptionId]
      : [organizationId, userId, lessonPlanId, idempotencyKey, baseVersionId, requestHash, instruction],
  );
  expect(created.rows[0]!.result.ok).toBe(true);

  return {
    organizationId,
    userId,
    lessonPlanId,
    baseVersionId,
    runId: created.rows[0]!.result.runId,
    expectedRevision: 7,
    sourceSnapshot,
    idempotencyKey,
    requestHash,
    instruction,
    subscriptionId,
    periodId,
  };
}

async function seedLegacyGenerationFixture(
  suffix: string,
  options: { includeOriginal?: boolean; status?: "queued" | "completed" } = {},
): Promise<LegacyGenerationFixture> {
  const base = await seedRewriteFixture(`legacy-${suffix}`);
  const rewriteQuotaKey = base.idempotencyKey.replace(/^rewrite:/u, "lesson-rewrite:");
  await pool.query("delete from public.generation_runs where id = $1", [base.runId]);
  await pool.query("delete from public.quota_events where idempotency_key = $1", [rewriteQuotaKey]);
  await pool.query(
    "update public.quota_buckets set used_units = 0 where user_id = $1 and meter_key = 'lesson_plan_ai'",
    [base.userId],
  );

  const idempotencyKey = `legacy-${crypto.randomUUID()}`;
  const run = await pool.query<{ id: string }>(
    `insert into public.generation_runs (
       organization_id, lesson_plan_id, user_id, run_type, status, stage, idempotency_key
     ) values ($1,$2,$3,'lesson_generate',$4,$4,$5)
     returning id`,
    [base.organizationId, base.lessonPlanId, base.userId, options.status ?? "queued", idempotencyKey],
  );

  if (options.includeOriginal !== false) {
    const billing = await pool.query<{ subscription_id: string; period_id: string }>(
      `select subscription.id as subscription_id, period.id as period_id
         from public.subscriptions subscription
         join public.subscription_periods period on period.subscription_id = subscription.id
        where subscription.team_id = $1`,
      [base.organizationId],
    );
    await pool.query(
      `insert into public.quota_events (
         subscription_id, period_id, user_id, meter_key, units, event_type,
         resource_id, idempotency_key
       ) values ($1,$2,$3,'lesson_plan_ai',1,'CONSUME',$4,$5)`,
      [
        billing.rows[0]!.subscription_id,
        billing.rows[0]!.period_id,
        base.userId,
        base.lessonPlanId,
        `lesson:${base.lessonPlanId}:${idempotencyKey}`,
      ],
    );
    await pool.query(
      "update public.quota_buckets set used_units = 1 where user_id = $1 and meter_key = 'lesson_plan_ai'",
      [base.userId],
    );
  }

  return {
    runId: run.rows[0]!.id,
    lessonPlanId: base.lessonPlanId,
    userId: base.userId,
    idempotencyKey,
  };
}

async function commitRewrite(fixture: RewriteFixture, content: Record<string, unknown>) {
  return (await pool.query<{ result: Record<string, unknown> }>(
    `select public.commit_lesson_rewrite($1,$2,$3,$4,$5,$6::jsonb,'lesson-plan-v2') as result`,
    [
      fixture.runId,
      fixture.lessonPlanId,
      fixture.organizationId,
      fixture.userId,
      fixture.expectedRevision,
      JSON.stringify(content),
    ],
  )).rows[0]!.result;
}

async function quotaState(fixture: { userId: string }) {
  return (await pool.query<{ used: number; refunds: number }>(
    `select bucket.used_units::int as used,
            count(event.id) filter (where event.event_type = 'REFUND')::int as refunds
       from public.quota_buckets bucket
       left join public.quota_events event on event.period_id = bucket.subscription_period_id
        and event.meter_key = bucket.meter_key and event.user_id = $1
      where bucket.user_id = $1 and bucket.meter_key = 'lesson_plan_ai'
      group by bucket.used_units`,
    [fixture.userId],
  )).rows[0]!;
}

async function terminalState(fixture: RewriteFixture) {
  return (await pool.query<{
    error_code: string;
    instruction: string | null;
    status: string;
    terminal_at: Date | null;
  }>(
    `select run.status, run.error_code, request.instruction, request.terminal_at
       from public.generation_runs run
       join public.lesson_rewrite_requests request on request.generation_run_id = run.id
      where run.id = $1`,
    [fixture.runId],
  )).rows[0]!;
}

beforeAll(createDisposableDatabase, 90_000);
afterAll(dropDisposableDatabase, 30_000);

describe("lesson AI rewrite persistence", () => {
  it("atomically creates one run and one quota consume across an exact replay", async () => {
    const fixture = await seedRewriteFixture("atomic-reserve", { atomicReservation: true });
    const replay = (await pool.query<{ result: Record<string, unknown> }>(
      `select public.reserve_lesson_rewrite_run($1,$2,$3,$4,$5,$6,$7,$8,$9) as result`,
      [
        fixture.organizationId,
        fixture.userId,
        fixture.lessonPlanId,
        fixture.idempotencyKey,
        fixture.baseVersionId,
        fixture.expectedRevision,
        fixture.requestHash,
        fixture.instruction,
        fixture.subscriptionId,
      ],
    )).rows[0]!.result;

    expect(replay).toMatchObject({ ok: true, duplicate: true, runId: fixture.runId });
    expect(await quotaState(fixture)).toEqual({ used: 1, refunds: 0 });
    const exact = await pool.query<{ runs: number; consumes: number }>(
      `select
         (select count(*)::int from public.generation_runs where idempotency_key = $1) as runs,
         (select count(*)::int from public.quota_events where idempotency_key = $2 and event_type = 'CONSUME') as consumes`,
      [fixture.idempotencyKey, fixture.idempotencyKey.replace(/^rewrite:/u, "lesson-rewrite:")],
    );
    expect(exact.rows[0]).toEqual({ runs: 1, consumes: 1 });
  });

  it("rolls the new run back when the atomic quota reservation fails", async () => {
    const fixture = await seedRewriteFixture("atomic-rollback", { atomicReservation: true });
    await pool.query(
      "update public.quota_buckets set limit_units = used_units where subscription_period_id = $1 and meter_key = 'lesson_plan_ai'",
      [fixture.periodId],
    );
    const actionKey = `rewrite:${fixture.lessonPlanId}:${crypto.randomUUID()}`;
    const quotaKey = actionKey.replace(/^rewrite:/u, "lesson-rewrite:");

    await expect(pool.query(
      `select public.reserve_lesson_rewrite_run($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        fixture.organizationId,
        fixture.userId,
        fixture.lessonPlanId,
        actionKey,
        fixture.baseVersionId,
        fixture.expectedRevision,
        "b".repeat(64),
        "Yêu cầu vượt quota",
        fixture.subscriptionId,
      ],
    )).rejects.toMatchObject({ message: expect.stringContaining("QUOTA_EXHAUSTED") });

    const exact = await pool.query<{ runs: number; consumes: number; used: number }>(
      `select
         (select count(*)::int from public.generation_runs where idempotency_key = $1) as runs,
         (select count(*)::int from public.quota_events where idempotency_key = $2) as consumes,
         (select used_units::int from public.quota_buckets where subscription_period_id = $3 and meter_key = 'lesson_plan_ai') as used`,
      [actionKey, quotaKey, fixture.periodId],
    );
    expect(exact.rows[0]).toEqual({ runs: 0, consumes: 0, used: 1 });
  });

  it("returns one exact run for idempotent create replay and rejects a changed request", async () => {
    const fixture = await seedRewriteFixture("create-replay");
    const replay = (await pool.query<{ result: Record<string, unknown> }>(
      `select public.create_lesson_rewrite_run($1,$2,$3,$4,$5,$6,$7,$8) as result`,
      [
        fixture.organizationId,
        fixture.userId,
        fixture.lessonPlanId,
        fixture.idempotencyKey,
        fixture.baseVersionId,
        fixture.expectedRevision,
        fixture.requestHash,
        fixture.instruction,
      ],
    )).rows[0]!.result;
    expect(replay).toMatchObject({
      ok: true,
      duplicate: true,
      runId: fixture.runId,
      requestHash: fixture.requestHash,
      status: "queued",
    });

    const conflict = (await pool.query<{ result: Record<string, unknown> }>(
      `select public.create_lesson_rewrite_run($1,$2,$3,$4,$5,$6,$7,$8) as result`,
      [
        fixture.organizationId,
        fixture.userId,
        fixture.lessonPlanId,
        fixture.idempotencyKey,
        fixture.baseVersionId,
        fixture.expectedRevision,
        "f".repeat(64),
        "Yêu cầu khác",
      ],
    )).rows[0]!.result;
    expect(conflict).toEqual({ ok: false, reason: "IDEMPOTENCY_CONFLICT" });
    expect((await pool.query<{ count: number }>(
      "select count(*)::int as count from public.generation_runs where lesson_plan_id = $1",
      [fixture.lessonPlanId],
    )).rows[0]!.count).toBe(1);

    await pool.query("update public.lesson_plans set working_revision = 8 where id = $1", [fixture.lessonPlanId]);
    const retryAfterLessonMoved = (await pool.query<{ result: Record<string, unknown> }>(
      `select public.create_lesson_rewrite_run($1,$2,$3,$4,$5,$6,$7,$8) as result`,
      [
        fixture.organizationId,
        fixture.userId,
        fixture.lessonPlanId,
        fixture.idempotencyKey,
        fixture.baseVersionId,
        fixture.expectedRevision,
        fixture.requestHash,
        fixture.instruction,
      ],
    )).rows[0]!.result;
    expect(retryAfterLessonMoved).toMatchObject({
      ok: true,
      duplicate: true,
      runId: fixture.runId,
    });
  });

  it("returns only immutable replay fences after a completed rewrite advances the lesson", async () => {
    const fixture = await seedRewriteFixture("replay-lookup");
    await expect(commitRewrite(fixture, { title: "Bài replay", body: "rewritten" })).resolves.toMatchObject({ ok: true });

    const replay = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.get_lesson_rewrite_replay($1,$2,$3,$4) as result",
      [fixture.organizationId, fixture.userId, fixture.lessonPlanId, fixture.idempotencyKey],
    )).rows[0]!.result;

    expect(replay).toEqual({
      ok: true,
      found: true,
      runId: fixture.runId,
      status: "completed",
      baseVersionId: fixture.baseVersionId,
      expectedRevision: fixture.expectedRevision,
      requestHash: fixture.requestHash,
    });
    expect(JSON.stringify(replay)).not.toContain(fixture.instruction);
  });

  it("rejects malformed rewrite idempotency keys and a key for another lesson", async () => {
    const fixture = await seedRewriteFixture("idempotency-format");
    const actionId = crypto.randomUUID();

    for (const idempotencyKey of [
      `rewrite-sensitive-${actionId}`,
      `rewrite:${crypto.randomUUID()}:${actionId}`,
      `rewrite:${fixture.lessonPlanId}:not-a-uuid`,
    ]) {
      const result = (await pool.query<{ result: Record<string, unknown> }>(
        `select public.create_lesson_rewrite_run($1,$2,$3,$4,$5,$6,$7,$8) as result`,
        [
          fixture.organizationId,
          fixture.userId,
          fixture.lessonPlanId,
          idempotencyKey,
          fixture.baseVersionId,
          fixture.expectedRevision,
          fixture.requestHash,
          fixture.instruction,
        ],
      )).rows[0]!.result;
      expect(result).toEqual({ ok: false, reason: "INVALID_REQUEST" });
    }

    expect((await pool.query<{ count: number }>(
      "select count(*)::int as count from public.generation_runs where lesson_plan_id = $1",
      [fixture.lessonPlanId],
    )).rows[0]!.count).toBe(1);
  });

  it("commits one immutable version with the exact frozen source snapshot", async () => {
    const fixture = await seedRewriteFixture("valid");
    const result = await commitRewrite(fixture, { title: "Bài valid", body: "rewritten" });
    expect(result).toMatchObject({ ok: true, duplicate: false, versionNumber: 2, revision: 8 });

    const persisted = await pool.query<{
      version_number: number;
      content: Record<string, unknown>;
      source_snapshot: Record<string, unknown>;
      current_version_id: string;
      working_revision: number;
      status: string;
      instruction: string | null;
      terminal_at: Date | null;
    }>(
      `select version.version_number, version.content, version.source_snapshot,
              lesson.current_version_id, lesson.working_revision, run.status,
              request.instruction, request.terminal_at
         from public.generation_runs run
         join public.lesson_rewrite_requests request on request.generation_run_id = run.id
         join public.lesson_plans lesson on lesson.id = run.lesson_plan_id
         join public.lesson_plan_versions version on version.id = lesson.current_version_id
        where run.id = $1`,
      [fixture.runId],
    );
    expect(persisted.rows[0]).toMatchObject({
      version_number: 2,
      content: { title: "Bài valid", body: "rewritten" },
      source_snapshot: fixture.sourceSnapshot,
      working_revision: 8,
      status: "completed",
      instruction: null,
    });
    expect(persisted.rows[0]!.current_version_id).toBe(result.versionId);
    expect(persisted.rows[0]!.terminal_at).toBeInstanceOf(Date);
    expect(await quotaState(fixture)).toEqual({ used: 1, refunds: 0 });

    await pool.query("update public.lesson_plans set working_revision = 12 where id = $1", [fixture.lessonPlanId]);
    const replay = await commitRewrite(fixture, { title: "Bài valid", body: "ignored replay" });
    expect(replay).toMatchObject({
      ok: true,
      duplicate: true,
      versionId: result.versionId,
      versionNumber: 2,
      revision: 8,
    });
    expect((await pool.query<{ count: number }>(
      "select count(*)::int as count from public.lesson_plan_versions where lesson_plan_id = $1",
      [fixture.lessonPlanId],
    )).rows[0]!.count).toBe(2);
  });

  it("rejects a stale revision without a version and refunds the reservation", async () => {
    const fixture = await seedRewriteFixture("stale");
    await pool.query("update public.lesson_plans set working_revision = 8 where id = $1", [fixture.lessonPlanId]);

    expect(await commitRewrite(fixture, { title: "Bài stale", body: "must not persist" }))
      .toEqual({ ok: false, reason: "REVISION_CONFLICT" });
    expect((await pool.query<{ count: number }>(
      "select count(*)::int as count from public.lesson_plan_versions where lesson_plan_id = $1",
      [fixture.lessonPlanId],
    )).rows[0]!.count).toBe(1);
    expect(await quotaState(fixture)).toEqual({ used: 0, refunds: 1 });
  });

  it("serializes two commits from one revision into one success and one version", async () => {
    const winner = await seedRewriteFixture("race-one");
    const secondRun = await pool.query<{ result: { runId: string } }>(
      `select public.create_lesson_rewrite_run($1,$2,$3,$4,$5,7,$6,$7) as result`,
      [
        winner.organizationId,
        winner.userId,
        winner.lessonPlanId,
        `rewrite:${winner.lessonPlanId}:${crypto.randomUUID()}`,
        winner.baseVersionId,
        "b".repeat(64),
        "Viết lại song song",
      ],
    );
    const second: RewriteFixture = { ...winner, runId: secondRun.rows[0]!.result.runId };
    const period = await pool.query<{ id: string; subscription_id: string }>(
      `select period.id, period.subscription_id
         from public.subscription_periods period
         join public.subscriptions subscription on subscription.id = period.subscription_id
        where subscription.team_id = $1`,
      [winner.organizationId],
    );
    const secondRunRow = await pool.query<{ idempotency_key: string }>(
      "select idempotency_key from public.generation_runs where id = $1",
      [second.runId],
    );
    await pool.query(
      "update public.quota_buckets set used_units = 2 where subscription_period_id = $1 and meter_key = 'lesson_plan_ai'",
      [period.rows[0]!.id],
    );
    await pool.query(
      `insert into public.quota_events (
         subscription_id, period_id, user_id, meter_key, units, event_type, resource_id, idempotency_key
       ) values ($1,$2,$3,'lesson_plan_ai',1,'CONSUME',$4,$5)`,
      [
        period.rows[0]!.subscription_id,
        period.rows[0]!.id,
        winner.userId,
        winner.lessonPlanId,
        secondRunRow.rows[0]!.idempotency_key.replace(/^rewrite:/u, "lesson-rewrite:"),
      ],
    );

    const results = await Promise.all([
      commitRewrite(winner, { title: "Bài race-one", body: "candidate one" }),
      commitRewrite(second, { title: "Bài race-one", body: "candidate two" }),
    ]);
    expect(results.filter((result) => result.ok === true)).toHaveLength(1);
    expect(results.filter((result) => result.reason === "REVISION_CONFLICT")).toHaveLength(1);
    expect((await pool.query<{ count: number }>(
      "select count(*)::int as count from public.lesson_plan_versions where lesson_plan_id = $1",
      [winner.lessonPlanId],
    )).rows[0]!.count).toBe(2);
    expect((await pool.query<{ count: number }>(
      "select count(*)::int as count from public.generation_runs where lesson_plan_id = $1 and status = 'completed'",
      [winner.lessonPlanId],
    )).rows[0]!.count).toBe(1);
  });

  it("terminalizes, refunds, and scrubs immediately when claim finds membership revoked", async () => {
    const fixture = await seedRewriteFixture("claim-member-revoked");
    await pool.query(
      "delete from public.organization_members where organization_id = $1 and user_id = $2",
      [fixture.organizationId, fixture.userId],
    );

    const claim = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.claim_lesson_rewrite_request($1,$2,$3,$4) as result",
      [fixture.runId, fixture.lessonPlanId, fixture.organizationId, fixture.userId],
    )).rows[0]!.result;
    expect(claim).toEqual({ ok: false, reason: "MEMBERSHIP_REQUIRED" });
    expect((await pool.query<{ count: number }>(
      "select count(*)::int as count from public.lesson_plan_versions where lesson_plan_id = $1",
      [fixture.lessonPlanId],
    )).rows[0]!.count).toBe(1);
    expect(await quotaState(fixture)).toEqual({ used: 0, refunds: 1 });
    expect(await terminalState(fixture)).toMatchObject({
      status: "failed",
      error_code: "membership_required",
      instruction: null,
      terminal_at: expect.any(Date),
    });
  });

  it("terminalizes, refunds, and scrubs immediately when claim finds a stale revision", async () => {
    const fixture = await seedRewriteFixture("claim-revision-conflict");
    await pool.query("update public.lesson_plans set working_revision = 8 where id = $1", [fixture.lessonPlanId]);

    const claim = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.claim_lesson_rewrite_request($1,$2,$3,$4) as result",
      [fixture.runId, fixture.lessonPlanId, fixture.organizationId, fixture.userId],
    )).rows[0]!.result;
    expect(claim).toEqual({ ok: false, reason: "REVISION_CONFLICT" });
    expect((await pool.query<{ count: number }>(
      "select count(*)::int as count from public.lesson_plan_versions where lesson_plan_id = $1",
      [fixture.lessonPlanId],
    )).rows[0]!.count).toBe(1);
    expect(await quotaState(fixture)).toEqual({ used: 0, refunds: 1 });
    expect(await terminalState(fixture)).toMatchObject({
      status: "failed",
      error_code: "revision_conflict",
      instruction: null,
      terminal_at: expect.any(Date),
    });
  });

  it("keeps commit membership failure terminal and refunded", async () => {
    const fixture = await seedRewriteFixture("commit-member-revoked");
    await pool.query(
      "delete from public.organization_members where organization_id = $1 and user_id = $2",
      [fixture.organizationId, fixture.userId],
    );

    expect(await commitRewrite(fixture, { title: "Revoked member", body: "must not persist" }))
      .toEqual({ ok: false, reason: "MEMBERSHIP_REQUIRED" });
    expect(await quotaState(fixture)).toEqual({ used: 0, refunds: 1 });
    expect(await terminalState(fixture)).toMatchObject({
      status: "failed",
      error_code: "membership_required",
      instruction: null,
      terminal_at: expect.any(Date),
    });
  });

  it("settles repeated failure once and never refunds a completed run", async () => {
    const failed = await seedRewriteFixture("fail-twice");
    const first = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.fail_lesson_ai_run_and_refund($1,'provider_unavailable') as result",
      [failed.runId],
    )).rows[0]!.result;
    const second = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.fail_lesson_ai_run_and_refund($1,'late_failure') as result",
      [failed.runId],
    )).rows[0]!.result;
    expect(first).toMatchObject({ ok: true, duplicate: false, refunded: 1, used: 0 });
    expect(second).toMatchObject({ ok: true, duplicate: true, refunded: 1 });
    expect(await quotaState(failed)).toEqual({ used: 0, refunds: 1 });
    expect((await pool.query<{ error_code: string }>(
      "select error_code from public.generation_runs where id = $1",
      [failed.runId],
    )).rows[0]!.error_code).toBe("provider_unavailable");

    const completed = await seedRewriteFixture("completed-no-refund");
    await commitRewrite(completed, { title: "Bài completed-no-refund", body: "done" });
    expect((await pool.query<{ result: Record<string, unknown> }>(
      "select public.fail_lesson_ai_run_and_refund($1,'late_failure') as result",
      [completed.runId],
    )).rows[0]!.result).toEqual({ ok: false, reason: "RUN_COMPLETED" });
    expect(await quotaState(completed)).toEqual({ used: 1, refunds: 0 });
  });

  it("keeps the legacy generation refund wrapper successful on its first delivery", async () => {
    const fixture = await seedLegacyGenerationFixture("refund-success");
    const result = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.billing_refund_lesson_generation_quota($1) as result",
      [fixture.runId],
    )).rows[0]!.result;

    expect(result).toEqual({ ok: true, duplicate: false, refunded: 1, used: 0 });
    expect(await quotaState(fixture)).toEqual({ used: 0, refunds: 1 });
  });

  it("keeps the legacy generation refund wrapper idempotent on duplicate delivery", async () => {
    const fixture = await seedLegacyGenerationFixture("refund-duplicate");
    await pool.query("select public.billing_refund_lesson_generation_quota($1)", [fixture.runId]);
    const duplicate = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.billing_refund_lesson_generation_quota($1) as result",
      [fixture.runId],
    )).rows[0]!.result;

    expect(duplicate).toEqual({ ok: true, duplicate: true, refunded: 1 });
    expect(await quotaState(fixture)).toEqual({ used: 0, refunds: 1 });
  });

  it("keeps the legacy generation refund wrapper fail-closed when the original consume is missing", async () => {
    const fixture = await seedLegacyGenerationFixture("refund-missing", { includeOriginal: false });
    const result = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.billing_refund_lesson_generation_quota($1) as result",
      [fixture.runId],
    )).rows[0]!.result;

    expect(result).toEqual({ ok: false, reason: "ORIGINAL_NOT_FOUND" });
    expect(await quotaState(fixture)).toEqual({ used: 0, refunds: 0 });
  });

  it("keeps the legacy generation refund wrapper from refunding a completed run", async () => {
    const fixture = await seedLegacyGenerationFixture("refund-completed", { status: "completed" });
    const result = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.billing_refund_lesson_generation_quota($1) as result",
      [fixture.runId],
    )).rows[0]!.result;

    expect(result).toEqual({ ok: false, reason: "RUN_COMPLETED" });
    expect(await quotaState(fixture)).toEqual({ used: 1, refunds: 0 });
  });

  it.each([
    "revision_conflict",
    "membership_required",
    "invalid_ai_output",
    "invalid_sgk_citation",
    "provider_unavailable",
    "timeout",
    "rate_limited",
    "ai_unavailable",
    "invalid_lesson_rewrite_job",
    "internal_error",
    "cancelled",
  ])("persists the allowed rewrite failure code %s", async (errorCode) => {
    const fixture = await seedRewriteFixture(`allowed-${errorCode}`);
    const result = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.fail_lesson_ai_run_and_refund($1,$2) as result",
      [fixture.runId, errorCode],
    )).rows[0]!.result;

    expect(result).toMatchObject({ ok: true, duplicate: false, refunded: 1, used: 0 });
    expect((await pool.query<{ error_code: string }>(
      "select error_code from public.generation_runs where id = $1",
      [fixture.runId],
    )).rows[0]!.error_code).toBe(errorCode);
  });

  it("maps an unknown failure identifier to internal_error before persistence", async () => {
    const fixture = await seedRewriteFixture("unknown-error-code");
    const sensitiveIdentifier = "tenant:private_identifier-123";
    const result = (await pool.query<{ result: Record<string, unknown> }>(
      "select public.fail_lesson_ai_run_and_refund($1,$2) as result",
      [fixture.runId, sensitiveIdentifier],
    )).rows[0]!.result;

    expect(result).toMatchObject({ ok: true, duplicate: false, refunded: 1, used: 0 });
    expect((await pool.query<{ error_code: string }>(
      "select error_code from public.generation_runs where id = $1",
      [fixture.runId],
    )).rows[0]!.error_code).toBe("internal_error");
  });

  it.each(["create", "claim", "commit"])(
    "holds the membership row against revocation during %s",
    async (operation) => {
      const fixture = await seedRewriteFixture(`membership-lock-${operation}`);
      const operationClient = await pool.connect();
      const revocationClient = await pool.connect();
      try {
        await operationClient.query("begin");
        if (operation === "create") {
          await operationClient.query(
            `select public.create_lesson_rewrite_run($1,$2,$3,$4,$5,$6,$7,$8)`,
            [
              fixture.organizationId,
              fixture.userId,
              fixture.lessonPlanId,
              fixture.idempotencyKey,
              fixture.baseVersionId,
              fixture.expectedRevision,
              fixture.requestHash,
              fixture.instruction,
            ],
          );
        } else if (operation === "claim") {
          await operationClient.query(
            "select public.claim_lesson_rewrite_request($1,$2,$3,$4)",
            [fixture.runId, fixture.lessonPlanId, fixture.organizationId, fixture.userId],
          );
        } else {
          await operationClient.query(
            `select public.commit_lesson_rewrite($1,$2,$3,$4,$5,$6::jsonb,'lesson-plan-v2')`,
            [
              fixture.runId,
              fixture.lessonPlanId,
              fixture.organizationId,
              fixture.userId,
              fixture.expectedRevision,
              JSON.stringify({ title: "Membership lock", body: operation }),
            ],
          );
        }

        await revocationClient.query("set statement_timeout = '250ms'");
        await expect(revocationClient.query(
          "delete from public.organization_members where organization_id = $1 and user_id = $2",
          [fixture.organizationId, fixture.userId],
        )).rejects.toMatchObject({ code: "57014" });
      } finally {
        await operationClient.query("rollback").catch(() => undefined);
        await revocationClient.query("set statement_timeout = 0").catch(() => undefined);
        operationClient.release();
        revocationClient.release();
      }
    },
  );
});
