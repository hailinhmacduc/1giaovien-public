// Build the "Bài" catalog for one textbook edition: read the pipeline's OCR text
// (textbook_pages) for its ingested run, extract the lesson list with a TEXT LLM
// (9router), and upsert rows into textbook_lessons. Idempotent per edition
// (replaces prior ai_toc rows). Read pages + write textbook_lessons only.
//
// Run: cd packages/db && railway run --service web node scripts/populate-lessons.mjs <runId> <editionId>
import pg from "pg";

const [runId, editionId] = process.argv.slice(2);
if (!runId || !editionId) { console.error("usage: populate-lessons.mjs <runId> <editionId>"); process.exit(1); }
const url = process.env.DATABASE_URL;
const BASE = process.env.AI_BASE_URL, KEY = process.env.AI_API_KEY, MODEL = process.env.AI_MODEL_WRITER;
if (!url || !BASE || !KEY || !MODEL) { console.error("missing DATABASE_URL / AI_* env"); process.exit(1); }
const log = (...a) => console.log("[lessons]", ...a);

const hostname = new URL(url).hostname;
const local = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
const client = new pg.Client({ connectionString: url, ssl: local ? undefined : { rejectUnauthorized: false } });
await client.connect();

const pages = (await client.query(
  `select pdf_page_number, coalesce(normalized_text, raw_text, '') as text
     from textbook_pages where ingestion_run_id = $1 order by pdf_page_number`,
  [runId],
)).rows;
log("pages with text:", pages.length);

// Pick the mục lục page (has "mục lục" + many "Bài N"); else first 8 pages.
const score = (t) => (/(mục|mô)\s*lục/i.test(t) ? 1000 : 0) + (t.match(/\bB[àa]i\s*\d+/gi) || []).length;
const best = [...pages].sort((a, b) => score(b.text) - score(a.text))[0];
log("best page:", best?.pdf_page_number, "score:", best ? score(best.text) : 0);
const source = (best && score(best.text) >= 3)
  ? `Trang ${best.pdf_page_number}:\n${best.text}`
  : pages.slice(0, 8).map((p) => `Trang ${p.pdf_page_number}:\n${p.text}`).join("\n\n---\n\n");

const res = await fetch(`${BASE}/chat/completions`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
  body: JSON.stringify({
    model: MODEL, temperature: 0.1, max_tokens: 3000, stream: false,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: "Bạn trích mục lục sách giáo khoa từ OCR (có thể lỗi nhẹ). Chỉ trả JSON hợp lệ." },
      { role: "user", content:
        "Văn bản OCR từ SGK Việt Nam dưới đây. Trích danh sách CHƯƠNG và BÀI theo thứ tự (sửa lỗi OCR hiển nhiên, " +
        "bỏ mục không phải chương/bài). Trả JSON: {\"items\":[{\"type\":\"chuong\"|\"bai\",\"title\":\"...\",\"page\":number|null}]}\n\n" +
        source.slice(0, 12000) },
    ],
  }),
});
if (!res.ok) { log("API error", res.status, (await res.text()).slice(0, 300)); await client.end(); process.exit(1); }
const raw = (await res.json()).choices?.[0]?.message?.content ?? "{}";
const json = JSON.parse(raw.replace(/^```json\s*|\s*```$/g, "").trim());
const items = Array.isArray(json.items) ? json.items : [];
log("LLM items:", items.length);

// Flatten into lesson rows, carrying the current chapter title.
let chapter = null, order = 0;
const rows = [];
for (const it of items) {
  const title = String(it.title || "").trim();
  if (!title) continue;
  if (it.type === "chuong") { chapter = title; continue; }
  const codeMatch = title.match(/^(B[àa]i\s*\d+)/i);
  rows.push({
    chapter, code: codeMatch ? codeMatch[1] : null, title,
    page: Number.isInteger(it.page) ? it.page : null, order: order++,
  });
}
log("lesson rows:", rows.length);
if (rows.length === 0) { log("no lessons extracted; leaving table unchanged"); await client.end(); process.exit(0); }

// Idempotent replace for this edition.
try {
  await client.query("begin");
  await client.query("delete from textbook_lessons where edition_id = $1 and source = 'ai_toc'", [editionId]);
  for (const r of rows) {
    await client.query(
      `insert into textbook_lessons (edition_id, chapter_title, lesson_code, lesson_title, page_start, sort_order, source)
       values ($1, $2, $3, $4, $5, $6, 'ai_toc')`,
      [editionId, r.chapter, r.code, r.title.slice(0, 500), r.page, r.order],
    );
  }
  await client.query("commit");
  log(`COMMITTED ${rows.length} lessons for edition ${editionId}`);
} catch (e) {
  await client.query("rollback").catch(() => undefined);
  log("ROLLED BACK:", e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
