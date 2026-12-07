import { chromium } from "@playwright/test";

const BASE = "https://web.example.test";
const OUT = "/private/tmp/claude-501/-Volumes-DATA-1TEACH/e975aaa3-e2ef-4fb1-9da0-8d6877bfe5f9/scratchpad/editor.png";
const log = (...a) => console.log("[flow]", ...a);

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
const p = await ctx.newPage();

await p.goto(`${BASE}/login`, { waitUntil: "networkidle" });
await p.locator('input[type="email"]').fill("demo@example.test");
await p.locator('input[type="password"]').fill("Demo@12345");
await p.getByRole("button", { name: /Đăng nhập/i }).click();
await p.waitForURL(/\/dashboard/, { timeout: 30000 });
log("logged in");

await p.goto(`${BASE}/lessons/new`, { waitUntil: "networkidle" });
const selects = p.locator("select");
await selects.nth(0).selectOption({ label: "Tiểu học" }).catch(() => {});
await p.waitForTimeout(400);
await selects.nth(1).selectOption({ label: "Lớp 3" }).catch(() => {});
await selects.nth(2).selectOption({ label: "Toán" }).catch(() => {});
await p.locator('input[type="text"]').first().fill("Phép cộng trong phạm vi 1000");
log("step1 filled");

for (let i = 0; i < 4; i++) {
  const btn = p.getByRole("button", { name: /Tiếp tục|Tạo giáo án|AI soạn thảo/i }).first();
  if (await btn.count()) {
    await btn.click().catch(() => {});
    log("clicked advance", i);
    await p.waitForTimeout(1200);
  }
  if (!/\/lessons\/new/.test(p.url())) break;
}
log("after advance url:", p.url());

await p.waitForURL(/\/lessons\/[0-9a-f-]{8,}$/, { timeout: 120000 }).catch(() => {});
log("url now:", p.url());
await p.waitForTimeout(4000);
await p.screenshot({ path: OUT, fullPage: true });
log("saved", OUT, "final url", p.url());
await b.close();
