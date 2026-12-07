// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DerivativePage } from "../components/toolkit/derivative-page.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DerivativePage demo mode", () => {
  it("renders a useful quiz preview when there are no saved lessons", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(DerivativePage, { kind: "quiz", lessons: [] }));

    expect(screen.getAllByText("Bản demo")).toHaveLength(2);
    expect(screen.getByText("Đề kiểm tra — Phép cộng trong phạm vi 100")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Xem đáp án" }));
    expect(document.body.textContent).toContain("Đáp án:");
    expect(document.body.textContent).toContain("42");
  });

  it("keeps an eligible selected version, renders a durable failure, and retries the real row", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl = String(input);
      if (requestUrl.startsWith("/api/derivatives?")) {
        return new Response(JSON.stringify({ items: [{ id: "derivative-1", status: "failed", content: null, answer_key: null, config: { sourceDocumentIds: [], questionCount: 7 } }] }), { status: 200 });
      }
      if (requestUrl === "/api/derivatives" && init?.method === "POST") {
        return new Response(JSON.stringify({ derivativeId: "derivative-1", status: "queued" }), { status: 202 });
      }
      if (requestUrl === "/api/derivatives/derivative-1") {
        return new Response(JSON.stringify({
          status: "ready",
          kind: "quiz",
          content: { title: "Đề thật từ phiên bản 2", questions: [] },
          answerKey: [],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected_request" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(DerivativePage, {
      kind: "quiz",
      lessons: [
        { id: "lesson-1", title: "Bài một", current_version_id: "version-1" },
        { id: "lesson-2", title: "Bài hai", current_version_id: "version-2" },
      ],
      initialVersionId: "version-2",
    }));

    expect((screen.getByRole("combobox", { name: "Phiên bản giáo án" }) as HTMLSelectElement).value).toBe("version-2");
    expect(await screen.findByText("Tạo đầu ra thất bại. Bạn có thể thử lại cùng cấu hình.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Đề thật từ phiên bản 2")).toBeTruthy();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/derivatives", expect.objectContaining({ method: "POST" })));
    const post = fetchMock.mock.calls.find((call) => call[0] === "/api/derivatives" && call[1]?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ versionId: "version-2", kind: "quiz", config: { sourceDocumentIds: [], questionCount: 7 } });
  });

  it("carries a newly submitted canonical custom config through failure and retry", async () => {
    const canonicalConfig = {
      sourceDocumentIds: [],
      questionCount: 6,
      questionTypes: ["short_answer"],
      difficultyDistribution: { remember: 50, understand: 50, apply: 0, advanced: 0 },
      includeAnswerKey: false,
    };
    let pollCount = 0;
    const postBodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl = String(input);
      if (requestUrl.startsWith("/api/derivatives?")) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (requestUrl === "/api/derivatives" && init?.method === "POST") {
        postBodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ derivativeId: "custom-derivative", status: "queued", config: canonicalConfig, configHash: "hash-1" }), { status: 202 });
      }
      if (requestUrl === "/api/derivatives/custom-derivative") {
        pollCount += 1;
        if (pollCount === 1) return new Response(JSON.stringify({ status: "failed", errorCode: "storage_upload_failed", config: canonicalConfig, configHash: "hash-1" }), { status: 200 });
        return new Response(JSON.stringify({ status: "ready", kind: "quiz", content: { title: "Đề cấu hình riêng", questions: [] }, answerKey: null, config: canonicalConfig, configHash: "hash-1" }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected_request" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(DerivativePage, {
      kind: "quiz",
      lessons: [{ id: "lesson-custom", title: "Bài cấu hình", current_version_id: "version-custom" }],
      generationConfig: canonicalConfig,
    }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/derivatives?")));
    fireEvent.click(screen.getByRole("button", { name: "Tạo đề kiểm tra" }));
    expect(await screen.findByText("Tạo đầu ra thất bại. Bạn có thể thử lại cùng cấu hình.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Đề cấu hình riêng")).toBeTruthy();

    expect(postBodies).toHaveLength(2);
    expect(postBodies[0]).toMatchObject({ versionId: "version-custom", kind: "quiz", config: canonicalConfig });
    expect(postBodies[1]).toEqual(postBodies[0]);
  });
});
