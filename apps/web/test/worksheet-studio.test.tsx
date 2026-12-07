// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WorksheetStudio } from "../components/toolkit/worksheet-studio.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const blueprint = {
  schemaVersion: "worksheet-blueprint-v1",
  sourceLessonPlanVersionId: "version-1",
  worksheetType: "PRACTICE",
  sections: [{ id: "s1", title: "Luyện tập", purpose: "Củng cố", questionCount: 1, estimatedMinutes: 15, learningOutcomeIds: ["LO-1"], difficultyMix: { REMEMBER: 1, UNDERSTAND: 0, APPLY: 0, ADVANCED: 0 } }],
  totalQuestionCount: 1,
  estimatedMinutes: 15,
  learningOutcomeIds: ["LO-1"],
  difficultyBalance: { REMEMBER: 1, UNDERSTAND: 0, APPLY: 0, ADVANCED: 0 },
};
const document = {
  version: "1.0",
  metadata: { title: "Phân số – Phiếu học tập", subject: "Toán", grade: 4, worksheet_type: "PRACTICE", target_minutes: 15, variant: null },
  sections: [{ id: "s1", title: "Luyện tập", purpose: "Củng cố", questions: [{ id: "q1", type: "short_answer", prompt: "Tính phân số", answer: "1/2", explanation: "Chia tử cho mẫu", difficulty: "APPLY", estimated_seconds: 30, learning_outcome_ids: ["LO-1"], points: 1, source_refs: [] }] }],
  layout: { paper: "A4", target_pages: 1, student_name_field: true, class_field: true, show_vietnamese_ornament: true },
};

describe("WorksheetStudio", () => {
  it("plans from the visible fallback when the previous lesson version becomes unavailable", async () => {
    const postBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/worksheets?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (url === "/api/worksheets" && init?.method === "POST") {
        postBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ worksheetId: "worksheet-current", revisionNo: 1, blueprint }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    }));
    const oldLesson = { id: "lesson-old", title: "Nguồn cũ", current_version_id: "version-old", version_number: 1 };
    const currentLesson = { id: "lesson-current", title: "Nguồn hiện tại", current_version_id: "version-current", version_number: 1 };
    const view = render(React.createElement(WorksheetStudio, { lessons: [oldLesson, currentLesson], initialVersionId: "version-old" }));

    view.rerender(React.createElement(WorksheetStudio, { lessons: [currentLesson], initialVersionId: "version-current" }));
    const source = screen.getByRole("combobox", { name: "Giáo án" }) as HTMLSelectElement;
    await waitFor(() => expect(source.value).toBe("version-current"));
    fireEvent.click(screen.getByRole("button", { name: /Lập kế hoạch phiếu học tập/ }));

    await waitFor(() => expect(postBodies).toHaveLength(1));
    expect(postBodies[0]).toMatchObject({ sourceType: "LESSON_PLAN", lessonPlanVersionId: "version-current" });
  });

  it("polls a queued plan without replaying the worksheet mutation", async () => {
    vi.useFakeTimers();
    let planPosts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/worksheets?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (url === "/api/worksheets" && init?.method === "POST") {
        planPosts += 1;
        return new Response(JSON.stringify({ jobId: "ai-authoring-job", statusUrl: "/api/ai-jobs/ai-authoring-job" }), { status: 202 });
      }
      if (url.endsWith("/api/ai-jobs/ai-authoring-job")) {
        return new Response(JSON.stringify({ status: "completed", result: { worksheetId: "worksheet-1", revisionNo: 1, blueprint } }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(WorksheetStudio, { lessons: [{ id: "lesson-1", title: "Phân số", current_version_id: "version-1" }] }));
    fireEvent.click(screen.getByRole("button", { name: /Lập kế hoạch phiếu học tập/ }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });

    expect(screen.getByText("Bước 2 · Xem lại kế hoạch")).toBeTruthy();
    expect(planPosts).toBe(1);
  });

  it("names the failing cause and its code in the banner instead of one generic retry line", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/worksheets?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (url === "/api/worksheets" && init?.method === "POST") return new Response(JSON.stringify({ error: "source_invalid" }), { status: 400 });
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    }));

    render(React.createElement(WorksheetStudio, { lessons: [{ id: "lesson-1", title: "Phân số", current_version_id: "version-1" }] }));
    fireEvent.click(screen.getByRole("button", { name: /Lập kế hoạch phiếu học tập/ }));

    const banner = await screen.findByText(/mã lỗi: source_invalid/);
    expect(banner.textContent).toContain("Không tạo được kế hoạch phiếu học tập");
    expect(banner.textContent).toContain("thiếu mục tiêu");
  });

  it("uses teacher-friendly purposes and enforces blueprint-first generation", async () => {
    const posts: Array<{ url: string; body: any }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/worksheets?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (url === "/api/worksheets" && init?.method === "POST") { posts.push({ url, body: JSON.parse(String(init?.body)) }); return new Response(JSON.stringify({ worksheetId: "worksheet-1", revisionNo: 1, blueprint }), { status: 200 }); }
      if (url === "/api/worksheets/worksheet-1/generate") { posts.push({ url, body: null }); return new Response(JSON.stringify({ status: "queued" }), { status: 202 }); }
      if (url === "/api/worksheets/worksheet-1?view=teacher") return new Response(JSON.stringify({ worksheet: { status: "EDITING" }, revision: { revision_no: 2, document } }), { status: 200 });
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    }));

    const rendered = render(React.createElement(WorksheetStudio, { lessons: [{ id: "lesson-1", title: "Phân số", current_version_id: "version-1", version_number: 1 }] }));
    expect(screen.getByRole("heading", { name: "Phiếu học tập" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Khởi động/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Hoạt động nhóm/ })).toBeTruthy();
    expect((screen.getByRole("tab", { name: /SGK/ }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /Lập kế hoạch phiếu học tập/ }));
    expect(await screen.findByText("Bước 2 · Xem lại kế hoạch")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Nội dung câu hỏi 1.1" })).toBeNull();
    expect(posts[0]?.url).toBe("/api/worksheets");
    expect(posts[0]?.body).toMatchObject({ sourceType: "LESSON_PLAN", lessonPlanVersionId: "version-1", worksheetType: "PRACTICE" });

    fireEvent.click(screen.getByRole("button", { name: /Duyệt kế hoạch & tạo phiếu/ }));
    expect(await screen.findByRole("textbox", { name: "Nội dung câu hỏi 1.1" })).toBeTruthy();
    expect(posts.some((entry) => entry.url.endsWith("/generate"))).toBe(true);
    expect(rendered.container.querySelector("[data-worksheet-print-root]")).toBeTruthy();
  });

  it("switches student/teacher view without changing the structured document", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/worksheets?")) return new Response(JSON.stringify({ items: [{ id: "worksheet-1", status: "EDITING" }] }), { status: 200 });
      if (url === "/api/worksheets/worksheet-1?view=teacher") return new Response(JSON.stringify({ worksheet: { status: "EDITING" }, revision: { revision_no: 2, document } }), { status: 200 });
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    }));
    render(React.createElement(WorksheetStudio, { lessons: [{ id: "lesson-1", title: "Phân số", current_version_id: "version-1" }] }));
    expect(await screen.findByRole("textbox", { name: "Nội dung câu hỏi 1.1" })).toBeTruthy();
    expect(screen.getByText("Đáp án:")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Học sinh" }));
    await waitFor(() => expect(screen.queryByText("Đáp án:")).toBeNull());
    expect(screen.getByRole("textbox", { name: "Nội dung câu hỏi 1.1" })).toBeTruthy();
  });

  it("plans from a reviewed SGK lesson instead of a lesson-plan version", async () => {
    const posts: any[] = [];
    const subjectId = "22222222-2222-4222-8222-222222222222";
    const editionId = "33333333-3333-4333-8333-333333333333";
    const lessonId = "44444444-4444-4444-8444-444444444444";
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/textbooks/grounding-options")) return new Response(JSON.stringify({ editions: [{ id: editionId, textbookTitle: "Toán 12", editionLabel: "Kết nối tri thức" }], lessons: [{ id: lessonId, edition_id: editionId, lesson_title: "Đường tiệm cận", lesson_code: "Bài 3", page_start: 42, page_end: 48 }] }), { status: 200 });
      if (url === "/api/worksheets" && init?.method === "POST") { posts.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ worksheetId: "worksheet-sgk", revisionNo: 1, blueprint }), { status: 200 }); }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    }));
    render(React.createElement(WorksheetStudio, { lessons: [], sourceGrades: [{ id: 12, name_vi: "Lớp 12" }], sourceSubjects: [{ id: subjectId, name_vi: "Toán" }] }));
    fireEvent.click(screen.getByRole("tab", { name: /SGK/ }));
    await waitFor(() => expect(screen.getByRole("option", { name: "Toán" })).toBeTruthy());
    fireEvent.change(screen.getByRole("combobox", { name: "Môn SGK" }), { target: { value: subjectId } });
    await waitFor(() => expect(screen.getByRole("option", { name: /Toán 12/ })).toBeTruthy());
    fireEvent.change(screen.getByRole("combobox", { name: "Bộ SGK" }), { target: { value: editionId } });
    fireEvent.change(screen.getByRole("combobox", { name: "Bài trong SGK" }), { target: { value: lessonId } });
    fireEvent.click(screen.getByRole("button", { name: /Lập kế hoạch phiếu học tập/ }));
    expect(await screen.findByText("Bước 2 · Xem lại kế hoạch")).toBeTruthy();
    expect(posts[0]).toMatchObject({ sourceType: "TEXTBOOK", lessonPlanVersionId: null, textbookScope: { gradeId: 12, subjectId, editionId, textbookLessonId: lessonId } });
  });

  it("does not expose uploaded materials as a worksheet source", () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(WorksheetStudio, { lessons: [] }));
    expect(screen.queryByRole("tab", { name: /Tài liệu tải lên/ })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalledWith("/api/materials?status=ready", expect.anything());
  });

  it("plans from a teacher's free description", async () => {
    const posts: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/materials?status=ready") return new Response(JSON.stringify({ grades: [], subjects: [], items: [] }), { status: 200 });
      if (url === "/api/worksheets" && init?.method === "POST") { posts.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ worksheetId: "worksheet-free", revisionNo: 1, blueprint }), { status: 200 }); }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    }));
    render(React.createElement(WorksheetStudio, { lessons: [] }));
    fireEvent.click(screen.getByRole("tab", { name: /Mô tả tự do/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Tên bài mô tả tự do" }), { target: { value: "Đường tiệm cận" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Mô tả nội dung tự do" }), { target: { value: "Học sinh nhận biết và tính tiệm cận ngang, tiệm cận đứng của đồ thị hàm số." } });
    fireEvent.click(screen.getByRole("button", { name: /Lập kế hoạch phiếu học tập/ }));
    expect(await screen.findByText("Bước 2 · Xem lại kế hoạch")).toBeTruthy();
    expect(posts[0]).toMatchObject({ sourceType: "FREE_TEXT", lessonPlanVersionId: null, freeTitle: "Đường tiệm cận", freeGrade: 12, freeSubject: "Toán" });
  });

  it("recovers when a retry sees a worksheet that the worker already completed", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/worksheets?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (url === "/api/worksheets" && init?.method === "POST") return new Response(JSON.stringify({ worksheetId: "worksheet-1", revisionNo: 1, blueprint }), { status: 200 });
      if (url === "/api/worksheets/worksheet-1/generate") return new Response(JSON.stringify({ error: "blueprint_required" }), { status: 409 });
      if (url === "/api/worksheets/worksheet-1?view=teacher") return new Response(JSON.stringify({ worksheet: { status: "EDITING" }, revision: { revision_no: 2, document } }), { status: 200 });
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    }));

    render(React.createElement(WorksheetStudio, { lessons: [{ id: "lesson-1", title: "Phân số", current_version_id: "version-1" }] }));
    fireEvent.click(screen.getByRole("button", { name: /Lập kế hoạch phiếu học tập/ }));
    expect(await screen.findByText("Bước 2 · Xem lại kế hoạch")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Duyệt kế hoạch & tạo phiếu/ }));

    expect(await screen.findByRole("textbox", { name: "Nội dung câu hỏi 1.1" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows an AI rewrite proposal without replacing the question until the teacher accepts it", async () => {
    let rewriteCalls = 0;
    let patchCalls = 0;
    let resolveRewrite!: (response: Response) => void;
    const rewrittenDocument = {
      ...document,
      sections: [{ ...document.sections[0]!, questions: [{ ...document.sections[0]!.questions[0]!, prompt: "Đã diễn đạt lại câu hỏi" }] }],
    };
    const rewriteResponse = new Promise<Response>((resolve) => { resolveRewrite = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/worksheets?")) return new Response(JSON.stringify({ items: [{ id: "worksheet-1", status: "EDITING" }] }), { status: 200 });
      if (url === "/api/worksheets/worksheet-1?view=teacher") return new Response(JSON.stringify({ worksheet: { status: "EDITING" }, revision: { revision_no: 2, document } }), { status: 200 });
      if (url === "/api/worksheets/worksheet-1/questions/q1/rewrite" && init?.method === "POST") {
        rewriteCalls += 1;
        expect(JSON.parse(String(init.body))).toMatchObject({ mode: "suggest" });
        return rewriteResponse;
      }
      if (url === "/api/worksheets/worksheet-1/document" && init?.method === "PATCH") {
        patchCalls += 1;
        return new Response(JSON.stringify({ revisionNo: 3, document: rewrittenDocument }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    }));

    render(React.createElement(WorksheetStudio, { lessons: [{ id: "lesson-1", title: "Phân số", current_version_id: "version-1" }] }));
    expect(await screen.findByRole("textbox", { name: "Nội dung câu hỏi 1.1" })).toBeTruthy();
    const rewriteButton = screen.getAllByRole("button", { name: "AI đề xuất viết lại" })[0]!;
    fireEvent.click(rewriteButton);
    expect((await screen.findByRole("button", { name: "Đang viết lại..." }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(rewriteButton);
    expect(rewriteCalls).toBe(1);

    resolveRewrite(new Response(JSON.stringify({ revisionNo: 3, document: rewrittenDocument }), { status: 200 }));
    expect(await screen.findByText("Đề xuất từ AI")).toBeTruthy();
    expect(screen.getByText("Tính phân số")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Áp dụng đề xuất AI" }));
    expect(await screen.findByText("Đã diễn đạt lại câu hỏi")).toBeTruthy();
    expect(patchCalls).toBe(1);
    expect((screen.getAllByRole("button", { name: "AI đề xuất viết lại" })[0] as HTMLButtonElement).disabled).toBe(false);
  });

  it("renders structured AI questions as readable text and lets a teacher edit the question and answer", async () => {
    const structuredDocument = {
      ...document,
      sections: [{ ...document.sections[0]!, questions: [{ ...document.sections[0]!.questions[0]!, type: "multiple_choice", prompt: { question: "Chọn đáp án đúng.", options: { A: "Phương án A", B: "Phương án B" }, note: "Chọn một đáp án." }, answer: "B" }] }],
    };
    let savedBody: any;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/worksheets?")) return new Response(JSON.stringify({ items: [{ id: "worksheet-1", status: "EDITING" }] }), { status: 200 });
      if (url === "/api/worksheets/worksheet-1?view=teacher") return new Response(JSON.stringify({ worksheet: { status: "EDITING" }, revision: { revision_no: 2, document: structuredDocument } }), { status: 200 });
      if (url === "/api/worksheets/worksheet-1/document" && init?.method === "PATCH") { savedBody = JSON.parse(String(init.body)); return new Response(JSON.stringify({ revisionNo: 3, document: savedBody.document }), { status: 200 }); }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    }));

    render(React.createElement(WorksheetStudio, { lessons: [{ id: "lesson-1", title: "Phân số", current_version_id: "version-1" }] }));
    expect(await screen.findByText("Chọn đáp án đúng.")).toBeTruthy();
    expect(screen.getByText("A. Phương án A")).toBeTruthy();
    expect(screen.queryByText(/\{\"question\"/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa câu hỏi" }));
    expect(screen.getByRole("dialog", { name: "Chỉnh sửa câu hỏi" })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Câu hỏi" }), { target: { value: "Câu hỏi đã chỉnh sửa" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Đáp án" }), { target: { value: "A" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu chỉnh sửa" }));
    expect(await screen.findByText("Câu hỏi đã chỉnh sửa")).toBeTruthy();
    await waitFor(() => expect(savedBody.document.sections[0].questions[0]).toMatchObject({ answer: "A", prompt: { question: "Câu hỏi đã chỉnh sửa", options: { A: "Phương án A", B: "Phương án B" } } }));
  });
});
