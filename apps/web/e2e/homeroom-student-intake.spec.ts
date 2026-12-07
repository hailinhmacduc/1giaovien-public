import { expect, test } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { homeroomStudentIntakePngBase64 } from "./homeroom-student-intake.fixture.js";
import { cleanupHomeroomStudentIntakeFixture, type HomeroomStudentIntakeFixture } from "./local-fixture.js";

const here = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(here, "../.env.local") });

const fixturePng = Buffer.from(homeroomStudentIntakePngBase64, "base64");

test("teacher creates a complete student from the header intake link", async ({ page }) => {
  const suffix = crypto.randomUUID();
  const className = `E2E intake ${suffix}`;
  const studentName = `Học sinh ${suffix}`;
  const fixture: Partial<HomeroomStudentIntakeFixture> = {};

  try {
    await page.goto("/dashboard");
    fixture.classId = await page.evaluate(async ({ name }) => {
      const response = await fetch("/api/homeroom/classes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          grade_level: "6",
          school_year: "2026-2027",
          groups: [{ name: "Tổ 1", sort_order: 0 }],
          students: [],
        }),
      });
      if (!response.ok) throw new Error(`create class failed: ${response.status}`);
      return (await response.json()).id as string;
    }, { name: className });

    await page.goto(`/so-chu-nhiem/${fixture.classId}/hoc-sinh`);
    const intakeLink = page.getByRole("link", { name: "Thêm học sinh" });
    await expect(intakeLink).toHaveAttribute("href", `/so-chu-nhiem/${fixture.classId}/hoc-sinh?add=1`);
    await intakeLink.click();
    const intakeDialog = page.getByRole("dialog", { name: "Thêm học sinh" });
    await expect(intakeDialog).toBeVisible();

    await intakeDialog.getByLabel("Họ và tên", { exact: true }).fill(studentName);
    await intakeDialog.getByLabel("Mã học sinh", { exact: true }).fill(`HS-${suffix.slice(0, 8)}`);
    await intakeDialog.getByRole("combobox", { name: "Giới tính", exact: true }).selectOption("female");
    await intakeDialog.getByLabel("Ngày sinh", { exact: true }).fill("2014-09-01");
    await expect(intakeDialog.getByRole("textbox", { name: "Lớp", exact: true })).toHaveValue(className);
    const groupSelect = intakeDialog.getByRole("combobox", { name: "Tổ", exact: true });
    await groupSelect.selectOption({ label: "Tổ 1" });
    fixture.groupId = await groupSelect.inputValue();
    await intakeDialog.getByLabel("Biệt danh / tên gọi", { exact: true }).fill("Bé An");
    await intakeDialog.getByLabel("Đặc điểm nhận dạng", { exact: true }).fill("Đeo kính");
    await intakeDialog.getByLabel("Địa chỉ liên hệ", { exact: true }).fill("12 Đường Mẫu");
    await intakeDialog.getByLabel("Email", { exact: true }).fill("student@example.test");
    await intakeDialog.getByLabel("Số điện thoại", { exact: true }).fill("0900000000");
    await intakeDialog.getByLabel("Ảnh học sinh", { exact: true }).setInputFiles({ name: "student.png", mimeType: "image/png", buffer: fixturePng });
    await intakeDialog.getByLabel("Họ tên phụ huynh", { exact: true }).fill("Nguyễn Văn Bố");
    await intakeDialog.getByLabel("Quan hệ", { exact: true }).fill("Cha");
    await intakeDialog.getByRole("button", { name: "Thêm phụ huynh" }).click();
    await intakeDialog.getByLabel("Họ tên phụ huynh", { exact: true }).nth(1).fill("Trần Thị Mẹ");
    await intakeDialog.getByLabel("Quan hệ", { exact: true }).nth(1).fill("Mẹ");
    const studentCreated = page.waitForResponse((response) => (
      new URL(response.url()).pathname === `/api/homeroom/students/${fixture.classId}`
      && response.request().method() === "POST"
    ));
    await intakeDialog.getByRole("button", { name: "Lưu học sinh" }).click();
    const createResponse = await studentCreated;
    expect(createResponse.status()).toBe(201);
    const created = await createResponse.json() as { id?: string };
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    fixture.studentId = created.id!;

    await expect(page.getByText(studentName)).toBeVisible();
    await page.getByRole("link", { name: "Hồ sơ" }).click();
    await expect(page.getByText("Bé An")).toBeVisible();
    await expect(page.getByText("Đeo kính")).toBeVisible();
    await expect(page.getByText("12 Đường Mẫu")).toBeVisible();
    await expect(page.getByText("Nguyễn Văn Bố")).toBeVisible();
    await expect(page.getByText("Trần Thị Mẹ")).toBeVisible();
    await expect(page.getByRole("img", { name: `Ảnh của ${studentName}` })).toBeVisible();
  } finally {
    if (fixture.classId && fixture.groupId && fixture.studentId) {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceRoleKey) {
        throw new Error("E2E homeroom intake cleanup: local Supabase credentials are unavailable");
      }
      await cleanupHomeroomStudentIntakeFixture({
        supabaseUrl,
        serviceRoleKey,
        fixture: fixture as HomeroomStudentIntakeFixture,
      });
    }
  }
});
