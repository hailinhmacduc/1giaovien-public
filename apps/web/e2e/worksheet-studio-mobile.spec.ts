import { expect, test } from "@playwright/test";

test("Phiếu học tập fits a 390px viewport and exposes the teacher-friendly flow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/toolkit/worksheets");
  await expect(page.getByRole("heading", { name: "Phiếu học tập" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Khởi động/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Hoạt động nhóm/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /SGK/ })).toBeDisabled();
  const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width + 1);
});
