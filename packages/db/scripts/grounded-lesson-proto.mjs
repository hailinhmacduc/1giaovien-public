// Proof of the full RAG loop for ONE book: take a lesson's SGK content (OCR text
// from textbook_pages), and have the AI draft a lesson plan (giáo án) GROUNDED in
// that real textbook content. Read-only; prints the result. Demonstrates that the
// ingested SGK database can serve AI lesson-plan writing.
//
// Run: cd packages/db && railway run --service web node scripts/grounded-lesson-proto.mjs <runId> <lessonTitleNeedle>
import pg from "pg";

const runId = process.argv[2];
const needle = (process.argv[3] || "").toLowerCase();
if (!runId) { console.error("usage: grounded-lesson-proto.mjs <runId> <lessonTitleNeedle>"); process.exit(1); }
const url = process.env.DATABASE_URL;
const BASE = process.env.AI_BASE_URL, KEY = process.env.AI_API_KEY, MODEL = process.env.AI_MODEL_WRITER;
if (!url || !BASE || !KEY || !MODEL) { console.error("missing DATABASE_URL / AI_* env"); process.exit(1); }
const log = (...a) => console.log("[grounded]", ...a);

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

// Build one document; keep only content pages (skip near-empty front matter).
const doc = pages.filter((p) => p.text.length > 300).map((p) => `\n\n[PDF trang ${p.pdf_page_number}]\n${p.text}`).join("");
log("content chars:", doc.length);

// Locate the lesson's content: from the needle to the next "Bài N" header (or a window).
let content = doc;
if (needle) {
  const lower = doc.toLowerCase();
  // The title also appears in the mục lục (a short TOC entry). Pick the
  // occurrence with the LARGEST gap to the next "Bài N" header — that is the
  // real content section, not a one-line TOC entry.
  const occ = [];
  for (let i = lower.indexOf(needle); i >= 0; i = lower.indexOf(needle, i + needle.length)) occ.push(i);
  let best = -1, bestGap = -1;
  for (const i of occ) {
    const after = doc.slice(i + needle.length);
    const nb = after.search(/B[àa]i\s*\d+\.?\s+[A-ZĐÀ-Ỹ]/);
    const gap = nb < 0 ? after.length : nb;
    if (gap > bestGap) { bestGap = gap; best = i; }
  }
  if (best >= 0) {
    content = doc.slice(best, best + needle.length + Math.min(bestGap, 9000));
    log(`occurrences=${occ.length} chosen@${best} gap=${bestGap} | section chars:`, content.length);
  } else {
    content = doc.slice(0, 8000);
    log("needle not found; using first 8000 chars");
  }
}
content = content.slice(0, 10000);

const prompt =
  "Bạn là giáo viên giàu kinh nghiệm, soạn giáo án (KHBD) theo Công văn 5512.\n" +
  "Dưới đây là NỘI DUNG SÁCH GIÁO KHOA (OCR) của một bài học. Hãy soạn phần đầu giáo án cho bài này, " +
  "BÁM SÁT nội dung SGK bên dưới (dùng đúng thuật ngữ, ví dụ, mục trong sách):\n" +
  "1) Tên bài (suy ra từ nội dung)\n2) Yêu cầu cần đạt (3-5 mục)\n3) Chuỗi 3 hoạt động dạy học (mỗi hoạt động: mục tiêu, nội dung, sản phẩm) — trích dẫn chi tiết cụ thể từ SGK.\n\n" +
  "=== NỘI DUNG SGK ===\n" + content;

log("calling writer model with grounded SGK content...");
const res = await fetch(`${BASE}/chat/completions`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
  body: JSON.stringify({
    model: MODEL, temperature: 0.3, max_tokens: 2500, stream: false,
    messages: [
      { role: "system", content: "Bạn soạn giáo án tiếng Việt bám sát SGK. Viết rõ ràng, có cấu trúc." },
      { role: "user", content: prompt },
    ],
  }),
});
if (!res.ok) { log("API error", res.status, (await res.text()).slice(0, 300)); process.exit(1); }
const out = (await res.json()).choices?.[0]?.message?.content ?? "(empty)";
log("--- GIÁO ÁN (grounded in SGK) ---");
console.log(out);
