import { config } from "dotenv";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  persistOpenSourceVisualValidation,
  serializeOpenSourceVisualAssets,
} from "../src/textbooks/open-source-visual-ocr.js";

config({ path: new URL("../../../.env", import.meta.url).pathname });

const layoutModelSha256 = "c2336493a0a13cd9b9b457ca68aea370b327c362a4a7da4917c2bba96029bceb";
const sourcePageContentHash = "a".repeat(64);
const sourceRenderedImageSha256 = "b".repeat(64);
let client: pg.Client;
let fixtureToCleanup: VisualFixture | undefined;

type VisualFixture = {
  seriesId: string;
  textbookId: string;
  editionId: string;
  fileId: string;
  runId: string;
  preparationRunId: string;
  reviewerId: string;
  sourceFingerprint: string;
  pageId: string;
  storagePaths: string[];
};

async function cleanupFixture(fixture: VisualFixture): Promise<void> {
  await client.query("begin");
  try {
    await client.query("set local session_replication_role = replica");
    await client.query("delete from textbook_machine_visual_validations where page_id = $1", [fixture.pageId]);
    await client.query("delete from textbook_page_asset_reviews where page_id = $1", [fixture.pageId]);
    await client.query("delete from textbook_pages where id = $1", [fixture.pageId]);
    await client.query("delete from textbook_ai_preparation_runs where id = $1", [fixture.preparationRunId]);
    await client.query("delete from storage.objects where bucket_id = 'textbooks' and name = any($1::text[])", [fixture.storagePaths]);
    await client.query("delete from textbook_ingestion_runs where id = $1", [fixture.runId]);
    await client.query("delete from textbook_files where id = $1", [fixture.fileId]);
    await client.query("delete from textbook_editions where id = $1", [fixture.editionId]);
    await client.query("delete from textbooks where id = $1", [fixture.textbookId]);
    await client.query("delete from textbook_series where id = $1", [fixture.seriesId]);
    await client.query("delete from platform_user_roles where user_id = $1", [fixture.reviewerId]);
    await client.query("delete from auth.users where id = $1", [fixture.reviewerId]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function waitUntilBlockedBy(
  observer: pg.Client,
  waitingPid: number,
  blockerPid: number,
): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const result = await observer.query<{ blocked: boolean }>(
      "select $2::int = any(pg_catalog.pg_blocking_pids($1::int)) as blocked",
      [waitingPid, blockerPid],
    );
    if (result.rows[0]?.blocked === true) return;
    await delay(10);
  }
  throw new Error(`expected_backend_${waitingPid}_blocked_by_${blockerPid}`);
}

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!new Set(["127.0.0.1", "localhost", "::1"]).has(url.hostname)
    || url.port !== "54322"
    || !/^\/sgk_task4_review_[a-z0-9_]+$/u.test(url.pathname)) {
    throw new Error("open_source_visual_integration_requires_disposable_database");
  }
  client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
});

afterEach(async () => {
  if (fixtureToCleanup) await cleanupFixture(fixtureToCleanup);
  fixtureToCleanup = undefined;
});

afterAll(async () => client.end());

describe("open-source machine visual validation PostgreSQL semantics", () => {
  it("preserves a concurrent human review without deadlock and retains normal validation semantics", async () => {
    const suffix = crypto.randomUUID();
    const fileSha256 = createHash("sha256").update(suffix).digest("hex");
    const runId = crypto.randomUUID();
    const preparationRunId = crypto.randomUUID();
    const reviewerId = crypto.randomUUID();
    const sourceFingerprint = createHash("sha256").update(`visual-source:${suffix}`).digest("hex");
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query("insert into auth.users (id) values ($1)", [reviewerId]);
    await client.query(
      "insert into platform_user_roles (user_id, role) values ($1, 'content_reviewer')",
      [reviewerId],
    );
    const series = await client.query<{ id: string }>(
      "insert into textbook_series (slug, name_vi) values ($1, 'Visual persistence integration') returning id",
      [`visual-persistence-${suffix}`],
    );
    const textbook = await client.query<{ id: string }>(
      `insert into textbooks
         (series_id, education_level_code, grade_id, subject_id, title, normalized_title)
       values ($1, 'primary', 1, '11111111-1111-1111-1111-111111111111',
               'Visual persistence integration', $2) returning id`,
      [series.rows[0]!.id, `visual-persistence-${suffix}`],
    );
    const edition = await client.query<{ id: string }>(
      `insert into textbook_editions
         (textbook_id, edition_label, rights_status, content_status, active_ingestion_run_id)
       values ($1, 'Integration', 'licensed', 'review', $2) returning id`,
      [textbook.rows[0]!.id, runId],
    );
    const fileId = crypto.randomUUID();
    const file = await client.query<{ id: string }>(
      `insert into textbook_files
         (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256,
          extraction_status, extraction_version, reservation_key, reservation_expires_at,
          upload_state, uploaded_at, current_ingestion_run_id, ai_source_revision)
       values ($1, $2, $3, 'visual-persistence.pdf', 'application/pdf', 10, $4,
               'ready', 'textbook-ingest-v1', $5, now() + interval '1 day',
               'uploaded', clock_timestamp(), $6, 1) returning id`,
      [fileId, edition.rows[0]!.id, `${edition.rows[0]!.id}/${fileId}/visual-persistence.pdf`, fileSha256, `visual:${suffix}`, runId],
    );
    const run = await client.query<{ id: string }>(
      `insert into textbook_ingestion_runs
         (id, file_id, pipeline_version, status, stage, job_id, structure_revision, structure_hash,
          approved_structure_revision, approved_structure_hash, approved_source_hash,
          approved_by_user_id, approved_at, completed_at)
       values ($1, $2, 'textbook-ingest-v1', 'completed', 'completed', $3, 1, $4, 1, $4, $5, $6,
               clock_timestamp(), clock_timestamp()) returning id`,
      [runId, file.rows[0]!.id, `visual:${suffix}`,
        createHash("sha256").update(`structure:${suffix}`).digest("hex"),
        createHash("sha256").update(`approved-source:${suffix}`).digest("hex"), reviewerId],
    );
    const page = await client.query<{ id: string }>(
      `insert into textbook_pages
         (edition_id, file_id, ingestion_run_id, pdf_page_number, content_hash,
          rendered_image_path, rendered_image_size_bytes, rendered_image_sha256)
       values ($1, $2, $3, 14, $4, $5, 20, $6) returning id`,
      [edition.rows[0]!.id, file.rows[0]!.id, run.rows[0]!.id, sourcePageContentHash,
        `${edition.rows[0]!.id}/${run.rows[0]!.id}/pages/14.png`, sourceRenderedImageSha256],
    );
    await client.query(
      `insert into storage.objects (bucket_id, name, metadata) values
         ('textbooks', $1, '{"mimetype":"application/pdf","size":10}'::jsonb),
         ('textbooks', $2, '{"mimetype":"image/png","size":20}'::jsonb)`,
      [`${edition.rows[0]!.id}/${fileId}/visual-persistence.pdf`,
        `${edition.rows[0]!.id}/${run.rows[0]!.id}/pages/14.png`],
    );
    await client.query(
      `insert into textbook_ai_preparation_runs
         (id, edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint,
          source_revision, status, attempt_count, completed_at)
       values ($1,$2,$3,$4,'sgk-ai-prep-v1',$5,1,'completed',1,clock_timestamp())`,
      [preparationRunId, edition.rows[0]!.id, file.rows[0]!.id, run.rows[0]!.id, sourceFingerprint],
    );
    await client.query("set local session_replication_role = origin");
    await client.query("commit");
    fixtureToCleanup = {
      seriesId: series.rows[0]!.id,
      textbookId: textbook.rows[0]!.id,
      editionId: edition.rows[0]!.id,
      fileId: file.rows[0]!.id,
      runId: run.rows[0]!.id,
      preparationRunId,
      reviewerId,
      sourceFingerprint,
      pageId: page.rows[0]!.id,
      storagePaths: [
        `${edition.rows[0]!.id}/${fileId}/visual-persistence.pdf`,
        `${edition.rows[0]!.id}/${run.rows[0]!.id}/pages/14.png`,
      ],
    };
    const firstResult = {
      version: "sgk-open-source-visual-v1" as const,
      engine: "oar-ocr" as const,
      engineVersion: "0.9.0" as const,
      layoutModelSha256,
      formulaModelSha256: null,
      formulaTokenizerSha256: null,
      inferenceMode: "page" as const,
      pipelineVariant: "structure" as const,
      inputPngSha256: sourceRenderedImageSha256,
      formulaCrop: null,
      status: "complete" as const,
      assets: [{ assetType: "diagram" as const, text: "diagram", confidence: 0.9, bbox: { x: 1, y: 2, width: 3, height: 4 } }],
    };
    const input = {
      editionId: edition.rows[0]!.id,
      ingestionRunId: run.rows[0]!.id,
      preparationRunId,
      sourceFingerprint,
      pageId: page.rows[0]!.id,
      sourcePageContentHash,
      sourceRenderedImageSha256,
      result: firstResult,
    };

    await expect(persistOpenSourceVisualValidation(client, input)).resolves.toMatchObject({ reused: false });
    const stored = await client.query<{ assets: unknown }>(
      "select assets from textbook_machine_visual_validations where page_id = $1",
      [page.rows[0]!.id],
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]!.assets).toEqual(serializeOpenSourceVisualAssets(firstResult, sourcePageContentHash));

    const reorderedResult = {
      ...firstResult,
      assets: [{
        bbox: { height: 4, width: 3, y: 2, x: 1 },
        confidence: 0.9,
        text: "diagram",
        assetType: "diagram" as const,
      }],
    };
    await expect(persistOpenSourceVisualValidation(client, { ...input, result: reorderedResult }))
      .resolves.toMatchObject({ reused: true });

    await expect(persistOpenSourceVisualValidation(client, {
      ...input,
      result: { ...firstResult, assets: [{ ...firstResult.assets[0]!, confidence: 0.8 }] },
    })).rejects.toMatchObject({ code: "open_source_visual_persist_conflict" });
    await expect(client.query(
      "select count(*)::int as count from textbook_machine_visual_validations where page_id = $1",
      [page.rows[0]!.id],
    )).resolves.toMatchObject({ rows: [{ count: 1 }] });

    // Drive the real 0040/0053 trigger order deterministically. The test-only
    // final BEFORE trigger pauses only after 0040's integrity trigger has
    // locked the page. Visual persistence then races the still-running human
    // review with every production trigger enabled.
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query("delete from textbook_machine_visual_validations where page_id = $1", [page.rows[0]!.id]);
    await client.query("commit");
    const schedulerKey1 = 1_507_481_105;
    const schedulerKey2 = 5_002;
    const functionName = `test_pause_visual_review_${suffix.replaceAll("-", "")}`;
    const triggerName = `zz_${functionName}`;
    const reviewClient = new pg.Client({ connectionString: process.env.DATABASE_URL });
    const visualClient = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await reviewClient.connect();
    await visualClient.connect();
    const controllerPid = (await client.query<{ pid: number }>("select pg_backend_pid()::int as pid")).rows[0]!.pid;
    const reviewPid = (await reviewClient.query<{ pid: number }>("select pg_backend_pid()::int as pid")).rows[0]!.pid;
    const visualPid = (await visualClient.query<{ pid: number }>("select pg_backend_pid()::int as pid")).rows[0]!.pid;
    await client.query(`
      create function private.${functionName}() returns trigger language plpgsql set search_path = '' as $$
      begin
        perform pg_catalog.pg_advisory_xact_lock(${schedulerKey1}, ${schedulerKey2});
        return new;
      end $$;
      create trigger ${triggerName}
        before insert on textbook_page_asset_reviews
        for each row execute function private.${functionName}();
    `);
    await client.query("select pg_catalog.pg_advisory_lock($1,$2)", [schedulerKey1, schedulerKey2]);
    let schedulerHeld = true;
    let reviewAttempt: Promise<void> | undefined;
    let visualAttempt: ReturnType<typeof persistOpenSourceVisualValidation> | undefined;
    try {
      reviewAttempt = (async () => {
        await reviewClient.query("begin");
        try {
          await reviewClient.query("set local deadlock_timeout = '100ms'");
          await reviewClient.query("set local lock_timeout = '2s'");
          await reviewClient.query("set local statement_timeout = '5s'");
          await reviewClient.query(
            `insert into textbook_page_asset_reviews
               (page_id, reviewed_page_content_hash, reviewed_rendered_image_sha256,
                reviewed_asset_count, reviewed_by_user_id, reviewed_at, review_hash)
             values ($1,$2,$3,0,$4,clock_timestamp(),$5)`,
            [page.rows[0]!.id, sourcePageContentHash, sourceRenderedImageSha256, reviewerId, "9".repeat(64)],
          );
          await reviewClient.query("commit");
        } catch (error) {
          await reviewClient.query("rollback");
          throw error;
        }
      })();
      void reviewAttempt.catch(() => undefined);
      await waitUntilBlockedBy(client, reviewPid, controllerPid);
      await visualClient.query("set deadlock_timeout = '100ms'");
      await visualClient.query("set lock_timeout = '2s'");
      await visualClient.query("set statement_timeout = '5s'");
      visualAttempt = persistOpenSourceVisualValidation(visualClient, input);
      void visualAttempt.catch(() => undefined);
      await waitUntilBlockedBy(client, visualPid, reviewPid);
      await client.query("select pg_catalog.pg_advisory_unlock($1,$2)", [schedulerKey1, schedulerKey2]);
      schedulerHeld = false;

      await expect(reviewAttempt).resolves.toBeUndefined();
      await expect(visualAttempt).rejects.toMatchObject({ code: "open_source_visual_source_stale" });
    } finally {
      if (schedulerHeld) {
        await client.query("select pg_catalog.pg_advisory_unlock($1,$2)", [schedulerKey1, schedulerKey2]);
      }
      await Promise.allSettled([reviewAttempt, visualAttempt].filter((attempt) => attempt !== undefined));
      await reviewClient.end();
      await visualClient.end();
      await client.query(`drop trigger if exists ${triggerName} on textbook_page_asset_reviews`);
      await client.query(`drop function if exists private.${functionName}()`);
    }
    await expect(client.query(
      `select
         (select count(*)::int from textbook_page_asset_reviews where page_id = $1) as reviews,
         (select count(*)::int from textbook_machine_visual_validations where page_id = $1) as validations`,
      [page.rows[0]!.id],
    )).resolves.toMatchObject({ rows: [{ reviews: 1, validations: 0 }] });

    await cleanupFixture(fixtureToCleanup);
    fixtureToCleanup = undefined;
    await expect(client.query(
      `select
         (select count(*)::int from textbook_series where id = $1) as series,
         (select count(*)::int from textbook_machine_visual_validations where page_id = $2) as validations,
         (select count(*)::int from storage.objects where bucket_id = 'textbooks' and name = any($3::text[])) as storage`,
      [series.rows[0]!.id, page.rows[0]!.id, [
        `${edition.rows[0]!.id}/${fileId}/visual-persistence.pdf`,
        `${edition.rows[0]!.id}/${run.rows[0]!.id}/pages/14.png`,
      ]],
    )).resolves.toMatchObject({ rows: [{ series: 0, validations: 0, storage: 0 }] });
  });
});
