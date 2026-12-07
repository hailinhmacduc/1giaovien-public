// Proof: extract a textbook's lesson list from the pipeline's OCR text (which
// already works) using a TEXT LLM (9router) — NOT vision. Reads textbook_pages
// for a run, picks the mục lục page (or first pages), asks the LLM for a
// structured chapter/lesson list. Read-only; prints JSON.
//
// Run: cd packages/db && railway run --service web node scripts/extract-toc-llm.mjs <ingestionRunId>
import pg from "pg";

const runId = process.argv[2];
if (!runId) { console.error("usage: extract-toc-llm.mjs <ingestionRunId>"); process.exit(1); }
const url = process.env.DATABASE_URL;
const BASE = process.env.AI_BASE_URL, KEY = process.env.AI_API_KEY, MODEL = process.env.AI_MODEL_WRITER;
if (!url || !BASE || !KEY || !MODEL) { console.error("missing DATABASE_URL / AI_* env"); process.exit(1); }
const log = (...a) => console.log("[toc-llm]", ...a);

const hostname = new URL(url).hostname;
const local = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
const client = new pg.Client({ connectionString: url, ssl: local ? undefined : { rejectUnauthorized: false } });
await client.connect();

const pages = (await client.query(
  `select pdf_page_number, coalesce(normalized_text, raw_text, '') as text
     from textbook_pages where ingestion_run_id = $1 order by pdf_page_number`,
  [runId],
)).rows;
await client.end();
log("pages with text:", pages.length);

// Find the mục lục page (or the page with the most "Bài N" markers); fall back
// to the first ~8 pages concatenated.
const score = (t) => (/(mục|mô)\s*lục/i.test(t) ? 1000 : 0) + (t.match(/\bB[àa]i\s*\d+/gi) || []).length;
const ranked = [...pages].sort((a, b) => score(b.text) - score(a.text));
const best = ranked[0];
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
      { role: "system", content: "Bạn trích mục lục sách giáo khoa từ văn bản OCR (có thể lỗi nhẹ). Chỉ trả JSON hợp lệ." },
      { role: "user", content:
        "Dưới đây là văn bản OCR từ một cuốn sách giáo khoa Việt Nam. Hãy trích danh sách CHƯƠNG và BÀI theo thứ tự, " +
        "sửa lỗi OCR hiển nhiên, bỏ nội dung không phải mục lục. Trả JSON: " +
        "{\"found\": true|false, \"items\":[{\"type\":\"chuong\"|\"bai\",\"title\":\"...\",\"page\":number|null}]}\n\n" + source.slice(0, 12000) },
    ],
  }),
});
if (!res.ok) { log("API error", res.status, (await res.text()).slice(0, 300)); process.exit(1); }
const body = await res.json();
log("--- MODEL OUTPUT ---");
console.log(body.choices?.[0]?.message?.content ?? "(empty)");
