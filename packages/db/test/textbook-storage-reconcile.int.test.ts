import { config } from "dotenv";
import { createHash } from "node:crypto";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// @ts-ignore Plain ESM operational script.
import { reconcileTextbookOrphans } from "../scripts/textbook-storage-reconcile.mjs";

const connectionString = process.env.DATABASE_URL!;
const storage = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("textbook Storage reconciliation against PostgreSQL", () => {
  it("revalidates after a pending owner commits and never deletes the newly owned PNG", async () => {
    const setup = new pg.Client({ connectionString });
    await setup.connect();
    const suffix = crypto.randomUUID();
    const fixture = await setup.query<{ series_id: string; edition_id: string; run_id: string }>(
      `with series as (
         insert into textbook_series (slug, name_vi) values ($1, 'GC race') returning id
       ), book as (
         insert into textbooks (series_id, education_level_code, grade_id, subject_id, title, normalized_title)
         select id, 'primary', 1, '11111111-1111-1111-1111-111111111111', 'GC race', $2 from series returning id
       ), edition as (
         insert into textbook_editions (textbook_id, edition_label) select id, 'GC race' from book returning id
       ), file as (
         insert into textbook_files
           (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256,
            extraction_status, extraction_version, reservation_key, reservation_expires_at)
         select $3::uuid, id, id || '/' || $3::uuid || '/source.pdf', 'source.pdf', 'application/pdf', 10, $4,
                'ready', 'textbook-ingest-v1', $5, clock_timestamp() + interval '1 day'
           from edition returning id, edition_id
       ), run as (
         insert into textbook_ingestion_runs (file_id, pipeline_version, status, stage, job_id)
         select id, 'textbook-ingest-v1', 'queued', 'queued', $6 from file returning id, file_id
       )
       select series.id as series_id, edition.id as edition_id, run.id as run_id
         from series cross join edition cross join run`,
      [`gc-race-${suffix}`, `gc-race-${suffix}`, crypto.randomUUID(), createHash("sha256").update(`gc:${suffix}`).digest("hex"), `gc:${suffix}`, `gc:${suffix}`],
    );
    const row = fixture.rows[0]!;
    const objectName = `${row.edition_id}/${row.run_id}/pages/1.png`;
    await setup.query(
      `insert into storage.objects (bucket_id, name, metadata, created_at)
       values ('textbooks', $1, '{"mimetype":"image/png","size":10}'::jsonb,
               clock_timestamp() - interval '48 hours')`,
      [objectName],
    );
    await setup.end();

    cleanups.push(async () => {
      const client = new pg.Client({ connectionString });
      await client.connect();
      try {
        const removed = await storage.storage.from("textbooks").remove([objectName]);
        if (removed.error) throw removed.error;
        await client.query("delete from textbook_storage_objects where object_name = $1", [objectName]);
        await client.query("delete from textbook_ingestion_runs where id = $1", [row.run_id]);
        await client.query(`delete from textbook_files where edition_id = $1`, [row.edition_id]);
        await client.query("delete from textbook_editions where id = $1", [row.edition_id]);
        await client.query("delete from textbooks where series_id = $1", [row.series_id]);
        await client.query("delete from textbook_series where id = $1", [row.series_id]);
      } finally {
        await client.end();
      }
    });

    const databaseClient = new pg.Client({ connectionString });
    const writer = new pg.Client({ connectionString });
    await Promise.all([databaseClient.connect(), writer.connect()]);
    let began = false;
    const database = {
      query: async (sql: string, parameters: unknown[] = []) => {
        if (/^begin$/iu.test(sql) && !began) {
          began = true;
          await writer.query("begin");
          await writer.query(
            `select pg_advisory_xact_lock(pg_catalog.hashtextextended('textbooks:' || $1::text, 0))`,
            [objectName],
          );
          await writer.query(
            `insert into textbook_storage_objects
               (object_name, owner_kind, owner_id, edition_id, ingestion_run_id, mime_type,
                size_bytes, content_sha256, state, pending_expires_at)
             values ($1, 'page', $2, $3, $4, 'image/png', 10, $5, 'pending', clock_timestamp() + interval '24 hours')`,
            [objectName, crypto.randomUUID(), row.edition_id, row.run_id, "a".repeat(64)],
          );
          await writer.query("commit");
        }
        return databaseClient.query(sql, parameters);
      },
    };
    const remove = vi.fn(async () => ({ data: [], error: null }));
    try {
      await expect(reconcileTextbookOrphans(database, { remove }, {
        now: new Date(), graceHours: 24, apply: true,
        confirmBucket: "textbooks", expectedEnvironment: "local", confirmEnvironment: "local",
      })).rejects.toThrow(/ownership changed during revalidation/i);
      expect(remove).not.toHaveBeenCalled();
    } finally {
      await Promise.all([databaseClient.end(), writer.end()]);
    }
  });
});
