// Reclaim Storage: delete the rendered page images (…/pages/*.png) from the
// textbooks bucket. These are only for human visual review; the AI grounds on
// OCR text (kept in Postgres). Keeps the source PDFs untouched. DB metadata
// (textbook_pages.rendered_image_path) is left as-is (harmless dangling ref).
//
// Run: cd packages/db && railway run --service web node scripts/cleanup-page-images.mjs
import pg from "pg";

const url = process.env.DATABASE_URL;
const SUPA = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !SUPA || !KEY) { console.error("missing DATABASE_URL / SUPABASE env"); process.exit(1); }
const log = (...a) => console.log("[cleanup]", ...a);

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
const names = (await c.query(
  "select name from storage.objects where bucket_id = 'textbooks' and name like '%/pages/%.png'",
)).rows.map((r) => r.name);
await c.end();

// Safety: only ever delete names that clearly match a page image path.
const safe = names.filter((n) => /\/pages\/[^/]+\.png$/.test(n));
log(`page-image objects to delete: ${safe.length} (of ${names.length} matched)`);
if (safe.length !== names.length) { log("ABORT: some names did not match the strict page pattern"); process.exit(1); }
if (safe.length === 0) { log("nothing to delete."); process.exit(0); }

let deleted = 0;
const BATCH = 500;
for (let i = 0; i < safe.length; i += BATCH) {
  const batch = safe.slice(i, i + BATCH);
  const res = await fetch(`${SUPA}/storage/v1/object/textbooks`, {
    method: "DELETE",
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: batch }),
  });
  if (!res.ok) { log(`batch ${i}-${i + batch.length} FAILED ${res.status}: ${(await res.text()).slice(0, 200)}`); break; }
  const body = await res.json().catch(() => null);
  const n = Array.isArray(body) ? body.length : batch.length;
  deleted += n;
  log(`deleted ${deleted}/${safe.length}`);
}
log(`DONE. Deleted ${deleted} page images. PDFs kept.`);
