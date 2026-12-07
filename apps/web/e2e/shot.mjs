import { chromium } from "@playwright/test";

const BASE = process.env.SHOT_BASE || "https://web.example.test";
const OUT = process.env.SHOT_OUT || "/private/tmp/claude-501/-Volumes-DATA-1TEACH/e975aaa3-e2ef-4fb1-9da0-8d6877bfe5f9/scratchpad/dashboard.png";

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
await p.goto(`${BASE}/login`, { waitUntil: "networkidle" });
await p.getByLabel(/email/i).fill("demo@example.test").catch(async () => {
  await p.locator('input[type="email"]').fill("demo@example.test");
});
await p.locator('input[type="password"]').fill("Demo@12345");
await p.getByRole("button", { name: /Đăng nhập/i }).click();
await p.waitForURL(/\/dashboard/, { timeout: 30000 }).catch(() => {});
const path = process.env.SHOT_PATH;
if (path) {
  await p.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
}
await p.waitForTimeout(2500);
await p.screenshot({ path: OUT, fullPage: true });
console.log("saved", OUT);
await b.close();
