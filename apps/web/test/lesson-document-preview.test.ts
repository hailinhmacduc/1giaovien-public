import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LessonPlanV1 } from "@soanday/ai-contracts";
import { LessonDocumentPreview, linesToItems } from "../components/editor/lesson-document-preview.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(__dirname, "../../../packages/ai-contracts/fixtures/toan-lop3.json"), "utf8"),
) as { plan: LessonPlanV1 };

describe("LessonDocumentPreview", () => {
  it("renders a readable lesson document without edit controls", () => {
    const markup = renderToStaticMarkup(React.createElement(LessonDocumentPreview, { content: fixture.plan }));

    expect(markup).toContain("GIÁO ÁN");
    expect(markup).toContain(fixture.plan.metadata.title);
    expect(markup).toContain("I. Yêu cầu cần đạt");
    expect(markup).toContain("II. Đồ dùng dạy học");
    expect(markup).toContain("III. Tiến trình bài dạy");
    expect(markup).toContain("IV. Đánh giá");
    expect(markup).toContain("Hoạt động của giáo viên");
    expect(markup).toContain("Tổ chức trò chơi ôn số có ba chữ số.");
    expect(markup).not.toContain("<textarea");
  });

  it("does not create empty list items for empty content", () => {
    const content: LessonPlanV1 = {
      ...fixture.plan,
      preparation: { teacher: [], students: [] },
      assessment: { duringLesson: [], afterLesson: [] },
      assumptions: [],
    };
    const markup = renderToStaticMarkup(React.createElement(LessonDocumentPreview, { content }));

    expect(markup).not.toContain('aria-label="Giáo viên chuẩn bị"');
    expect(markup).not.toContain('aria-label="Học sinh chuẩn bị"');
    expect(markup).not.toContain('aria-label="Đánh giá trong giờ"');
    expect(markup).not.toContain('aria-label="Đánh giá sau bài"');
  });
});

describe("linesToItems", () => {
  it("returns stable keyed items for non-empty lines", () => {
    expect(linesToItems(["A", "B"])).toEqual([
      { text: "A", key: "0-A" },
      { text: "B", key: "1-B" },
    ]);
  });

  it("returns no items for an empty array", () => {
    expect(linesToItems([])).toEqual([]);
  });
});
