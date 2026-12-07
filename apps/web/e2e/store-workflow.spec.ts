import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import JSZip from "jszip";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { E2E_BASE_URL } from "./constants.js";
import {
  captureStoreItemChildren,
  captureStoreItemId,
  readStoreEventSnapshot,
  setStoreTeacherPlan,
  setupStoreWorkflowFixture,
  type StoreBrowserAuth,
  type StoreEventSnapshot,
  type StoreMeasuredEvent,
  type StoreWorkflowFixture,
} from "./local-fixture.js";
import { createStoreMiniAppZip, STORE_MINI_APP_ZIP_SHA256 } from "./fixtures/store-mini-app.js";

const here = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(here, "../.env.local") });

const FREE_MINI_APP_TITLE = "Vòng quay gọi tên";
const FREE_MINI_APP_SLUG = "vong-quay-goi-ten";
const PRO_MINI_APP_SLUG = "o-chu-bi-mat-pro";
const TEMPLATE_TITLE = "Mẫu kế hoạch bài dạy";
const RESOURCE_TITLE = "Bộ học liệu Sinh học";
const SERVICE_TITLE = "Thiết kế slide theo yêu cầu";
const ADMIN_DRAFT_TITLE = "Bộ thẻ Toán lớp 3";

let storeFixture: StoreWorkflowFixture;
let eventBaselines: Record<"freeDemo" | "freeDownload" | "proUpgrade" | "proDownload" | "serviceContact", StoreEventSnapshot>;

function localStoreOptions() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !anonKey || !serviceRoleKey) throw new Error("Store E2E requires the local Supabase URL, anon key, and service-role key");
  return { supabaseUrl, anonKey, serviceRoleKey };
}

async function authenticatedContext(browser: Browser, auth: StoreBrowserAuth): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addCookies(auth.cookies.map(({ name, value }) => ({ name, value, url: E2E_BASE_URL })));
  return context;
}

async function eventSnapshot(itemId: string, eventType: StoreMeasuredEvent): Promise<StoreEventSnapshot> {
  return readStoreEventSnapshot({ ...localStoreOptions(), itemId, userId: storeFixture.teacherUserId, eventType });
}

async function expectEventDelta(before: StoreEventSnapshot, expectedDelta: number): Promise<void> {
  const after = await eventSnapshot(before.itemId, before.eventType);
  const beforeIds = new Set(before.eventIds);
  expect(after.eventIds.filter((id) => !beforeIds.has(id))).toHaveLength(expectedDelta);
  expect(after.eventIds.length - before.eventIds.length).toBe(expectedDelta);
  expect(after.statValue - before.statValue).toBe(expectedDelta);
  expect(after).toMatchObject({ itemId: before.itemId, userId: storeFixture.teacherUserId, eventType: before.eventType });
}

async function verifiedArchive(downloadPath: string): Promise<Buffer> {
  const bytes = fs.readFileSync(downloadPath);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(STORE_MINI_APP_ZIP_SHA256);
  expect(bytes).toEqual(await createStoreMiniAppZip());
  return bytes;
}

function assertCleanConsole(page: Page): () => void {
  const unexpected: string[] = [];
  const onConsole = (message: { type(): string; text(): string }) => {
    if (message.type() === "error" || message.type() === "warning") unexpected.push(`${message.type()}: ${message.text()}`);
  };
  page.on("console", onConsole);
  return () => {
    page.off("console", onConsole);
    expect(unexpected).toEqual([]);
  };
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

async function deleteDraftThroughRoute(context: BrowserContext, itemId: string): Promise<void> {
  const cleanup = await context.newPage();
  await cleanup.goto("/admin/store");
  const status = await cleanup.evaluate(async (id) => (await fetch(`/api/admin/store/items/${id}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: "{}",
  })).status, itemId);
  expect(status).toBe(200);
  await cleanup.close();
}

test.beforeAll(async ({ baseURL }) => {
  storeFixture = await setupStoreWorkflowFixture({ ...localStoreOptions(), baseUrl: baseURL ?? E2E_BASE_URL });
  eventBaselines = {
    freeDemo: await eventSnapshot(storeFixture.freeMiniAppId, "DEMO_OPEN"),
    freeDownload: await eventSnapshot(storeFixture.freeMiniAppId, "DOWNLOAD"),
    proUpgrade: await eventSnapshot(storeFixture.proMiniAppId, "UPGRADE_CLICK"),
    proDownload: await eventSnapshot(storeFixture.proMiniAppId, "DOWNLOAD"),
    serviceContact: await eventSnapshot(storeFixture.serviceId, "CONTACT_ZALO"),
  };
});

test("teacher discovers, demos, and downloads a real Mini App at 1448×1086", async ({ page }) => {
  // Break caught: a published Mini App that cannot complete discovery → isolated demo → real download is not releasable.
  await page.setViewportSize({ width: 1448, height: 1086 });
  const verifyConsole = assertCleanConsole(page);
  await page.goto("/store");
  await expect(page.getByRole("heading", { name: "Kho tiện ích & dịch vụ" })).toBeVisible();
  const resourceResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/store/items" && new URL(response.url()).search === "?type=RESOURCE");
  await page.getByRole("button", { name: "Tài nguyên" }).click();
  expect((await resourceResponse).status()).toBe(200);
  await expect(page).toHaveURL(/\/store\?type=RESOURCE$/u);
  await expect(page.getByRole("link", { name: TEMPLATE_TITLE, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: RESOURCE_TITLE, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Tất cả" }).click();
  await page.getByRole("searchbox", { name: "Tìm trong Kho tiện ích & dịch vụ" }).fill("Vòng quay");
  await expect(page.getByRole("heading", { name: "Kết quả tìm kiếm" })).toBeVisible();
  await page.getByRole("link", { name: FREE_MINI_APP_TITLE, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/store/${FREE_MINI_APP_SLUG}$`, "u"));
  await page.getByRole("button", { name: "Xem demo" }).click();
  const frame = page.frameLocator(`iframe[title="Demo ${FREE_MINI_APP_TITLE}"]`);
  await expect(frame.locator("[data-store-fixture]")).toBeVisible();
  await expect(frame.locator("[data-store-fixture]")).toHaveAttribute("data-ready", "true");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Tải về" }).click();
  const downloaded = await download;
  expect(downloaded.suggestedFilename()).toBe("vong-quay-goi-ten.zip");
  const downloadPath = await downloaded.path();
  if (!downloadPath) throw new Error("Store E2E could not read the downloaded FREE archive");
  const archive = await JSZip.loadAsync(await verifiedArchive(downloadPath));
  expect(Object.keys(archive.files).sort()).toEqual(["HUONG-DAN.txt", "app.js", "index.html", "style.css"]);
  expect(await archive.file("index.html")!.async("string")).toContain("data-store-fixture");
  await expectEventDelta(eventBaselines.freeDemo, 1);
  await expectEventDelta(eventBaselines.freeDownload, 1);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: path.resolve(here, "../output/playwright/store-desktop.png"), fullPage: true });
  verifyConsole();
});

test("Lite and Standard teachers keep preview/demo but receive the Pro upgrade action", async ({ page }) => {
  // Break caught: a non-entitled plan must not surface a Pro download action or lose demo access.
  for (const plan of ["LITE", "STANDARD"] as const) {
    await setStoreTeacherPlan({ ...localStoreOptions(), plan });
    await page.goto(`/store/${PRO_MINI_APP_SLUG}`);
    await expect(page.getByRole("button", { name: "Xem demo" })).toBeVisible();
    const upgrade = page.getByRole("link", { name: "Nâng cấp Pro" });
    await expect(upgrade).toBeVisible();
    await expect(page.getByRole("button", { name: "Tải về" })).toHaveCount(0);
    await upgrade.click();
    await page.waitForURL((url) => url.origin === new URL(E2E_BASE_URL).origin && url.pathname === "/pricing");
    const pricing = new URL(page.url());
    expect(pricing.origin).toBe(new URL(E2E_BASE_URL).origin);
    expect(pricing.pathname).toBe("/pricing");
  }
  await expectEventDelta(eventBaselines.proUpgrade, 1);
});

test("Pro and Team teachers download the included Mini App", async ({ page }) => {
  // Break caught: an enabled Store entitlement that still renders the upgrade path makes paid access unusable.
  for (const plan of ["PRO", "TEAM"] as const) {
    await setStoreTeacherPlan({ ...localStoreOptions(), plan });
    await page.goto(`/store/${PRO_MINI_APP_SLUG}`);
    await expect(page.getByRole("button", { name: "Tải về" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Nâng cấp Pro" })).toHaveCount(0);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Tải về" }).click();
    const downloaded = await download;
    expect(downloaded.suggestedFilename()).toBe("o-chu-bi-mat-pro.zip");
    const downloadPath = await downloaded.path();
    if (!downloadPath) throw new Error(`Store E2E could not read the ${plan} archive`);
    await verifiedArchive(downloadPath);
  }
  await expectEventDelta(eventBaselines.proDownload, 1);
});

test("service contact records through the Store route before the Zalo redirect", async ({ page }) => {
  await page.goto("/store");
  await page.getByRole("link", { name: SERVICE_TITLE, exact: true }).click();
  const redirected = page.waitForRequest((request) => request.url() === "https://zalo.me/1giaovien-e2e");
  await page.route("https://zalo.me/**", (route) => route.abort("blockedbyclient"));
  await page.getByRole("link", { name: "Liên hệ qua Zalo" }).click();
  expect((await redirected).url()).toBe("https://zalo.me/1giaovien-e2e");
  await expectEventDelta(eventBaselines.serviceContact, 1);
});

test("manager creates and deletes a disposable draft through the redesigned routes", async ({ browser }) => {
  const context = await authenticatedContext(browser, storeFixture.reviewerAuth);
  let itemId: string | null = null;
  try {
    const page = await context.newPage();
    const verifyConsole = assertCleanConsole(page);
    await page.goto("/admin/store/new");
    await page.getByLabel("Tên sản phẩm").fill(ADMIN_DRAFT_TITLE);
    await page.getByLabel("Giá (VND)").fill("0");
    await page.getByLabel("Danh mục").selectOption({ label: "Mini Game" });
    await page.getByLabel("Mô tả ngắn").fill("Nháp dữ liệu cục bộ, dùng riêng cho kiểm thử E2E.");
    await page.getByRole("button", { name: "Thêm sản phẩm" }).first().click();
    await expect(page).toHaveURL(/\/admin\/store\/[0-9a-f-]+\/edit\?created=1$/u);
    itemId = new URL(page.url()).pathname.split("/").at(-2) ?? null;
    expect(itemId).toMatch(/^[0-9a-f-]{36}$/iu);
    await expectNoHorizontalOverflow(page);
    verifyConsole();
  } finally {
    if (itemId) await deleteDraftThroughRoute(context, itemId);
    await context.close();
  }
});

test("root Admin publishes a normal product with an arbitrary attachment", async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await authenticatedContext(browser, storeFixture.rootAuth);
  let itemId: string | null = null;
  try {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1448, height: 1086 });
    const verifyConsole = assertCleanConsole(page);
    await page.goto("/admin/store/new");
    await expect(page.getByRole("heading", { name: "Thông tin sản phẩm & dịch vụ" })).toBeVisible();
    await page.screenshot({ path: path.resolve(here, "../output/playwright/store-admin-desktop.png"), fullPage: true });
    await page.getByLabel("Tên sản phẩm").fill("Sản phẩm tệp bất kỳ E2E");
    await page.getByLabel("Giá (VND)").fill("0");
    await page.getByLabel("Danh mục").selectOption({ label: "Mini Game" });
    await page.getByLabel("Mô tả ngắn").fill("Ảnh và tệp đính kèm bất kỳ cho kiểm thử luồng xuất bản.");
    await page.getByLabel("Ảnh sản phẩm").setInputFiles(path.resolve(here, "../public/login-motifs/trong-dong.png"));
    await page.getByLabel("Tệp đính kèm").setInputFiles({ name: "tai-lieu-khong-duoi", mimeType: "application/octet-stream", buffer: Buffer.from("Tệp sản phẩm E2E") });
    const createdResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/admin/store/items" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Thêm & xuất bản" }).first().click();
    const createdPayload = await (await createdResponse).json() as { item?: { id?: string } };
    itemId = createdPayload.item?.id ?? null;
    if (!itemId) throw new Error("Store Admin E2E did not receive the created item id");
    captureStoreItemId(itemId);
    await expect(page.getByRole("status").filter({ hasText: "Đã xuất bản sản phẩm" })).toBeVisible({ timeout: 120_000 });
    await captureStoreItemChildren({ ...localStoreOptions(), itemId });
    await expect(page.getByText("Vòng đời sản phẩm")).toHaveCount(0);
    await expect(page.getByText("Tùy chọn kỹ thuật")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    verifyConsole();
  } finally {
    if (itemId) await captureStoreItemChildren({ ...localStoreOptions(), itemId });
    await context.close();
  }
});

test("reviewer reaches the redesigned catalog and create route", async ({ browser }) => {
  const context = await authenticatedContext(browser, storeFixture.reviewerAuth);
  try {
    const page = await context.newPage();
    const verifyConsole = assertCleanConsole(page);
    await page.goto("/admin/store");
    await expect(page.getByRole("heading", { name: "Sản phẩm & dịch vụ" })).toBeVisible();
    await page.getByRole("link", { name: "Thêm sản phẩm" }).click();
    await expect(page).toHaveURL(/\/admin\/store\/new$/u);
    await expect(page.getByRole("heading", { name: "Thông tin sản phẩm & dịch vụ" })).toBeVisible();
    verifyConsole();
  } finally {
    await context.close();
  }
});

test("mobile Store and Admin form remain usable without horizontal overflow", async ({ browser, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const verifyStoreConsole = assertCleanConsole(page);
  await page.goto("/store");
  await expect(page.getByRole("searchbox", { name: "Tìm trong Kho tiện ích & dịch vụ" })).toBeVisible();
  await page.getByRole("button", { name: "Mini Game" }).click();
  await expect(page.getByRole("link", { name: FREE_MINI_APP_TITLE, exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: path.resolve(here, "../output/playwright/store-mobile.png"), fullPage: true });
  verifyStoreConsole();

  const context = await authenticatedContext(browser, storeFixture.reviewerAuth);
  try {
    const adminPage = await context.newPage();
    await adminPage.setViewportSize({ width: 390, height: 844 });
    const verifyAdminConsole = assertCleanConsole(adminPage);
    await adminPage.goto("/admin/store/new");
    await expect(adminPage.getByRole("heading", { name: "Thông tin sản phẩm & dịch vụ" })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: "Thêm sản phẩm" }).first()).toBeVisible();
    await expectNoHorizontalOverflow(adminPage);
    await adminPage.screenshot({ path: path.resolve(here, "../output/playwright/store-admin-mobile.png"), fullPage: true });
    verifyAdminConsole();
  } finally {
    await context.close();
  }
});
