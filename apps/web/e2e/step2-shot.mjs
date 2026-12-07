import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

const here = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(here, "../.env.local") });

const BASE = "http://localhost:3000";
const DIR = "/private/tmp/claude-501/-Volumes-DATA-1GIAOVIEN/57fd291d-aa6f-491e-a2a5-53d2437bdef2/scratchpad";
const PASSWORD = "Demo-Step2-Passw0rd!";
const log = (...a) => console.log("[step2]", ...a);

// ---- seed a confirmed teacher on the LOCAL Supabase (same pattern as e2e global-setup) ----
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceRoleKey) {
  log("missing SUPABASE env in apps/web/.env.local");
  process.exit(1);
}
const email = `demo-step2-${Date.now()}@soanday.test`;
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
const { error: createErr } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
if (createErr) {
  log("createUser error:", createErr.message);
  process.exit(1);
}
log("created confirmed user", email);

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 1100 } });
const p = await ctx.newPage();
p.on("console", (m) => { if (m.type() === "error") log("page-console-error:", m.text()); });

// ---- login ----
await p.goto(`${BASE}/login`, { waitUntil: "networkidle" });
await p.getByLabel("Email").fill(email);
await p.locator('input[aria-label="Mật khẩu"][autocomplete="current-password"]').fill(PASSWORD);
await p.getByRole("button", { name: /Đăng nhập/i }).click();
await p.waitForURL(/\/dashboard/, { timeout: 30000 });
await p.getByRole("link", { name: "Tạo giáo án mới" }).waitFor({ state: "visible", timeout: 15000 });
log("logged in");

// ---- step 1 ----
await p.goto(`${BASE}/lessons/new`, { waitUntil: "networkidle" });
const selects = p.locator("select");
await selects.nth(0).selectOption({ label: "Tiểu học" }).catch(() => {});
await p.waitForTimeout(300);
await selects.nth(1).selectOption({ label: "Lớp 3" }).catch(() => {});
await selects.nth(2).selectOption({ label: "Toán" }).catch(() => {});
await p.locator('input[type="text"]').first().fill("Phép cộng trong phạm vi 1000");
log("step1 filled");

await p.getByRole("button", { name: /Tiếp tục/i }).first().click();
await p.waitForTimeout(1500);
log("url:", p.url());

// ---- step 2: initial (curriculum "tự nạp" rows for Lớp 3 Toán) ----
await p.getByPlaceholder("Mô tả ngắn gọn nội dung, trọng tâm bài dạy...").fill(
  "Phép cộng các số có ba chữ số trong phạm vi 1000, có nhớ một lần."
);
await p.waitForTimeout(600);
await p.screenshot({ path: `${DIR}/step2-A-initial.png`, fullPage: true });
log("A saved (initial + curriculum)");

// ---- click "Nhờ AI đề xuất" ----
await p.getByRole("button", { name: /Nhờ AI đề xuất/i }).click();
await p.waitForSelector("text=AI đề xuất", { timeout: 15000 }).catch(() => log("no AI badge appeared"));
await p.waitForTimeout(800);
await p.screenshot({ path: `${DIR}/step2-B-ai.png`, fullPage: true });
log("B saved (after AI suggest)");

// ---- manual add ----
await p.getByPlaceholder("Tự nhập một yêu cầu cần đạt...").fill(
  "Liên hệ phép cộng với tình huống mua bán thực tế."
);
await p.getByRole("button", { name: /^Thêm$/ }).click();
await p.waitForTimeout(600);
await p.screenshot({ path: `${DIR}/step2-C-manual.png`, fullPage: true });
log("C saved (after manual add)");

// ---- save first draft for reuse ----
const saveBtn = p.getByRole("button", { name: /Lưu dùng lại/i }).first();
if (await saveBtn.count()) {
  await saveBtn.click();
  await p.waitForTimeout(1400);
  await p.screenshot({ path: `${DIR}/step2-D-saved.png`, fullPage: true });
  log("D saved (after save-for-reuse)");
} else {
  log("no save button found");
}

const countText = await p.getByText(/Đã chọn \d+/).first().textContent().catch(() => null);
log("selected badge:", countText);

await b.close();
log("done");
