// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DerivativePage } from "../components/toolkit/derivative-page.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const worksheetContent = {
  schemaVersion: "worksheet-v1",
  sourceLessonPlanVersionId: "version-worksheet-2",
  title: "Phiếu bài tập — Đọc hiểu văn bản",
  instructions: ["Đọc kỹ văn bản trước khi trả lời."],
  sections: [{
    id: "section-1",
    title: "1. Luyện tập",
    tasks: [{ id: "task-1", prompt: "Trình bày ý kiến có căn cứ.", objectiveIds: ["obj-1"] }],
  }],
  answerKey: [{ taskId: "task-1", answer: "Nêu ý kiến và dẫn chứng phù hợp." }],
};

describe("Phiếu bài tập", () => {
  it("submits bounded worksheet options and keeps a student-only preview when the teacher file excludes answers", async () => {
    const postBodies: unknown[] = [];
    const canonicalConfig = {
      sourceDocumentIds: [], sectionCount: 2, grouping: "by_objective", taskCount: 6, difficulty: "advanced", includeAnswerKey: false,
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl = String(input);
      if (requestUrl.startsWith("/api/derivatives?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (requestUrl === "/api/derivatives" && init?.method === "POST") {
        postBodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ derivativeId: "worksheet-output-2", status: "queued", config: canonicalConfig }), { status: 202 });
      }
      if (requestUrl === "/api/derivatives/worksheet-output-2") {
        return new Response(JSON.stringify({ status: "ready", kind: "worksheet", content: worksheetContent, answerKey: null, config: canonicalConfig }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected_request" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(DerivativePage, {
      kind: "worksheet",
      lessons: [{ id: "lesson-1", title: "Đọc hiểu văn bản", current_version_id: "version-worksheet-2", version_number: 2 }],
    }));

    fireEvent.change(screen.getByRole("spinbutton", { name: "Số phần bài tập" }), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Cách nhóm nhiệm vụ" }), { target: { value: "by_objective" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Tối đa nhiệm vụ" }), { target: { value: "6" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Mức độ nhiệm vụ" }), { target: { value: "advanced" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Kèm đáp án trong file giáo viên" }));
    fireEvent.click(screen.getByRole("button", { name: "Tạo phiếu bài tập" }));

    expect(await screen.findByText("Phiếu bài tập — Đọc hiểu văn bản")).toBeTruthy();
    expect(postBodies).toEqual([{ versionId: "version-worksheet-2", kind: "worksheet", config: canonicalConfig }]);
    expect(screen.queryByRole("button", { name: "Xem đáp án" })).toBeNull();
    expect(screen.getByRole("link", { name: "Tải DOCX" }).getAttribute("href")).toBe("/api/derivatives/worksheet-output-2/download?download=1");
  });

  it("lets the teacher revise a printable local preview without changing the immutable source or the downloadable derivative", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith("/api/derivatives?")) {
        return new Response(JSON.stringify({
          items: [{ id: "worksheet-ready", status: "ready", content: worksheetContent, answer_key: worksheetContent.answerKey, config: { sourceDocumentIds: [], sectionCount: 1, grouping: "single_section", taskCount: 1, difficulty: "standard", includeAnswerKey: true } }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected_request" }), { status: 500 });
    }));

    render(React.createElement(DerivativePage, {
      kind: "worksheet",
      lessons: [{ id: "lesson-1", title: "Đọc hiểu văn bản", current_version_id: "version-worksheet-2", version_number: 2 }],
    }));

    const sectionName = await screen.findByRole("textbox", { name: "Tên phần 1" });
    fireEvent.change(sectionName, { target: { value: "Luyện tập mở rộng" } });
    expect((screen.getByRole("textbox", { name: "Tên phần 1" }) as HTMLInputElement).value).toBe("Luyện tập mở rộng");
    expect(screen.getByText("Nguồn giáo án phiên bản 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "In phiếu bài tập" }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Tải DOCX" }).getAttribute("href")).toBe("/api/derivatives/worksheet-ready/download?download=1");
    await waitFor(() => expect(screen.getByText("Tùy chỉnh này chỉ áp dụng khi in xem trước.")).toBeTruthy());
  });
});
