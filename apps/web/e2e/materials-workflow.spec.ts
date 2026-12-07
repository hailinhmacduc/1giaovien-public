import { expect, test } from "@playwright/test";

test("teacher uploads, processes, downloads, edits, filters, retries, and deletes private materials", async ({ page }) => {
  await page.goto("/materials");
  await expect(page.getByRole("heading", { name: "Kho học liệu", exact: true })).toBeVisible();
  await expect(page.getByText("Kho học liệu minh họa")).toHaveCount(0);

  await page.getByLabel("Chọn file học liệu").setInputFiles({
    name: "nguon-toan.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from("UEsDBAoAAAAAAFUsD12Rzx8FKQEAACkBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbDw/eG1sIHZlcnNpb249IjEuMCI/PjxUeXBlcyB4bWxucz0iaHR0cDovL3NjaGVtYXMub3BlbnhtbGZvcm1hdHMub3JnL3BhY2thZ2UvMjAwNi9jb250ZW50LXR5cGVzIj48RGVmYXVsdCBFeHRlbnNpb249InhtbCIgQ29udGVudFR5cGU9ImFwcGxpY2F0aW9uL3htbCIvPjxPdmVycmlkZSBQYXJ0TmFtZT0iL3dvcmQvZG9jdW1lbnQueG1sIiBDb250ZW50VHlwZT0iYXBwbGljYXRpb24vdm5kLm9wZW54bWxmb3JtYXRzLW9mZmljZWRvY3VtZW50LndvcmRwcm9jZXNzaW5nbWwuZG9jdW1lbnQubWFpbit4bWwiLz48L1R5cGVzPlBLAwQKAAAAAABVLA9dAAAAAAAAAAAAAAAABQAAAHdvcmQvUEsDBAoAAAAAAFUsD13HmieqwgAAAMIAAAARAAAAd29yZC9kb2N1bWVudC54bWw8P3htbCB2ZXJzaW9uPSIxLjAiPz48dzpkb2N1bWVudCB4bWxuczp3PSJodHRwOi8vc2NoZW1hcy5vcGVueG1sZm9ybWF0cy5vcmcvd29yZHByb2Nlc3NpbmdtbC8yMDA2L21haW4iPjx3OmJvZHk+PHc6cD48dzpyPjx3OnQ+UGhlcCBjb25nIHRyb25nIHBoYW0gdmkgMTAwPC93OnQ+PC93OnI+PC93OnA+PC93OmJvZHk+PC93OmRvY3VtZW50PlBLAQIUAAoAAAAAAFUsD12Rzx8FKQEAACkBAAATAAAAAAAAAAAAAAAAAAAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQACgAAAAAAVSwPXQAAAAAAAAAAAAAAAAUAAAAAAAAAAAAQAAAAWgEAAHdvcmQvUEsBAhQACgAAAAAAVSwPXceaJ6rCAAAAwgAAABEAAAAAAAAAAAAAAAAAfQEAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAADAAMAswAAAG4CAAAAAA==", "base64"),
  });
  await expect(page.getByText("nguon-toan.docx")).toBeVisible();
  await expect(page.locator("span").filter({ hasText: "Đã sẵn sàng" })).toBeVisible({ timeout: 30_000 });

  const downloadLink = page.getByRole("link", { name: "Tải xuống" });
  const [download] = await Promise.all([page.waitForEvent("download"), downloadLink.click()]);
  expect(download.suggestedFilename()).toMatch(/nguon-toan\.docx/i);

  await page.getByRole("button", { name: "Chỉnh sửa nguon-toan.docx" }).click();
  await page.getByLabel("Tên tài liệu").fill("Nguồn dùng chung.docx");
  await page.getByLabel("Khối lớp").selectOption({ label: "Dùng chung" });
  await page.getByLabel("Môn học").selectOption({ label: "Toán" });
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByText("Nguồn dùng chung.docx")).toBeVisible();
  await expect(page.getByText("Toán", { exact: true })).toBeVisible();

  await page.getByRole("textbox", { name: "Tìm kiếm học liệu" }).fill("Toán");
  await page.getByRole("combobox", { name: "Lọc trạng thái" }).selectOption("ready");
  await expect(page.getByText("Nguồn dùng chung.docx")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(hasHorizontalOverflow).toBe(false);

  await page.getByRole("textbox", { name: "Tìm kiếm học liệu" }).fill("");
  await page.getByRole("combobox", { name: "Lọc trạng thái" }).selectOption("all");
  await page.getByLabel("Chọn file học liệu").setInputFiles({
    name: "khong-co-chu.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF"),
  });
  await expect(page.locator("span").filter({ hasText: "Không xử lý được" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Thử lại khong-co-chu.pdf" }).click();
  await expect(page.getByText("Đã đưa tài liệu vào hàng chờ xử lý lại.")).toBeVisible();
  await expect(page.locator("span").filter({ hasText: "Không xử lý được" })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Xóa Nguồn dùng chung.docx" }).click();
  await page.getByRole("button", { name: "Xóa khong-co-chu.pdf" }).click();
  await expect(page.getByText("Nguồn dùng chung.docx")).toHaveCount(0);
  await expect(page.getByText("khong-co-chu.pdf")).toHaveCount(0);
});

test("public demo material interactions never call the materials API", async ({ browser }) => {
  const context = await browser.newContext({ storageState: undefined });
  const page = await context.newPage();
  const materialApiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/materials")) materialApiRequests.push(`${request.method()} ${request.url()}`);
  });
  try {
    await page.goto("/demo?view=materials");
    await expect(page.getByText("Kho học liệu minh họa")).toBeVisible();
    await page.getByRole("button", { name: "Xem luồng tải lên" }).click();
    await page.getByRole("button", { name: "Xóa Toán 3 · Phép cộng trong phạm vi 100.pdf" }).click();
    expect(materialApiRequests).toEqual([]);
  } finally {
    await context.close();
  }
});
