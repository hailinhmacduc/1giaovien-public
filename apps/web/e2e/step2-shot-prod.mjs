import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

const vars = JSON.parse(
  readFileSync(
    "/private/tmp/claude-501/-Volumes-DATA-1GIAOVIEN/57fd291d-aa6f-491e-a2a5-53d2437bdef2/scratchpad/webvars.json",
    "utf8"
  )
);

const BASE = "https://web.example.test";
const DIR = "/private/tmp/claude-501/-Volumes-DATA-1GIAOVIEN/57fd291d-aa6f-491e-a2a5-53d2437bdef2/scratchpad";
const PASSWORD = "Prod-Smoke-Passw0rd!";
const log = (...a) => console.log("[prod-smoke]", ...a);

const admin = createClient(vars.NEXT_PUBLIC_SUPABASE_URL, vars.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const email = `prod-smoke-${Date.now()}@soanday.test`;
const { error: createErr } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
if (createErr) { log("createUser error:", createErr.message); process.exit(1); }
log("created confirmed cloud user", email);

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 1100 } });
const p = await ctx.newPage();
p.on("console", (m) => { if (m.type() === "error") log("page-console-error:", m.text()); });

await p.goto(`${BASE}/login`, { waitUntil: "networkidle" });
await p.getByLabel("Email").fill(email);
await p.locator('input[aria-label="Mật khẩu"][autocomplete="current-password"]').fill(PASSWORD);
await p.getByRole("button", { name: /Đăng nhập/i }).click();
await p.waitForURL(/\/dashboard/, { timeout: 45000 });
await p.getByRole("link", { name: "Tạo giáo án mới" }).waitFor({ state: "visible", timeout: 20000 });
log("logged in on prod");

await p.goto(`${BASE}/lessons/new`, { waitUntil: "networkidle" });
const selects = p.locator("select");
await selects.nth(0).selectOption({ label: "Tiểu học" }).catch(() => {});
await p.waitForTimeout(400);
await selects.nth(1).selectOption({ label: "Lớp 3" }).catch(() => {});
await selects.nth(2).selectOption({ label: "Toán" }).catch(() => {});
await p.locator('input[type="text"]').first().fill("Phép cộng trong phạm vi 1000");
await p.getByRole("button", { name: /Tiếp tục/i }).first().click();
await p.waitForTimeout(1500);
log("on step 2:", p.url());

await p.getByPlaceholder("Mô tả ngắn gọn nội dung, trọng tâm bài dạy...").fill(
  "Phép cộng các số có ba chữ số trong phạm vi 1000, có nhớ một lần."
);

// LIVE model call via 9router
log("clicking Nhờ AI đề xuất (live model)...");
await p.getByRole("button", { name: /Nhờ AI đề xuất/i }).click();
// Wait for the request to finish: the button label returns from "Đang đề xuất...".
await p.getByText("Đang đề xuất...").waitFor({ state: "hidden", timeout: 90000 }).catch(() => log("still loading after 90s"));
await p.waitForTimeout(1200);
await p.screenshot({ path: `${DIR}/prod-ai.png`, fullPage: true });

// Count actual AI outcome rows via the violet "AI đề xuất" badge span inside list items.
const badgeCount = await p.locator("li span", { hasText: /^AI đề xuất$/ }).count().catch(() => 0);
const selBadge = await p.getByText(/Đã chọn \d+/).first().textContent().catch(() => null);
log("AI outcome rows:", badgeCount, "| selected badge:", selBadge);
const rowTexts = await p.locator("li").filter({ hasText: "AI đề xuất" }).allInnerTexts().catch(() => []);
rowTexts.slice(0, 6).forEach((t, i) => log(`  [${i}]`, t.replace(/\s+/g, " ").slice(0, 100)));

await b.close();
log("done");
