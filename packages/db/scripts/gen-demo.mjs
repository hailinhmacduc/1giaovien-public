// Demonstrates EXACTLY what generate-lesson.ts does for grounding: retrieve SGK
// excerpts (retrieveTextbookContext logic) for a grade+subject+query from the DB,
// then have the writer model draft a giáo án anchored to that real SGK content.
// Read-only; prints the retrieved SGK + the grounded lesson plan.
//
// Run: cd packages/db && railway run --service web node scripts/gen-demo.mjs
import pg from "pg";

const url = process.env.DATABASE_URL;
const BASE = process.env.AI_BASE_URL, KEY = process.env.AI_API_KEY, MODEL = process.env.AI_MODEL_WRITER;
if (!url || !BASE || !KEY || !MODEL) { console.error("missing env"); process.exit(1); }
const log = (...a) => console.log("[demo]", ...a);

// Lesson request (as a teacher would enter in the wizard).
const GRADE = 9;
const SUBJECT = "a2fdb7de-c353-4895-b56a-1bfe77732067"; // Công nghệ
const TITLE = "Thị trường lao động kĩ thuật, công nghệ";
const TOPIC = "Khái niệm thị trường lao động; các yếu tố ảnh hưởng; thị trường lao động kĩ thuật, công nghệ tại Việt Nam";

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();

// ---- retrieveTextbookContext (same logic as the deployed worker) ----
const query = `${TITLE} ${TOPIC}`;
const terms = [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1))];
const eds = (await c.query(
  "select e.id from textbook_editions e join textbooks t on t.id=e.textbook_id where t.grade_id=$1 and t.subject_id=$2",
  [GRADE, SUBJECT])).rows.map((r) => r.id);
const pages = (await c.query(
  "select pdf_page_number pg, coalesce(normalized_text, raw_text, '') txt from textbook_pages where edition_id = any($1)",
  [eds])).rows;
await c.end();
const chunks = pages
  .map((p) => ({ pg: p.pg, text: p.txt, score: terms.reduce((s, t) => s + (p.txt.toLowerCase().includes(t) ? 1 : 0), 0) }))
  .filter((p) => p.score > 0 && p.text.trim().length > 200)
  .sort((a, b) => b.score - a.score)
  .slice(0, 6)
  .map((p) => ({ page: p.pg, text: p.text.slice(0, 1400) }));
log(`SGK retrieved: ${chunks.length} doan (tu ${pages.length} trang, ${eds.length} editions)`);
chunks.forEach((ch) => log(`  · trang ${ch.page}: ${ch.text.replace(/\s+/g, " ").slice(0, 90)}...`));

// ---- writer with grounding (same contextPack shape/instruction as generate-lesson) ----
const contextPack = {
  lesson: { title: TITLE, grade: GRADE, subject: "Công nghệ", durationMinutes: 45 },
  topic: TOPIC,
  textbookExcerpts: chunks,
  groundingInstruction:
    "Bám sát nội dung trong textbookExcerpts (trích từ SGK). KHÔNG bịa số liệu/khái niệm/ví dụ ngoài nguồn này. " +
    "Soạn phần đầu giáo án theo Công văn 5512: I. Yêu cầu cần đạt (3-5 mục); II. Hai hoạt động dạy học " +
    "(mỗi hoạt động: mục tiêu, nội dung, sản phẩm) — trích dẫn số liệu/ví dụ cụ thể từ SGK.",
};
log("goi model writer (bam SGK)...");
const res = await fetch(`${BASE}/chat/completions`, {
  method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
  body: JSON.stringify({ model: MODEL, temperature: 0.3, max_tokens: 2200, stream: false,
    messages: [
      { role: "system", content: "Bạn soạn giáo án tiếng Việt bám sát SGK, rõ ràng, có cấu trúc." },
      { role: "user", content: "Soạn giáo án dựa trên dữ liệu sau (input JSON):\n" + JSON.stringify(contextPack) },
    ] }),
});
if (!res.ok) { log("API error", res.status, (await res.text()).slice(0, 200)); process.exit(1); }
const out = (await res.json()).choices?.[0]?.message?.content ?? "(empty)";
console.log("\n================ GIAO AN (AI sinh, bam SGK) ================\n");
console.log(out);
