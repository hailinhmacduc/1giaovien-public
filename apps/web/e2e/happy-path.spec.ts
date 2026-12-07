import { test, expect } from "@playwright/test";

/**
 * Task 17 — core happy-path E2E (maps to pack E01): a signed-in teacher
 * creates a lesson via the wizard, waits for AI generation to finish, edits
 * a field (asserting autosave), then exports a DOCX (asserting the render
 * pipeline completes). Runs against the real stack — Next app + worker +
 * local Supabase + Redis, AI_PROVIDER=fake — via the storage state
 * `global-setup.ts` saved for an already-logged-in teacher.
 */
test("teacher creates → generates → edits → exports DOCX", async ({ page }) => {
  await page.goto("/dashboard");

  await page.getByRole("link", { name: "Tạo giáo án mới" }).click();
  await expect(page).toHaveURL(/\/lessons\/new/);

  // Step 1 · Thông tin bài dạy
  await page.getByLabel("Cấp học").selectOption({ label: "Tiểu học" });
  await page.getByLabel("Lớp").selectOption({ label: "Lớp 3" });
  await page.getByLabel("Môn học").selectOption({ label: "Toán" });
  await page.getByLabel("Tên bài dạy").fill("Phép cộng trong phạm vi 1000");
  // The fake AI provider's fixture plan (Toán lớp 3) sums its activities to
  // exactly 40 minutes — generate-lesson.ts rejects a run whose outline
  // duration doesn't match the requested lesson duration, so 40 is the only
  // value from the allowed set (35/40/45/90) that works with AI_PROVIDER=fake.
  await page.getByLabel("Thời lượng").selectOption({ label: "40 phút" });
  await page.getByRole("button", { name: "Tiếp tục" }).click();

  // Step 2 · Nguồn tham chiếu — describe the lesson content (outcomes optional).
  await page
    .getByLabel("Nội dung bài dạy")
    .fill("Phép cộng các số có ba chữ số trong phạm vi 1000, có nhớ một lần.");
  await page.getByRole("button", { name: "Tiếp tục" }).click();

  // Step 3 · Xác nhận
  await page.getByRole("button", { name: "Tiếp tục – AI soạn thảo", exact: true }).click();

  // Confirm → /lessons/<id>/generating (auto-starts + polls generation) →
  // auto-redirects to /lessons/<id> (the editor) once the run completes.
  // The regex requires no further path segment, so it only matches the
  // final editor URL — not the intermediate .../generating one.
  await expect(page).toHaveURL(/\/lessons\/[^/?]+$/, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Đọc giáo án", exact: true })).toBeVisible({ timeout: 30_000 });

  await expect(page.getByRole("button", { name: "Đọc giáo án", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "GIÁO ÁN", exact: true })).toBeVisible();
  await expect(page.locator("textarea")).toHaveCount(0);

  const viewModeToggle = page.getByRole("group", { name: "Chế độ xem giáo án" });
  await viewModeToggle.getByRole("button", { name: "Chỉnh sửa", exact: true }).click();
  await expect(viewModeToggle.getByRole("button", { name: "Chỉnh sửa", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Hoạt động của giáo viên").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tiến trình bài dạy" })).toBeVisible();

  const teacherActionsField = page.getByLabel("Hoạt động của giáo viên").first();
  await teacherActionsField.fill("GV nêu ví dụ 256 + 427 và hướng dẫn đặt tính.");
  await expect(page.getByText("Đã lưu")).toBeVisible();

  await viewModeToggle.getByRole("button", { name: "Đọc giáo án", exact: true }).click();
  await expect(page.getByRole("heading", { name: "GIÁO ÁN", exact: true })).toBeVisible();
  await expect(page.getByText("GV nêu ví dụ 256 + 427 và hướng dẫn đặt tính.")).toBeVisible();

  await page.getByRole("button", { name: "Xuất DOCX" }).first().click();
  // Both "Đã xuất" (status) and "Tải xuống" (download link) render together
  // once ready, so match either but only assert on the first hit.
  await expect(page.getByText(/Tải xuống|Đã xuất/).first()).toBeVisible({ timeout: 30_000 });

  const downloadLink = page.getByRole("link", { name: "Tải xuống" });
  await expect(downloadLink).toHaveAttribute("href", /^\/api\/artifacts\/[^/]+\/download\?download=1$/);
  const [download] = await Promise.all([page.waitForEvent("download"), downloadLink.click()]);
  expect(download.suggestedFilename()).toMatch(/\.docx$/i);
});
