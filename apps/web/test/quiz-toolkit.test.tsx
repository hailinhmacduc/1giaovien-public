// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DerivativePage } from "../components/toolkit/derivative-page.js";
import { ToolkitSourceBoundary } from "../components/toolkit/toolkit-source-boundary.js";
import { loadToolkitLessonPage, loadToolkitLessonVersions, normalizeToolkitPageInput } from "../lib/toolkit/load-toolkit-lessons.js";
import { queryKeys } from "../lib/client-data/query-keys.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const canonicalConfig = {
  sourceDocumentIds: [],
  questionCount: 3,
  questionTypes: ["multiple_choice", "short_answer", "true_false"],
  difficultyDistribution: { remember: 34, understand: 33, apply: 33, advanced: 0 },
  includeAnswerKey: true,
};

const readyQuiz = {
  schemaVersion: "quiz-v1",
  sourceLessonPlanVersionId: "version-2",
  title: "Đề kiểm tra — Phép cộng",
  questions: [
    { id: "question-1", kind: "multiple_choice", prompt: "Chọn kết quả đúng.", choices: ["42", "43"], correctAnswer: "42", explanation: "Vì 27 cộng 15 bằng 42.", difficulty: "Nhận biết", objectiveIds: ["obj-1"] },
    { id: "question-2", kind: "short_answer", prompt: "Trình bày cách tính.", correctAnswer: "Đặt tính thẳng cột", explanation: "Cần đặt các chữ số cùng hàng thẳng cột.", difficulty: "Thông hiểu", objectiveIds: ["obj-1"] },
    { id: "question-3", kind: "true_false", prompt: "Các chữ số cùng hàng phải thẳng cột.", correctAnswer: "Đúng", explanation: "Đây là quy tắc đặt tính đúng.", difficulty: "Vận dụng", objectiveIds: ["obj-2"] },
  ],
};

describe("Đề kiểm tra", () => {
  it("loads only the selected lesson's RLS-visible immutable versions and generates from the requested historical version", async () => {
    const versionQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      order: vi.fn(async () => ({
        data: [
          { id: "lesson-a-v2", lesson_plan_id: "lesson-a", version_number: 2 },
          { id: "lesson-a-v1", lesson_plan_id: "lesson-a", version_number: 1 },
        ],
        error: null,
      })),
    };
    versionQuery.select.mockReturnValue(versionQuery);
    versionQuery.eq.mockReturnValue(versionQuery);
    const supabase = { from: vi.fn(() => versionQuery) };
    const loaded = await loadToolkitLessonVersions(supabase as never, { id: "lesson-a", title: "Bài A", current_version_id: "lesson-a-v2" });
    expect(versionQuery.eq).toHaveBeenCalledWith("lesson_plan_id", "lesson-a");
    expect(loaded.error).toBeNull();
    expect(loaded.lessons).toEqual([
      { id: "lesson-a", title: "Bài A", current_version_id: "lesson-a-v2", version_number: 2 },
      { id: "lesson-a", title: "Bài A", current_version_id: "lesson-a-v1", version_number: 1 },
    ]);

    const historicalQuiz = { ...readyQuiz, sourceLessonPlanVersionId: "lesson-a-v1", title: "Đề từ bản đóng băng A1" };
    const postBodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl = String(input);
      if (requestUrl.startsWith("/api/derivatives?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (requestUrl === "/api/derivatives" && init?.method === "POST") {
        postBodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ derivativeId: "historical-output", status: "queued", config: canonicalConfig }), { status: 202 });
      }
      if (requestUrl === "/api/derivatives/historical-output") {
        return new Response(JSON.stringify({
          status: "ready",
          kind: "quiz",
          content: historicalQuiz,
          answerKey: historicalQuiz.questions.map(({ id, correctAnswer: answer, explanation }) => ({ id, answer, explanation })),
          config: canonicalConfig,
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected_request" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(DerivativePage, {
      kind: "quiz",
      lessons: loaded.lessons,
      initialVersionId: "lesson-a-v1",
      generationConfig: canonicalConfig,
    }));
    const source = screen.getByRole("combobox", { name: "Phiên bản giáo án" }) as HTMLSelectElement;
    expect(source.value).toBe("lesson-a-v1");
    expect(screen.getByRole("option", { name: "Bài A · phiên bản 1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tạo đề kiểm tra" }));

    expect(await screen.findByText("Đề từ bản đóng băng A1")).toBeTruthy();
    expect(postBodies).toHaveLength(1);
    expect(postBodies[0]).toMatchObject({ versionId: "lesson-a-v1", kind: "quiz" });
    expect(postBodies[0]).not.toMatchObject({ versionId: "lesson-a-v2" });
    expect(postBodies[0]).not.toMatchObject({ versionId: "lesson-b-v1" });
    expect(screen.getByText("Nguồn giáo án phiên bản 1")).toBeTruthy();
  });

  it("bounds toolkit source page/search parameters", () => {
    expect(normalizeToolkitPageInput({ q: "  phép cộng  ", page: -4, limit: 500, selectedVersionId: " version-1 " })).toEqual({
      q: "phép cộng",
      page: 1,
      limit: 50,
      selectedVersionId: "version-1",
    });
    expect(normalizeToolkitPageInput({ page: Number.POSITIVE_INFINITY, limit: Number.NaN })).toMatchObject({ page: 1, limit: 24 });
  });

  it("uses a stable id tiebreaker for bounded source pages", async () => {
    const pageQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      or: vi.fn(),
      order: vi.fn(),
      range: vi.fn(async () => ({ data: [], error: null })),
    };
    pageQuery.select.mockReturnValue(pageQuery);
    pageQuery.eq.mockReturnValue(pageQuery);
    pageQuery.or.mockReturnValue(pageQuery);
    pageQuery.order.mockReturnValue(pageQuery);
    const supabase = { from: vi.fn(() => pageQuery) };

    await loadToolkitLessonPage(supabase as never, { page: 2, limit: 24 });

    expect(pageQuery.order.mock.calls).toEqual([
      ["updated_at", { ascending: false }],
      ["id", { ascending: false }],
    ]);
    expect(pageQuery.range).toHaveBeenCalledWith(24, 47);
  });

  // The source search box is gone; the whole list loads at once. A revalidation
  // is now triggered by picking a different source, which is what a teacher does.
  it("retains unsaved quiz configuration while the source list revalidates", async () => {
    vi.stubGlobal("React", React);
    const lessonA = { id: "lesson-a", title: "PERF cũ", current_version_id: "version-a", version_number: 1 };
    const lessonB = { id: "lesson-b", title: "PERF giáo án", current_version_id: "version-b", version_number: 1 };
    let resolveReload!: (response: Response) => void;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/derivatives?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (url.startsWith("/api/toolkit/lessons?")) {
        const selected = new URL(url, "http://localhost").searchParams.get("selectedVersionId");
        if (selected === "version-b") return new Promise<Response>((resolve) => { resolveReload = resolve; });
        return new Response(JSON.stringify({ lessons: [lessonA, lessonB], page: 1, limit: 50, hasMore: false }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected_request" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={queryClient}><ToolkitSourceBoundary kind="quiz" /></QueryClientProvider>);
    const count = await screen.findByRole("spinbutton", { name: "Số câu hỏi" }) as HTMLInputElement;
    fireEvent.change(count, { target: { value: "17" } });

    // Switching source refetches the list; while that is in flight the unsaved
    // count must survive, and it must still be there once the list settles.
    // The studio paints before the source list lands, so wait for the option to
    // exist — otherwise the select would fall back to "" and never refetch.
    await screen.findByRole("option", { name: "PERF giáo án · phiên bản 1" });
    fireEvent.change(await screen.findByRole("combobox", { name: "Phiên bản giáo án" }), { target: { value: "version-b" } });
    await waitFor(() => expect(resolveReload).toBeTypeOf("function"));
    expect((screen.getByRole("spinbutton", { name: "Số câu hỏi" }) as HTMLInputElement).value).toBe("17");

    resolveReload(new Response(JSON.stringify({ lessons: [lessonB, lessonA], page: 1, limit: 50, hasMore: false }), { status: 200 }));
    expect(await screen.findByRole("option", { name: "PERF giáo án · phiên bản 1" })).toBeTruthy();
    expect((screen.getByRole("spinbutton", { name: "Số câu hỏi" }) as HTMLInputElement).value).toBe("17");
  });

  it("normalizes a stale source id and never generates from an unavailable version", async () => {
    vi.stubGlobal("React", React);
    const lessonA = { id: "lesson-a", title: "Bài còn quyền truy cập", current_version_id: "version-a", version_number: 1 };
    const lessonB = { id: "lesson-b", title: "Bài sắp mất quyền", current_version_id: "version-b", version_number: 1 };
    const toolkitUrls: string[] = [];
    const postBodies: Array<Record<string, unknown>> = [];
    let resolveSearch!: (response: Response) => void;
    let reloadRequested = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/toolkit/lessons?")) {
        toolkitUrls.push(url);
        const params = new URL(url, "http://localhost").searchParams;
        // Second load for the same source: lessonB has since lost access.
        if (params.get("selectedVersionId") === "version-b" && reloadRequested) {
          return new Promise<Response>((resolve) => { resolveSearch = resolve; });
        }
        return new Response(JSON.stringify({ lessons: [lessonB, lessonA], page: 1, limit: 50, hasMore: false }), { status: 200 });
      }
      if (url.startsWith("/api/derivatives?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (url === "/api/derivatives" && init?.method === "POST") {
        postBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ derivativeId: "normalized-output", status: "queued", config: canonicalConfig }), { status: 202 });
      }
      if (url === "/api/derivatives/normalized-output") {
        return new Response(JSON.stringify({
          status: "ready",
          kind: "quiz",
          content: { ...readyQuiz, sourceLessonPlanVersionId: "version-a", title: "Đề từ nguồn hợp lệ" },
          answerKey: [],
          config: canonicalConfig,
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected_request" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(<QueryClientProvider client={queryClient}>
      <ToolkitSourceBoundary kind="quiz" initialVersionId="foreign-version" />
    </QueryClientProvider>);

    const source = await screen.findByRole("combobox", { name: "Phiên bản giáo án" }) as HTMLSelectElement;
    await waitFor(() => expect(source.value).toBe("version-b"));
    await waitFor(() => expect(toolkitUrls.some((url) => new URL(url, "http://localhost").searchParams.get("selectedVersionId") === "version-b")).toBe(true));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Số câu hỏi" }), { target: { value: "17" } });

    // A background revalidation now returns a list without lessonB, standing in
    // for the teacher losing access to it while the page is open.
    reloadRequested = true;
    const before = toolkitUrls.length;
    void queryClient.invalidateQueries({ queryKey: queryKeys.toolkitLessonsRoot });
    await waitFor(() => expect(toolkitUrls.length).toBeGreaterThan(before));
    expect(new URL(toolkitUrls[toolkitUrls.length - 1]!, "http://localhost").searchParams.get("selectedVersionId")).toBe("version-b");
    // The selector stays usable during a background refresh of the same query —
    // it is only disabled while a first load for a new source is in flight.
    expect(source.value).toBe("version-b");
    expect((screen.getByRole("spinbutton", { name: "Số câu hỏi" }) as HTMLInputElement).value).toBe("17");

    resolveSearch(new Response(JSON.stringify({ lessons: [lessonA], page: 1, limit: 50, hasMore: false }), { status: 200 }));
    await waitFor(() => expect(source.value).toBe("version-a"));
    await waitFor(() => expect(source.disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Tạo đề kiểm tra" }));

    await waitFor(() => expect(postBodies).toHaveLength(1));
    expect(postBodies[0]).toMatchObject({ versionId: "version-a", kind: "quiz" });
    expect(postBodies[0]).not.toMatchObject({ versionId: "foreign-version" });
    expect(postBodies[0]).not.toMatchObject({ versionId: "version-b" });
  });

  it("falls back only to the first visible version when a requested version is unavailable", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(DerivativePage, {
      kind: "quiz",
      lessons: [
        { id: "lesson-a", title: "Bài A", current_version_id: "lesson-a-v2", version_number: 2 },
        { id: "lesson-a", title: "Bài A", current_version_id: "lesson-a-v1", version_number: 1 },
      ],
      initialVersionId: "invisible-version",
    }));

    expect((screen.getByRole("combobox", { name: "Phiên bản giáo án" }) as HTMLSelectElement).value).toBe("lesson-a-v2");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("versionId=lesson-a-v2")));
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("invisible-version"));
  });

  it("synchronizes a client-side version prop change before loading status and posting", async () => {
    const postBodies: unknown[] = [];
    const quizFor = (versionId: string, title: string) => ({ ...readyQuiz, sourceLessonPlanVersionId: versionId, title });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl = String(input);
      if (requestUrl.startsWith("/api/derivatives?")) {
        const versionId = new URL(requestUrl, "http://localhost").searchParams.get("versionId") ?? "";
        if (versionId === "version-a") {
          const quiz = quizFor(versionId, "Đề phiên bản A");
          return new Response(JSON.stringify({ items: [{
            id: "output-a",
            status: "ready",
            content: quiz,
            answer_key: quiz.questions.map(({ id, correctAnswer: answer, explanation }) => ({ id, answer, explanation })),
            config: canonicalConfig,
          }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      if (requestUrl === "/api/derivatives" && init?.method === "POST") {
        postBodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ derivativeId: "output-b", status: "queued", config: canonicalConfig }), { status: 202 });
      }
      if (requestUrl === "/api/derivatives/output-b") {
        const quiz = quizFor("version-b", "Đề phiên bản B mới");
        return new Response(JSON.stringify({
          status: "ready",
          content: quiz,
          answerKey: quiz.questions.map(({ id, correctAnswer: answer, explanation }) => ({ id, answer, explanation })),
          config: canonicalConfig,
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected_request" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const lessons = [
      { id: "lesson-1", title: "Bài một", current_version_id: "version-a", version_number: 1 },
      { id: "lesson-1", title: "Bài một", current_version_id: "version-b", version_number: 2 },
    ];
    const view = render(React.createElement(DerivativePage, { kind: "quiz", lessons, initialVersionId: "version-a" }));
    expect(await screen.findByText("Đề phiên bản A")).toBeTruthy();

    fetchMock.mockClear();
    view.rerender(React.createElement(DerivativePage, { kind: "quiz", lessons, initialVersionId: "version-b" }));
    const source = screen.getByRole("combobox", { name: "Phiên bản giáo án" }) as HTMLSelectElement;
    await waitFor(() => expect(source.value).toBe("version-b"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("versionId=version-b")));
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).startsWith("/api/derivatives?")).map((call) => String(call[0]))).toEqual([
      "/api/derivatives?versionId=version-b&kind=quiz",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Tạo đề kiểm tra" }));

    expect(await screen.findByText("Đề phiên bản B mới")).toBeTruthy();
    expect(postBodies).toHaveLength(1);
    expect(postBodies[0]).toMatchObject({ versionId: "version-b", kind: "quiz" });

    fetchMock.mockClear();
    view.rerender(React.createElement(DerivativePage, { kind: "quiz", lessons, initialVersionId: "invisible-version" }));
    await waitFor(() => expect(source.value).toBe("version-a"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("versionId=version-a")));
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("invisible-version"));
  });

  it("keeps an intentional source selection across unrelated rerenders", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const lessons = [
      { id: "lesson-1", title: "Bài một", current_version_id: "version-a", version_number: 1 },
      { id: "lesson-1", title: "Bài một", current_version_id: "version-b", version_number: 2 },
    ];
    const view = render(React.createElement(DerivativePage, { kind: "quiz", lessons, initialVersionId: "version-a" }));
    const source = screen.getByRole("combobox", { name: "Phiên bản giáo án" }) as HTMLSelectElement;
    fireEvent.change(source, { target: { value: "version-b" } });
    await waitFor(() => expect(source.value).toBe("version-b"));

    view.rerender(React.createElement(DerivativePage, { kind: "quiz", lessons: [...lessons], initialVersionId: "version-a" }));
    expect(source.value).toBe("version-b");
  });

  it("never reloads the stale selected version when another load dependency changes with the route target", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const lessons = [
      { id: "lesson-1", title: "Bài một", current_version_id: "version-a", version_number: 1 },
      { id: "lesson-1", title: "Bài một", current_version_id: "version-b", version_number: 2 },
    ];
    const view = render(React.createElement(DerivativePage, { kind: "worksheet", lessons, initialVersionId: "version-a" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/derivatives?versionId=version-a&kind=worksheet"));

    fetchMock.mockClear();
    view.rerender(React.createElement(DerivativePage, { kind: "quiz", lessons, initialVersionId: "version-b" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/derivatives?versionId=version-b&kind=quiz"));
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      "/api/derivatives?versionId=version-b&kind=quiz",
    ]);
  });

  it("submits strict quiz options, retries the same config, and separates student and answer views", async () => {
    const postBodies: unknown[] = [];
    let pollCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl = String(input);
      if (requestUrl.startsWith("/api/derivatives?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (requestUrl === "/api/derivatives" && init?.method === "POST") {
        postBodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ derivativeId: "quiz-output-2", status: "queued", config: canonicalConfig }), { status: 202 });
      }
      if (requestUrl === "/api/derivatives/quiz-output-2") {
        pollCount += 1;
        if (pollCount === 1) return new Response(JSON.stringify({ status: "failed", config: canonicalConfig }), { status: 200 });
        return new Response(JSON.stringify({
          status: "ready",
          kind: "quiz",
          content: readyQuiz,
          answerKey: readyQuiz.questions.map(({ id, correctAnswer: answer, explanation }) => ({ id, answer, explanation })),
          config: canonicalConfig,
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected_request" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(DerivativePage, {
      kind: "quiz",
      lessons: [{ id: "lesson-1", title: "Bài một", current_version_id: "version-2", version_number: 2 }],
    }));

    fireEvent.change(screen.getByRole("spinbutton", { name: "Số câu hỏi" }), { target: { value: "3" } });
    expect(screen.getAllByRole("checkbox", { name: /Trắc nghiệm|Tự luận ngắn|Đúng\/sai/ })).toHaveLength(3);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Nhận biết" }), { target: { value: "34" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Thông hiểu" }), { target: { value: "33" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Vận dụng" }), { target: { value: "33" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Vận dụng cao" }), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo đề kiểm tra" }));

    expect(await screen.findByText("Tạo đầu ra thất bại. Bạn có thể thử lại cùng cấu hình.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Đề kiểm tra — Phép cộng")).toBeTruthy();
    expect(postBodies).toEqual([
      { versionId: "version-2", kind: "quiz", config: canonicalConfig },
      { versionId: "version-2", kind: "quiz", config: canonicalConfig },
    ]);
    expect(screen.getByText("Nguồn giáo án phiên bản 2")).toBeTruthy();
    expect(screen.getByText("Bản dành cho học sinh")).toBeTruthy();
    expect(screen.queryByText(/Đáp án:/)).toBeNull();
    expect(screen.getAllByText("Trắc nghiệm")).toHaveLength(2);
    expect(screen.getAllByText("Tự luận ngắn")).toHaveLength(2);
    expect(screen.getAllByText("Đúng/sai")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Xem đáp án" }));
    expect(screen.getByText("Đáp án và giải thích")).toBeTruthy();
    expect(screen.getByText(/Vì 27 cộng 15 bằng 42/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tải DOCX" }).getAttribute("href")).toBe("/api/derivatives/quiz-output-2/download?download=1");
    expect(screen.getByText("DOCX đã sẵn sàng")).toBeTruthy();
  });

  it("keeps the public quiz demo network-free while changing options and reviewing answers", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(DerivativePage, { kind: "quiz", lessons: [] }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Số câu hỏi" }), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Xem đáp án" }));
    fireEvent.click(screen.getByRole("button", { name: "Xem bản demo" }));

    expect(screen.getByText("Đáp án và giải thích")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns to the student view when the selected source and loaded assessment change", async () => {
    const quizFor = (versionId: string, title: string) => ({ ...readyQuiz, sourceLessonPlanVersionId: versionId, title });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const requestUrl = String(input);
      const versionId = new URL(requestUrl, "http://localhost").searchParams.get("versionId") ?? "";
      const quiz = quizFor(versionId, versionId === "version-1" ? "Đề phiên bản 1" : "Đề phiên bản 2");
      return new Response(JSON.stringify({
        items: [{
          id: `output-${versionId}`,
          status: "ready",
          content: quiz,
          answer_key: quiz.questions.map(({ id, correctAnswer: answer, explanation }) => ({ id, answer, explanation })),
          config: canonicalConfig,
        }],
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(DerivativePage, {
      kind: "quiz",
      lessons: [
        { id: "lesson-1", title: "Bài một", current_version_id: "version-1", version_number: 1 },
        { id: "lesson-1", title: "Bài một", current_version_id: "version-2", version_number: 2 },
      ],
      initialVersionId: "version-1",
    }));

    expect(await screen.findByText("Đề phiên bản 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Xem đáp án" }));
    expect(screen.getByText("Đáp án và giải thích")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Phiên bản giáo án" }), { target: { value: "version-2" } });

    expect(await screen.findByText("Đề phiên bản 2")).toBeTruthy();
    expect(screen.getByText("Bản dành cho học sinh")).toBeTruthy();
    expect(screen.queryByText("Đáp án và giải thích")).toBeNull();
  });

  it("does not silently render quiz-content fallbacks when the persisted answer key is invalid", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      items: [{
        id: "invalid-key-output",
        status: "ready",
        content: readyQuiz,
        answer_key: readyQuiz.questions.map(({ id, correctAnswer: answer }) => ({ id, answer })),
        config: canonicalConfig,
      }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(DerivativePage, {
      kind: "quiz",
      lessons: [{ id: "lesson-1", title: "Bài một", current_version_id: "version-2", version_number: 2 }],
    }));

    expect(await screen.findByText("Đề kiểm tra — Phép cộng")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Xem đáp án" }));
    expect(screen.getByRole("alert").textContent).toBe("Đáp án chưa sẵn sàng hoặc không khớp với đề kiểm tra.");
    expect(screen.queryByText(/Vì 27 cộng 15 bằng 42/)).toBeNull();
  });

  it("renders a valid student-only quiz without an answer toggle or key error", async () => {
    const studentOnlyConfig = { ...canonicalConfig, includeAnswerKey: false };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      items: [{
        id: "student-only-output",
        status: "ready",
        content: readyQuiz,
        answer_key: null,
        config: studentOnlyConfig,
      }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(DerivativePage, {
      kind: "quiz",
      lessons: [{ id: "lesson-1", title: "Bài một", current_version_id: "version-2", version_number: 2 }],
    }));

    expect(await screen.findByText("Đề kiểm tra — Phép cộng")).toBeTruthy();
    expect(screen.getByText("Bản dành cho học sinh")).toBeTruthy();
    expect(screen.getByText("1. Chọn kết quả đúng.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Xem đáp án" })).toBeNull();
    expect(screen.queryByText("Đáp án chưa sẵn sàng hoặc không khớp với đề kiểm tra.")).toBeNull();
    expect(screen.getByRole("link", { name: "Tải DOCX" })).toBeTruthy();
  });

  it("does not post an empty question-kind selection", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(DerivativePage, {
      kind: "quiz",
      lessons: [{ id: "lesson-1", title: "Bài một", current_version_id: "version-2", version_number: 2 }],
    }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    for (const checkbox of screen.getAllByRole("checkbox", { name: /Trắc nghiệm|Tự luận ngắn|Đúng\/sai/ })) fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "Tạo đề kiểm tra" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Chọn ít nhất một dạng câu hỏi.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
