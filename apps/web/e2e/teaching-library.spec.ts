import { test, expect } from "@playwright/test";

const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";

async function createLibraryLesson(page: import("@playwright/test").Page, title: string): Promise<string> {
  const result = await page.evaluate(async ({ title, subjectId }) => {
    const response = await fetch("/api/lesson-plans", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title,
        gradeId: 3,
        subjectId,
        durationMinutes: 40,
        inputConfig: { topicMode: "free_topic", topic: "Kiểm chứng thao tác kho giáo án" },
      }),
    });
    return { status: response.status, body: await response.json() as { id?: string } };
  }, { title, subjectId: SUBJECT_ID });
  expect(result.status).toBe(201);
  expect(result.body.id).toMatch(/^[0-9a-f-]{36}$/);
  return result.body.id!;
}

async function deleteExactLibraryLesson(page: import("@playwright/test").Page, lessonId: string): Promise<number> {
  return page.evaluate(async (id) => (await fetch(`/api/lesson-plans/${id}`, { method: "DELETE" })).status, lessonId);
}

test("teaching library sidebar opens every delivered tool", async ({ page }) => {
  await page.goto("/dashboard");
  const links = [
    ["Thư viện chia sẻ", "/templates", "Thư viện chia sẻ"],
    ["Slide bài giảng", "/toolkit/slides", "Slide bài giảng"],
    ["Đề kiểm tra", "/toolkit/quizzes", "Đề kiểm tra"],
    ["Phiếu học tập", "/toolkit/worksheets", "Phiếu học tập"],
    ["Kho học liệu", "/materials", "Kho học liệu"],
  ] as const;
  for (const [label, href, heading] of links) {
    const link = page.getByRole("link", { name: label, exact: true });
    await expect(link).toHaveAttribute("href", href);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${href.replaceAll("/", "\\/")}(?:$|\\?)`));
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await page.goto("/dashboard");
  }
  await expect(page.getByText("Sắp có")).toHaveCount(0); // Settings is now delivered too.
});

test("public derivative demo stays UI-only in a real browser", async ({ browser }) => {
  const context = await browser.newContext({ storageState: undefined });
  const page = await context.newPage();
  const derivativeApiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/derivatives")) derivativeApiRequests.push(`${request.method()} ${request.url()}`);
  });
  try {
    await page.goto("/demo?view=quiz");
    await expect(page.getByRole("heading", { name: "Đề kiểm tra", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Xem bản demo" }).click();
    await expect(page.getByText("Bạn đang xem bản demo. Khi có giáo án đã lưu, nút này sẽ tạo đầu ra thật.")).toBeVisible();
    expect(derivativeApiRequests).toEqual([]);
  } finally {
    await context.close();
  }
});

test("teacher views, cancels, and confirms deletion of one isolated library lesson", async ({ page }) => {
  const title = `E2E thao tác kho giáo án ${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  let lessonId: string | undefined;

  try {
    await page.goto("/lessons");
    await expect(page.getByRole("heading", { name: "Kho giáo án", exact: true })).toBeVisible();
    lessonId = await createLibraryLesson(page, title);

    await page.reload();
    const row = page.getByRole("row", { name: new RegExp(title) });
    await expect(row).toBeVisible();

    const view = row.getByRole("link", { name: `Xem giáo án: ${title}`, exact: true });
    await expect(view).toHaveAttribute("href", `/lessons/${lessonId}`);
    await view.click();
    await expect(page).toHaveURL(new RegExp(`/lessons/${lessonId}$`));
    await page.goBack();
    await expect(page).toHaveURL(/\/lessons$/);
    await expect(page.getByRole("row", { name: new RegExp(title) })).toBeVisible();

    await page.getByRole("button", { name: `Xóa giáo án: ${title}`, exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Xác nhận xóa giáo án" })).toBeVisible();
    await page.getByRole("button", { name: "Hủy", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Xác nhận xóa giáo án" })).toHaveCount(0);
    await expect(page.getByRole("row", { name: new RegExp(title) })).toBeVisible();

    await page.getByRole("button", { name: `Xóa giáo án: ${title}`, exact: true }).click();
    const deleted = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/lesson-plans/${lessonId}` && response.request().method() === "DELETE");
    await page.getByRole("button", { name: "Xóa giáo án", exact: true }).click();
    expect((await deleted).status()).toBe(204);
    await expect(page.getByRole("row", { name: new RegExp(title) })).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  } finally {
    if (lessonId) {
      // A failed assertion can interrupt the UI deletion. This fallback names
      // only this run's BFF-created id; 404 means the confirmed UI deletion
      // already completed and is the expected idempotent teardown outcome.
      expect([204, 404]).toContain(await deleteExactLibraryLesson(page, lessonId));
    }
  }
});
