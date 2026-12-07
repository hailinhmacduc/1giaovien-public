import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.PROD_BASE || "https://deploy.example.test";
const DIR = "/private/tmp/claude-501/-Volumes-DATA-1GIAOVIEN/57fd291d-aa6f-491e-a2a5-53d2437bdef2/scratchpad";
const PASSWORD = "Gen-Grounded-Pass0rd!";
const log = (...a) => console.log("[gen]", ...a);

const SUPA = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPA || !KEY) { log("missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY"); process.exit(1); }
const admin = createClient(SUPA, KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const email = `gen-grounded-${Date.now()}@soanday.test`;
const { error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
if (error) { log("createUser error:", error.message); process.exit(1); }
log("created user", email);

const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1440, height: 1100 } })).newPage();
p.on("console", (m) => { if (m.type() === "error") log("page-err:", m.text().slice(0, 120)); });

await p.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await p.locator('input[type="email"]').first().waitFor({ state: "visible", timeout: 20000 });
await p.locator('input[type="email"]').first().fill(email);
await p.locator('input[type="password"]').first().fill(PASSWORD);
await p.getByRole("button", { name: /Đăng nhập/i }).first().click();
await p.waitForURL(/\/dashboard/, { timeout: 45000 });
await p.waitForTimeout(2000);
log("logged in");

await p.goto(`${BASE}/lessons/new`, { waitUntil: "networkidle" });
const selects = p.locator("select");
await selects.nth(0).selectOption({ label: "THCS" }).catch(() => {});
await p.waitForTimeout(400);
await selects.nth(1).selectOption({ label: "Lớp 9" }).catch(() => {});
await selects.nth(2).selectOption({ label: "Công nghệ" }).catch(() => log("subject 'Công nghệ' not selectable"));
const selectedSubject = await selects.nth(2).inputValue().catch(() => "");
log("selected subject value:", selectedSubject ? selectedSubject.slice(0, 8) : "(none)");
await p.locator('input[type="text"]').first().fill("Thị trường lao động kĩ thuật, công nghệ");
log("step1 filled (Lớp 9 · Công nghệ)");
await p.screenshot({ path: `${DIR}/gen-step1.png`, fullPage: true });
await p.getByRole("button", { name: /Tiếp tục/i }).first().click();
await p.waitForTimeout(1800);
log("after step1 →", p.url(), "| has topic textarea:", await p.getByPlaceholder("Mô tả ngắn gọn nội dung, trọng tâm bài dạy...").count());

await p.getByPlaceholder("Mô tả ngắn gọn nội dung, trọng tâm bài dạy...").fill(
  "Khái niệm thị trường lao động; các yếu tố ảnh hưởng; thị trường lao động kĩ thuật và công nghệ tại Việt Nam."
).catch((e) => log("topic fill failed:", e.message.slice(0, 80)));
await p.waitForTimeout(400);
await p.getByRole("button", { name: /Tiếp tục/i }).first().click();
await p.waitForTimeout(1500);
log("after step2 →", p.url());
await p.screenshot({ path: `${DIR}/gen-step3.png`, fullPage: true });

log("confirming → AI soạn thảo (live model + SGK grounding)...");
await p.getByRole("button", { name: /AI soạn thảo/i }).first().click();
await p.waitForTimeout(2000);
log("after confirm →", p.url());

// Wait for a REAL lesson id (UUID), not /lessons/new.
await p.waitForURL(/\/lessons\/[0-9a-f]{8}-[0-9a-f-]{10,}(\/|$)/, { timeout: 60000 }).catch(() => log("no lesson-id URL yet:", p.url()));
// Then wait for the editor (generation complete → redirects off /generating).
await p.waitForURL(/\/lessons\/[0-9a-f]{8}-[0-9a-f-]{10,}$/, { timeout: 180000 }).catch(() => log("editor URL wait timed out:", p.url()));
log("final url:", p.url());
await p.waitForTimeout(2500);
await p.screenshot({ path: `${DIR}/gen-grounded.png`, fullPage: true });

const text = await p.locator("main").innerText().catch(() => "");
log("lesson text length:", text.length);
const markers = ["thị trường lao động", "Bộ Lao động", "nhu cầu tuyển dụng", "khoa học", "công nghệ", "%", "chuyển dịch", "tuyển dụng"];
const hits = markers.filter((m) => text.toLowerCase().includes(m.toLowerCase()));
log("SGK-specific markers found:", JSON.stringify(hits));
log("--- snippet ---");
console.log(text.slice(0, 1800));

await b.close();
log("done");
