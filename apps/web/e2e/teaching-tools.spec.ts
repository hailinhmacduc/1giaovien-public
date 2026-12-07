import { expect, test } from "@playwright/test";
import { STORAGE_STATE_PATH } from "./constants.js";

/**
 * A bounded release check for the six teaching-tool entries.  It deliberately
 * reuses Playwright's local-only globalSetup account: that setup creates a
 * unique confirmed user and personal organization for each run.  No cloud
 * account or shared demo account is used here.
 *
 * Real BFF ids and unique filenames are removed in afterAll. Keeping cleanup
 * data in the test (rather than in a fixture file) makes a
 * failed local run auditable and prevents test resources from becoming input
 * for a later run.
 */
const cleanup = {
  templateIds: [] as string[],
  materialIds: [] as string[],
  materialFilenames: [] as string[],
  originalSettings: null as unknown,
};

const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";

test.afterAll(async ({ browser }) => {
  const context = await browser.newContext({ storageState: STORAGE_STATE_PATH });
  const page = await context.newPage();
  try {
    await page.goto("/dashboard");
    for (const id of cleanup.templateIds) {
      const status = await page.evaluate(async (templateId) => (await fetch(`/api/templates/${templateId}`, { method: "DELETE" })).status, id);
      if (status !== 204 && status !== 404) throw new Error(`E2E cleanup could not remove template ${id} (${status})`);
    }
    const materialIds = new Set(cleanup.materialIds);
    if (cleanup.materialFilenames.length > 0) {
      const listed = await page.evaluate(async () => {
        const response = await fetch("/api/materials", { cache: "no-store" });
        return { status: response.status, body: await response.json() as { items?: Array<{ id: string; filename: string }> } };
      });
      if (listed.status !== 200) throw new Error(`E2E cleanup could not list local materials (${listed.status})`);
      for (const item of listed.body.items ?? []) {
        if (cleanup.materialFilenames.includes(item.filename)) materialIds.add(item.id);
      }
    }
    for (const id of materialIds) {
      const status = await page.evaluate(async (materialId) => (await fetch(`/api/materials/${materialId}`, { method: "DELETE" })).status, id);
      if (status !== 204 && status !== 404) throw new Error(`E2E cleanup could not remove material ${id} (${status})`);
    }
    if (cleanup.originalSettings) {
      const status = await page.evaluate(async (body) => {
        return (await fetch("/api/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status;
      }, cleanup.originalSettings);
      if (status !== 200) throw new Error(`E2E cleanup could not restore settings (${status})`);
    }
  } finally {
    await context.close();
  }
});

test("teaching-tools: demo sidebar resolves all six UI-only screens without an API write", async ({ browser }) => {
  const context = await browser.newContext({ storageState: undefined });
  const page = await context.newPage();
  const mutatingRequests: string[] = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      mutatingRequests.push(`${request.method()} ${pathname}`);
    }
  });

  try {
    await page.goto("/demo?view=templates");
    const cases = [
      ["Thư viện chia sẻ", "templates", "Khám phá giáo án và tài liệu"],
      ["Đề kiểm tra", "quiz", "Đề kiểm tra"],
      ["Phiếu bài tập", "worksheet", "Phiếu bài tập"],
      ["Kho học liệu", "materials", "Thêm học liệu"],
      ["Cài đặt", "settings", "Cài đặt"],
    ] as const;

    for (const [label, view, heading] of cases) {
      const sidebarLink = page.getByRole("link", { name: label, exact: true });
      await expect(sidebarLink).toHaveAttribute("href", `/demo?view=${view}`);
      await sidebarLink.click();
      await expect(page).toHaveURL(new RegExp(`/demo\\?view=${view}$`));
      await expect(page.getByText(heading, { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "true");
    }

    await page.getByRole("link", { name: "Thư viện chia sẻ", exact: true }).click();
    await page.getByRole("button", { name: "Dùng mẫu", exact: true }).first().click();
    await expect(page.getByRole("status")).toContainText("thao tác minh họa");

    await page.getByRole("link", { name: "Đề kiểm tra", exact: true }).click();
    await page.getByRole("button", { name: "Xem bản demo" }).click();
    await expect(page.getByText("Bạn đang xem bản demo. Khi có giáo án đã lưu, nút này sẽ tạo đầu ra thật.")).toBeVisible();
    await page.getByRole("button", { name: "Xem đáp án" }).click();
    await expect(page.getByText("Đáp án và giải thích")).toBeVisible();
    await page.getByRole("button", { name: "Tải DOCX demo" }).click();
    await page.getByRole("link", { name: "Phiếu bài tập", exact: true }).click();
    await page.getByRole("button", { name: "In phiếu bài tập" }).click();
    await page.getByRole("button", { name: "Tải DOCX demo" }).click();
    await page.getByRole("link", { name: "Kho học liệu", exact: true }).click();
    await page.getByRole("button", { name: "Xem luồng tải lên" }).click();
    await expect(page.getByRole("status")).toContainText("không tải file");
    await page.getByRole("button", { name: "Xem demo" }).first().click();
    await page.getByRole("link", { name: "Cài đặt", exact: true }).click();
    await page.getByRole("button", { name: "Lưu cài đặt" }).click();
    await expect(page.getByRole("status")).toContainText("minh họa");
    expect(mutatingRequests).toEqual([]);
  } finally {
    await context.close();
  }
});

test("teaching-tools: worksheet print renders only the worksheet document", async ({ browser }) => {
  const context = await browser.newContext({ storageState: undefined });
  const page = await context.newPage();
  try {
    await page.goto("/demo?view=worksheet");
    await expect(page.getByRole("heading", { name: "Phiếu bài tập", exact: true }).last()).toBeVisible();

    await page.emulateMedia({ media: "print" });

    await expect(page.getByRole("heading", { name: "Phiếu bài tập — Phép cộng trong phạm vi 100", exact: true })).toBeVisible();
    await expect(page.getByText("Tạo đầu ra có cấu trúc từ phiên bản giáo án đã lưu, có thể xem trước và tải xuống.", { exact: true })).toBeHidden();
    await expect(page.getByText("Chọn nguồn nội dung", { exact: true })).toBeHidden();
    await expect(page.getByRole("spinbutton", { name: "Số phần bài tập" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Tải DOCX demo" })).toBeHidden();
    await expect(page.getByText("Hướng dẫn", { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test("teaching-tools: local authenticated template, material, and settings workflow", async ({ page }) => {
  await page.goto("/templates");
  await expect(page.getByRole("heading", { name: "Thư viện chia sẻ", exact: true })).toBeVisible();

  const template = await page.evaluate(async ({ subjectId }) => {
    const response = await fetch("/api/templates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: `E2E teaching tools ${Date.now()}`,
        description: "Fixture local-only; removed by teaching-tools E2E cleanup.",
        gradeId: 3,
        subjectId,
        educationLevelCode: "primary",
        durationMinutes: 40,
        inputConfig: { topicMode: "free_topic", topic: "Kiểm chứng công cụ" },
        content: null,
      }),
    });
    return { status: response.status, body: await response.json() as { id?: string } };
  }, { subjectId: SUBJECT_ID });
  expect(template.status).toBe(201);
  expect(template.body.id).toMatch(/^[0-9a-f-]{36}$/);
  cleanup.templateIds.push(template.body.id!);

  await page.reload();
  await expect(page.getByText("Fixture local-only; removed by teaching-tools E2E cleanup.")).toBeVisible();
  const apply = page.locator(`a[href="/lessons/new?templateId=${template.body.id}"]`);
  await expect(apply).toHaveAttribute("href", `/lessons/new?templateId=${template.body.id}`);
  await apply.click();
  await expect(page).toHaveURL(new RegExp(`/lessons/new\\?templateId=${template.body.id}$`));

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Cài đặt", exact: true })).toBeVisible();
  await expect(page.getByRole("status", { name: "Đang tải cài đặt…" })).toHaveCount(0);
  cleanup.originalSettings = await page.evaluate(async () => {
    const response = await fetch("/api/settings", { cache: "no-store" });
    const current = await response.json() as any;
    if (!current.profile.fullName.trim()) throw new Error("E2E setup must seed a valid profile display name");
    return {
      profile: { displayName: current.profile.fullName },
      preferences: {
        defaultGradeId: current.preferences.defaultGradeId,
        defaultSubjectId: current.preferences.defaultSubjectId,
        defaultDurationMinutes: current.preferences.defaultDurationMinutes,
        remindLesson: current.preferences.remindLesson,
        curriculumUpdates: current.preferences.curriculumUpdates,
        materialSuggestions: current.preferences.materialSuggestions,
        theme: current.preferences.theme,
      },
    };
  });
  // Any persisted field proves the same BFF round trip; the duration is used
  // because it is a plain input and is restored by the cleanup below.
  await page.getByLabel("Thời lượng").fill("50");
  await page.getByRole("button", { name: "Lưu cài đặt", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Đã lưu lúc");

  await page.goto("/materials");
  await expect(page.getByRole("heading", { name: "Kho học liệu", exact: true })).toBeVisible();
  const materialFilename = `teaching-tools-${Date.now()}.docx`;
  cleanup.materialFilenames.push(materialFilename);
  const uploaded = page.waitForResponse(
    (response) => response.url().includes("/api/materials") && response.request().method() === "POST",
    { timeout: 30_000 },
  );
  await page.getByLabel("Chọn file học liệu").setInputFiles({
    name: materialFilename,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from("UEsDBAoAAAAAAFUsD12Rzx8FKQEAACkBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbDw/eG1sIHZlcnNpb249IjEuMCI/PjxUeXBlcyB4bWxucz0iaHR0cDovL3NjaGVtYXMub3BlbnhtbGZvcm1hdHMub3JnL3BhY2thZ2UvMjAwNi9jb250ZW50LXR5cGVzIj48RGVmYXVsdCBFeHRlbnNpb249InhtbCIvPjxPdmVycmlkZSBQYXJ0TmFtZT0iL3dvcmQvZG9jdW1lbnQueG1sIiBDb250ZW50VHlwZT0iYXBwbGljYXRpb24vdm5kLm9wZW54bWxmb3JtYXRzLW9mZmljZWRvY3VtZW50LndvcmRwcm9jZXNzaW5nbWwuZG9jdW1lbnQubWFpbit4bWwiLz48L1R5cGVzPlBLAwQKAAAAAABVLA9dAAAAAAAAAAAAAAAABQAAAHdvcmQvUEsDBAoAAAAAAFUsD13HmieqwgAAAMIAAAARAAAAd29yZC9kb2N1bWVudC54bWw8P3htbCB2ZXJzaW9uPSIxLjAiPjx3OmJvZHk+PHc6cD48dzpyPjx3OnQ+UGhlYyBraW0gdGjhu60gY2jhu6ljIG7Eg60gZHXhuqFpIGN1dW4gY2jhu6ljLjwvdzp0PjwvdzpyPjwvdzpwPjwvdzpib2R5Pjwvdzpkb2N1bWVudD5QSwECFAAKAAAAAABVLA9dkc8fBSkBAAApAQAAEwAAAAAAAAAAAAAAAAAAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAgIUAAoAAAAAAFUsD10AAAAAAAAAAAAAAAAVAAAAAAAAAAAAEAAAAFoBAAB3b3JkL1BLAgIUAAoAAAAAAFUsD13HmieqwgAAAMIAAAARAAAAAAAAAAAAAAAAAH0BAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAwADALMAAABuAgAAAAA=", "base64"),
  });
  const uploadResponse = await uploaded;
  expect(uploadResponse.status()).toBe(202);
  const body = await uploadResponse.json() as { documentId?: string };
  expect(body.documentId).toMatch(/^[0-9a-f-]{36}$/);
  cleanup.materialIds.push(body.documentId!);
  await expect(page.getByText("Đã sẵn sàng")).toBeVisible({ timeout: 30_000 });
  const downloadLink = page.locator(`a[href="/api/materials/${body.documentId}/download?download=1"]`);
  await expect(downloadLink).toHaveAttribute("href", `/api/materials/${body.documentId}/download?download=1`);
  const [download] = await Promise.all([page.waitForEvent("download"), downloadLink.click()]);
  expect(download.suggestedFilename()).toBe(materialFilename);
});
