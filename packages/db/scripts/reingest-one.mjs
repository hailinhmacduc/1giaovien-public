// Operator re-ingest for ONE already-uploaded textbook file whose ingest run is
// terminally failed with `dispatch_attempts_exhausted` (a permanent code, so the
// built-in retry refuses it). Mirrors the "new run" branch of
// completeTextbookImport: fresh ingestion run (unique job_id nonce) + repoint
// file/edition pointers + fresh outbox `ingest` row (dispatch_attempts=0). The
// now-deployed worker's reconciler + textbook.ingest consumer then process it.
//
// Atomic: everything runs in one transaction with a guard; any trigger violation
// rolls the whole thing back (no partial state on prod).
//
// Usage: node reingest-one.mjs <fileId> <editionId>
import pg from "pg";

const [fileId, editionId] = process.argv.slice(2);
if (!fileId || !editionId) { console.error("usage: reingest-one.mjs <fileId> <editionId>"); process.exit(1); }
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL required"); process.exit(1); }

const PIPELINE_VERSION = "textbook-ingest-v1";
// Stable-but-unique job id: distinct from the failed run's `ingest:<file>:<ver>`.
const nonce = process.env.REINGEST_NONCE || `r${Date.now()}`;
const jobId = `ingest:${fileId}:${PIPELINE_VERSION}:${nonce}`;

const hostname = new URL(url).hostname;
const local = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
const client = new pg.Client({ connectionString: url, ssl: local ? undefined : { rejectUnauthorized: false } });

const log = (...a) => console.log("[reingest]", ...a);

await client.connect();
try {
  await client.query("begin");

  // Lock file + guard: must be uploaded, and current run must be the terminal
  // dispatch-exhausted failure we intend to recover (never clobber a live run).
  const f = await client.query(
    `select f.edition_id, f.upload_state, f.current_ingestion_run_id,
            run.status run_status, run.stage, run.error_code
       from textbook_files f
       left join textbook_ingestion_runs run on run.id = f.current_ingestion_run_id
      where f.id = $1 for update of f`,
    [fileId],
  );
  const row = f.rows[0];
  if (!row) throw new Error("file not found");
  if (row.edition_id !== editionId) throw new Error(`edition mismatch: file.edition_id=${row.edition_id}`);
  if (!["reserved", "uploaded"].includes(row.upload_state)) throw new Error(`file not uploaded (upload_state=${row.upload_state})`);
  if (!(row.run_status === "failed" && row.stage === "failed" && row.error_code === "dispatch_attempts_exhausted")) {
    throw new Error(`current run not recoverable (status=${row.run_status} stage=${row.stage} err=${row.error_code})`);
  }
  log("guard passed; old run:", row.current_ingestion_run_id);

  // Fresh run (unique job_id).
  const inserted = await client.query(
    `insert into textbook_ingestion_runs (file_id, pipeline_version, status, stage, job_id)
     values ($1, $2, 'queued', 'queued', $3) returning id`,
    [fileId, PIPELINE_VERSION, jobId],
  );
  const newRun = inserted.rows[0].id;
  log("new run:", newRun);

  // Repoint file + edition (same as completeTextbookImport's new-run branch).
  await client.query(
    `update textbook_files
        set extraction_status = 'extracting', upload_state = 'uploaded',
            uploaded_at = coalesce(uploaded_at, now()), error_code = null,
            current_ingestion_run_id = $1
      where id = $2`,
    [newRun, fileId],
  );
  await client.query(
    `update textbook_editions
        set content_status = 'processing', active_ingestion_run_id = $1
      where id = $2`,
    [newRun, editionId],
  );

  // Fresh outbox ingest row (new job_id => plain insert; dispatch_attempts=0).
  const finalPayload = JSON.stringify({ fileId, ingestionRunId: newRun, pipelineVersion: PIPELINE_VERSION });
  const enq = await client.query(
    `insert into textbook_job_outbox (ingestion_run_id, job_kind, job_id, payload, work_key)
     values ($1, 'ingest', $2, $3::jsonb, $4)`,
    [newRun, jobId, finalPayload, PIPELINE_VERSION],
  );
  if (enq.rowCount !== 1) throw new Error("outbox insert failed");

  // Verify before commit.
  const check = await client.query(
    `select o.status outbox_status, o.dispatch_attempts, r.status run_status, r.stage
       from textbook_job_outbox o join textbook_ingestion_runs r on r.id = o.ingestion_run_id
      where o.ingestion_run_id = $1`,
    [newRun],
  );
  log("verify:", JSON.stringify(check.rows[0]), "jobId:", jobId);

  await client.query("commit");
  log("COMMITTED. New run enqueued; worker reconciler will dispatch it.");
} catch (e) {
  await client.query("rollback").catch(() => undefined);
  console.error("[reingest] ROLLED BACK:", e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
