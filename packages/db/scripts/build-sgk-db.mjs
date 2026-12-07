// Autonomous PACED batch: OCR every uploaded SGK one at a time (the pipeline's
// Storage-heavy persist fails when many are dispatched at once, but works fine
// paced). Per book: re-ingest → wait for `review` → extract lessons into
// textbook_lessons → next. Idempotent + resumable: re-running continues with the
// remaining failed books. Bounded by CAP_MINUTES per invocation; relaunch to
// continue. Emits output frequently so the process is not reaped for inactivity.
//
// Run: cd packages/db && railway run --service web node scripts/build-sgk-db.mjs
import pg from "pg";

const url = process.env.DATABASE_URL;
const BASE = process.env.AI_BASE_URL, KEY = process.env.AI_API_KEY, MODEL = process.env.AI_MODEL_WRITER;
if (!url || !BASE || !KEY || !MODEL) { console.error("missing DATABASE_URL / AI_* env"); process.exit(1); }
const PIPELINE_VERSION = "textbook-ingest-v1";
const CAP_MINUTES = Number(process.env.CAP_MINUTES || 55);
const PER_BOOK_MINUTES = Number(process.env.PER_BOOK_MINUTES || 18);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[sgk ${new Date().toISOString().slice(11, 19)}]`, ...a);
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();

async function populate(runId, editionId) {
  const pages = (await c.query(
    `select pdf_page_number, coalesce(normalized_text, raw_text, '') as text
       from textbook_pages where ingestion_run_id=$1 order by pdf_page_number`, [runId])).rows;
  const score = (t) => (/(mục|mô)\s*lục/i.test(t) ? 1000 : 0) + (t.match(/\bB[àa]i\s*\d+/gi) || []).length;
  const best = [...pages].sort((a, b) => score(b.text) - score(a.text))[0];
  const src = best && score(best.text) >= 3 ? `Trang ${best.pdf_page_number}:\n${best.text}`
    : pages.slice(0, 8).map((p) => `Trang ${p.pdf_page_number}:\n${p.text}`).join("\n\n");
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ model: MODEL, temperature: 0.1, max_tokens: 3000, stream: false,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Bạn trích mục lục SGK từ OCR. Chỉ trả JSON hợp lệ." },
        { role: "user", content: "Trích CHƯƠNG và BÀI theo thứ tự (sửa lỗi OCR, bỏ mục không phải chương/bài). " +
          "JSON: {\"items\":[{\"type\":\"chuong\"|\"bai\",\"title\":\"...\",\"page\":number|null}]}\n\n" + src.slice(0, 12000) },
      ] }),
  });
  if (!res.ok) throw new Error(`AI ${res.status}`);
  const raw = (await res.json()).choices?.[0]?.message?.content ?? "{}";
  const items = (JSON.parse(raw.replace(/^```json\s*|\s*```$/g, "").trim()).items) || [];
  let chapter = null, order = 0; const rows = [];
  for (const it of items) {
    const title = String(it.title || "").trim(); if (!title) continue;
    if (it.type === "chuong") { chapter = title; continue; }
    const m = title.match(/^(B[àa]i\s*\d+)/i);
    rows.push({ chapter, code: m ? m[1] : null, title: title.slice(0, 500), page: Number.isInteger(it.page) ? it.page : null, order: order++ });
  }
  if (rows.length === 0) return 0;
  await c.query("begin");
  await c.query("delete from textbook_lessons where edition_id=$1 and source='ai_toc'", [editionId]);
  for (const r of rows) await c.query(
    `insert into textbook_lessons (edition_id, chapter_title, lesson_code, lesson_title, page_start, sort_order, source)
     values ($1,$2,$3,$4,$5,$6,'ai_toc')`, [editionId, r.chapter, r.code, r.title, r.page, r.order]);
  await c.query("commit");
  return rows.length;
}

async function reingest(fileId, editionId) {
  const jobId = `ingest:${fileId}:${PIPELINE_VERSION}:p${Date.now()}`;
  await c.query("begin");
  try {
    const g = (await c.query(
      `select r.status from textbook_files x left join textbook_ingestion_runs r on r.id=x.current_ingestion_run_id
        where x.id=$1 for update of x`, [fileId])).rows[0];
    if (!(g && g.status === "failed")) { await c.query("rollback"); return null; }
    const run = (await c.query(
      `insert into textbook_ingestion_runs (file_id, pipeline_version, status, stage, job_id)
       values ($1,$2,'queued','queued',$3) returning id`, [fileId, PIPELINE_VERSION, jobId])).rows[0].id;
    await c.query(`update textbook_files set extraction_status='extracting', upload_state='uploaded',
      uploaded_at=coalesce(uploaded_at,now()), error_code=null, current_ingestion_run_id=$1 where id=$2`, [run, fileId]);
    await c.query(`update textbook_editions set content_status='processing', active_ingestion_run_id=$1 where id=$2`, [run, editionId]);
    await c.query(`insert into textbook_job_outbox (ingestion_run_id, job_kind, job_id, payload, work_key)
      values ($1,'ingest',$2,$3::jsonb,$4)`,
      [run, jobId, JSON.stringify({ fileId, ingestionRunId: run, pipelineVersion: PIPELINE_VERSION }), PIPELINE_VERSION]);
    await c.query("commit");
    return run;
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; }
}

const started = Date.now();
const attempted = new Set();
let done = 0, failed = 0;

// Catch up: populate any already-reviewed book missing lessons.
for (const rr of (await c.query(
  `select r.id run_id, f.edition_id from textbook_ingestion_runs r join textbook_files f on f.id=r.file_id
    where r.status='review' and not exists (select 1 from textbook_lessons l where l.edition_id=f.edition_id and l.source='ai_toc')`)).rows) {
  try { const n = await populate(rr.run_id, rr.edition_id); log(`catch-up populated ${n} lessons (edition ${rr.edition_id.slice(0,8)})`); } catch (e) { log(`catch-up populate failed: ${e.message}`); }
}

while ((Date.now() - started) / 60000 < CAP_MINUTES) {
  const cand = (await c.query(
    `select f.id file_id, f.edition_id, round(f.size_bytes/1048576.0,1) mb
       from textbook_files f join textbook_ingestion_runs r on r.id=f.current_ingestion_run_id
      where r.status='failed' and f.upload_state in ('reserved','uploaded')
        and not (f.id = any($1::uuid[]))
      order by f.size_bytes asc limit 1`, [[...attempted]])).rows[0];
  if (!cand) { log("no more candidate books — all done or in progress."); break; }
  attempted.add(cand.file_id);

  let run;
  try { run = await reingest(cand.file_id, cand.edition_id); } catch (e) { log(`reingest error ${cand.file_id.slice(0,8)}: ${e.message}`); continue; }
  if (!run) { log(`skip ${cand.file_id.slice(0,8)} (not failed anymore)`); continue; }
  log(`re-ingested ${cand.mb}MB book (edition ${cand.edition_id.slice(0,8)}) run ${run.slice(0,8)} — waiting for OCR...`);

  const bookStart = Date.now();
  let terminal = null;
  while ((Date.now() - bookStart) / 60000 < PER_BOOK_MINUTES) {
    await sleep(20000);
    const r = (await c.query("select status,stage,error_code from textbook_ingestion_runs where id=$1", [run])).rows[0];
    log(`  ${cand.edition_id.slice(0,8)} ${r.status}/${r.stage}`);
    if (["review", "completed", "failed"].includes(r.status)) { terminal = r; break; }
  }
  if (terminal && terminal.status === "review") {
    try { const n = await populate(run, cand.edition_id); done++; log(`✓ done: ${n} lessons (edition ${cand.edition_id.slice(0,8)}) [total done ${done}]`); }
    catch (e) { log(`populate failed after review: ${e.message}`); }
  } else if (terminal) { failed++; log(`✗ book failed: ${terminal.stage}/${terminal.error_code} [total failed ${failed}]`); }
  else { log(`… book still processing after ${PER_BOOK_MINUTES}m — moving on (will be retried next run)`); }

  const st = (await c.query("select count(distinct edition_id)::int n from textbook_lessons")).rows[0].n;
  log(`progress: editions with lessons = ${st}`);
}
await c.end();
log(`invocation exiting. done=${done} failed=${failed}. Re-run to continue.`);
