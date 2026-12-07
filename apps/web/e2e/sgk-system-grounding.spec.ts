import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureMetadataPath = path.resolve(here, "../.e2e/sgk-system-fixture.json");
let fixtureSubjectId = "";

const FORBIDDEN_TEACHER_COPY = /sẵn sàng|kiểm duyệt|chứng nhận|readiness|ready|review|package|certif|OCR/iu;

const cases = [
  {
    name: "desktop text and formula",
    viewport: { width: 1440, height: 900 },
    query: "ung dung dao ham",
    title: "Ứng dụng đạo hàm",
    pages: "tr. 10–11",
    pageStart: 10,
    pageEnd: 11,
    expectedRefs: ["T1", "T2", "T3", "T4"],
    specialistRef: "T3",
    specialistClaim: /f'\(x\)\s*=\s*2x\s*\+\s*1/u,
    expectedCitations: ["T1 · tr. 10", "T2 · tr. 11", "T3 · tr. 11", "T4 · tr. 11"],
  },
  {
    name: "mobile text and diagram",
    viewport: { width: 390, height: 844 },
    query: "doc bieu do chuyen dong",
    title: "Đọc biểu đồ chuyển động",
    pages: "tr. 20–21",
    pageStart: 20,
    pageEnd: 21,
    expectedRefs: ["T1", "T2", "V1"],
    specialistRef: "V1",
    specialistClaim: /biểu đồ quãng đường theo thời gian/iu,
    expectedCitations: ["T1 · tr. 20", "T2 · tr. 21", "V1 · tr. 21"],
  },
] as const;

test.describe.serial("SGK system grounding", () => {
  test.beforeAll(async () => {
    runFixtureCommand("seed");
    const metadata = JSON.parse(fs.readFileSync(fixtureMetadataPath, "utf8")) as { subjectId?: unknown };
    if (typeof metadata.subjectId !== "string" || metadata.subjectId.length === 0) {
      throw new Error("SGK E2E fixture did not expose its exact subject identity");
    }
    fixtureSubjectId = metadata.subjectId;
  });

  test.afterAll(async () => {
    runFixtureCommand("cleanup");
  });

  for (const acceptance of cases) {
    test(`${acceptance.name}: selects certified SGK and renders grounded citations`, async ({ page }) => {
      await page.setViewportSize(acceptance.viewport);
      const consoleErrors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text());
      });

      await page.goto("/lessons/new");
      await page.getByLabel("Cấp học").selectOption({ label: "THPT" });
      await page.getByLabel("Lớp").selectOption({ label: "Lớp 12" });
      const catalogResponse = page.waitForResponse((response) => (
        response.url().includes("/api/textbooks/grounding-options?grade=12")
          && response.request().method() === "GET"
      ));
      await page.getByLabel("Môn học").selectOption({ value: fixtureSubjectId });
      const catalog = await catalogResponse;
      expect(catalog.status()).toBe(200);
      const catalogBody = await catalog.json() as { lessons?: Array<{ id?: string; edition_id?: string; lesson_title?: string; page_start?: number; page_end?: number }> };
      expect(catalogBody.lessons).toEqual(expect.arrayContaining([
        expect.objectContaining({ lesson_title: acceptance.title, page_start: acceptance.pageStart, page_end: acceptance.pageEnd }),
      ]));
      const exactLesson = catalogBody.lessons?.find((lesson) => lesson.lesson_title === acceptance.title);
      expect(exactLesson?.id).toMatch(/^[0-9a-f-]{36}$/u);

      const titleInput = page.getByLabel("Tên bài dạy");
      await titleInput.fill(acceptance.query);
      const listbox = page.getByRole("listbox");
      await expect(listbox).toBeVisible();
      const selectedOption = listbox.getByRole("option").filter({ hasText: acceptance.title });
      await expect(selectedOption).toContainText("Tái bản 2025");
      await expect(selectedOption).toContainText(acceptance.pages);
      await assertOptionsDoNotOverlap(page);
      await selectedOption.click();
      await expect(titleInput).toHaveValue(acceptance.title);
      await page.getByLabel("Thời lượng").selectOption({ label: "40 phút" });
      await assertTeacherSurface(page, consoleErrors);

      await page.getByRole("button", { name: "Tiếp tục – AI soạn thảo" }).click();
      await expect(page.getByText(`Đã chọn: Toán 12 · Tái bản 2025 · ${acceptance.title}`)).toBeVisible();

      const suggestionResponse = page.waitForResponse((response) => (
        response.url().endsWith("/api/curriculum/suggest")
          && response.request().method() === "POST"
      ));
      await page.getByRole("button", { name: "Nhờ AI đề xuất" }).click();
      const suggestion = await suggestionResponse;
      expect(suggestion.status()).toBe(200);
      const suggestionBody = await suggestion.json() as { items?: Array<{ text_vi?: string; sourceRefs?: string[] }> };
      const items = suggestionBody.items ?? [];
      const suggestedRefs = [...new Set(items.flatMap((item) => item.sourceRefs ?? []))];
      expect(suggestedRefs).toEqual(acceptance.expectedRefs);
      expect(items).toEqual(expect.arrayContaining([
        expect.objectContaining({ text_vi: expect.stringMatching(acceptance.specialistClaim), sourceRefs: [acceptance.specialistRef] }),
      ]));
      await expect(page.getByText(new RegExp(`SGK: ${suggestedRefs[0]}`, "u")).first()).toBeVisible();
      await assertTeacherSurface(page, consoleErrors);

      await page.getByRole("button", { name: "Tiếp tục – AI soạn thảo" }).click();
      const confirmation = page.getByText(
        `SGK: Toán 12 · Tái bản 2025 · ${acceptance.title}`,
      );
      await expect(confirmation).toBeVisible();

      const generationStart = page.waitForResponse((response) => (
        /\/api\/lesson-plans\/[^/]+\/generate$/u.test(new URL(response.url()).pathname)
          && response.request().method() === "POST"
      ));
      const draftCreate = page.waitForResponse((response) => (
        new URL(response.url()).pathname === "/api/lesson-plans" && response.request().method() === "POST"
      ));
      await page.getByRole("button", { name: "Tiếp tục – AI soạn thảo" }).click();
      const draft = await draftCreate;
      expect(draft.status()).toBe(201);
      const draftRequest = draft.request().postDataJSON() as { inputConfig?: { textbookScope?: Record<string, unknown> } };
      expect(draftRequest.inputConfig?.textbookScope).toEqual(expect.objectContaining({
        gradeId: 12,
        subjectId: fixtureSubjectId,
        editionId: exactLesson?.edition_id,
        textbookLessonId: exactLesson?.id,
      }));
      const start = await generationStart;
      expect([200, 202]).toContain(start.status());
      await expect(page).toHaveURL(/\/lessons\/[^/?]+$/u, { timeout: 45_000 });

      const citations = page.getByRole("list", { name: "Nguồn SGK đã kiểm chứng" });
      await expect(citations).toBeVisible({ timeout: 30_000 });
      const renderedCitations = await citations.getByRole("listitem").allTextContents();
      expect(renderedCitations.map((citation) => citation.trim())).toEqual(acceptance.expectedCitations);
      expect(renderedCitations.map((citation) => citation.trim().split(" ")[0])).toEqual(suggestedRefs);
      const lessonId = new URL(page.url()).pathname.split("/").at(-1);
      expect(lessonId).toMatch(/^[0-9a-f-]{36}$/u);
      const generatedLesson = await page.request.get(`/api/lesson-plans/${lessonId}`);
      expect(generatedLesson.status()).toBe(200);
      const generatedBody = await generatedLesson.json() as {
        currentVersion?: { content?: { citations?: Array<{ ref?: string; pageStart?: number; pageEnd?: number }> } };
      };
      const responseCitations = (generatedBody.currentVersion?.content?.citations ?? []).map((citation) => (
        citation.pageStart === citation.pageEnd || citation.pageEnd === undefined
          ? `${citation.ref} · tr. ${citation.pageStart}`
          : `${citation.ref} · tr. ${citation.pageStart}–${citation.pageEnd}`
      ));
      expect(responseCitations).toEqual(acceptance.expectedCitations);
      expect(renderedCitations.map((citation) => citation.trim())).toEqual(responseCitations);
      await assertTeacherSurface(page, consoleErrors);

      const retired = await page.request.get("/admin/sgk-review", { maxRedirects: 0 });
      expect(retired.status()).toBe(404);
      expect(consoleErrors).toEqual([]);
    });
  }
});

async function assertOptionsDoNotOverlap(page: Page): Promise<void> {
  const boxes = await page.getByRole("listbox").getByRole("option").evaluateAll((options) => (
    options.map((option) => {
      const rect = option.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
    })
  ));
  for (let index = 1; index < boxes.length; index += 1) {
    expect(boxes[index]!.top).toBeGreaterThanOrEqual(boxes[index - 1]!.bottom);
  }
  expect(boxes.every((box) => box.left >= 0 && box.right <= page.viewportSize()!.width)).toBe(true);
}

async function assertTeacherSurface(page: Page, consoleErrors: string[]): Promise<void> {
  await expect(page.locator("body")).not.toContainText(FORBIDDEN_TEACHER_COPY);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBe(0);
  expect(consoleErrors).toEqual([]);
}

function runFixtureCommand(action: "seed" | "cleanup"): void {
  execFileSync(
    "pnpm",
    ["--filter", "@soanday/worker", "exec", "tsx", path.join(here, "sgk-system-grounding.fixture.ts"), action],
    { cwd: path.resolve(here, "../../.."), stdio: "inherit" },
  );
}
