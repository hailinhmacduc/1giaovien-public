// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AiSlideStudio } from "../components/toolkit/ai-slides/ai-slide-studio.js";
import { AiSlideViewer } from "../components/toolkit/ai-slides/ai-slide-viewer.js";

const VERSION_ID = "22222222-2222-4222-8222-222222222222";
const DECK_ID = "11111111-1111-4111-8111-111111111111";
const lessons = [{ id: "lp-1", title: "Bài 21: Tính chất của dãy tỉ số bằng nhau", current_version_id: VERSION_ID, version_number: 1 }];

type Handler = (url: string, init?: RequestInit) => { status?: number; body: unknown } | undefined;

function mockFetch(handler: Handler) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const out = handler(url, init) ?? { status: 404, body: { error: "not_found" } };
    return new Response(JSON.stringify(out.body), { status: out.status ?? 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AiSlideStudio", () => {
  it("chọn giáo án + nhập yêu cầu rồi bấm Tạo slide thì gửi đúng body", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url === "/api/ai-slides" && (!init || init.method === undefined)) return { body: { decks: [] } };
      if (url === "/api/ai-slides" && init?.method === "POST") return { status: 202, body: { deckId: DECK_ID, status: "queued" } };
      if (url === `/api/ai-slides/${DECK_ID}`) return { body: { id: DECK_ID, title: "Bài 21", status: "generating", errorCode: null, revision: 0, prompt: "", slides: [] } };
      return undefined;
    });
    render(<AiSlideStudio lessons={lessons} initialVersionId={VERSION_ID} />);
    fireEvent.change(screen.getByLabelText("Bạn muốn slide thế nào?"), { target: { value: "Hoạt hình vui nhộn, 10 slide" } });
    fireEvent.click(screen.getByRole("button", { name: /Tạo slide/u }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST")!;
    expect(JSON.parse((post[1] as RequestInit).body as string)).toEqual({
      source: { kind: "lesson", versionId: VERSION_ID },
      prompt: "Hoạt hình vui nhộn, 10 slide",
    });
    expect(await screen.findByText(/AI đang thiết kế/u)).toBeTruthy();
  });

  it("hết lượt của gói thì báo bằng tiếng Việt, không lộ mã lỗi", async () => {
    mockFetch((url, init) => {
      if (url === "/api/ai-slides" && init?.method === "POST") return { status: 429, body: { error: { code: "QUOTA_EXHAUSTED", message: "QUOTA_EXHAUSTED" } } };
      if (url === "/api/ai-slides") return { body: { decks: [] } };
      return undefined;
    });
    render(<AiSlideStudio lessons={lessons} initialVersionId={VERSION_ID} />);
    fireEvent.click(screen.getByRole("button", { name: /Tạo slide/u }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("hết lượt tạo slide AI");
    expect(alert.textContent).not.toContain("QUOTA_EXHAUSTED");
  });

  it("chip gợi ý nối thêm vào ô yêu cầu", () => {
    mockFetch((url) => (url === "/api/ai-slides" ? { body: { decks: [] } } : undefined));
    render(<AiSlideStudio lessons={lessons} initialVersionId={VERSION_ID} />);
    fireEvent.click(screen.getByRole("button", { name: "Thêm trò chơi khởi động" }));
    expect((screen.getByLabelText("Bạn muốn slide thế nào?") as HTMLTextAreaElement).value).toContain("Thêm trò chơi khởi động");
  });

  it("bộ slide thất bại thì báo lỗi tiếng Việt và nói rõ đã hoàn lượt", async () => {
    mockFetch((url) => {
      if (url === "/api/ai-slides") return { body: { decks: [{ id: DECK_ID, title: "Bài 21", status: "failed", errorCode: "ai_unavailable", createdAt: "2026-09-24T01:00:00Z" }] } };
      if (url === `/api/ai-slides/${DECK_ID}`) return { body: { id: DECK_ID, title: "Bài 21", status: "failed", errorCode: "ai_unavailable", revision: 0, prompt: "", slides: [] } };
      return undefined;
    });
    render(<AiSlideStudio lessons={lessons} initialVersionId={VERSION_ID} />);
    fireEvent.click(await screen.findByRole("button", { name: /Mở bộ slide Bài 21/u }));
    expect(await screen.findByText(/lượt đã được hoàn lại/iu)).toBeTruthy();
  });

  it("bấm xoá thì hỏi xác nhận trước; Huỷ không xoá, Xoá mới gọi API", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url === "/api/ai-slides") return { body: { decks: [{ id: DECK_ID, title: "Bài 21", status: "ready", errorCode: null, createdAt: "2026-09-24T01:00:00Z" }] } };
      if (url === `/api/ai-slides/${DECK_ID}` && init?.method === "DELETE") return { status: 200, body: { ok: true } };
      return undefined;
    });
    const deletes = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "DELETE").length;
    render(<AiSlideStudio lessons={lessons} initialVersionId={VERSION_ID} />);
    fireEvent.click(await screen.findByRole("button", { name: "Xoá bộ slide Bài 21" }));
    expect(screen.getByRole("heading", { name: "Xoá bộ slide?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Huỷ" }));
    expect(deletes()).toBe(0);
    expect(screen.queryByRole("heading", { name: "Xoá bộ slide?" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Xoá bộ slide Bài 21" }));
    fireEvent.click(screen.getByRole("button", { name: "Xoá" }));
    await waitFor(() => expect(deletes()).toBe(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Mở bộ slide Bài 21/u })).toBeNull());
  });

  it("không còn đường vào phiên bản slide cũ", async () => {
    mockFetch((url) => (url === "/api/ai-slides" ? { body: { decks: [] } } : undefined));
    render(<AiSlideStudio lessons={lessons} initialVersionId={VERSION_ID} />);
    await screen.findByText("Chưa có bộ slide nào.");
    expect(screen.queryByText(/phiên bản cũ/u)).toBeNull();
  });

  it("bộ slide sẵn sàng thì hiện danh sách slide và khung xem trước", async () => {
    mockFetch((url) => {
      if (url === "/api/ai-slides") return { body: { decks: [{ id: DECK_ID, title: "Bài 21", status: "ready", errorCode: null, createdAt: "2026-09-24T01:00:00Z" }] } };
      if (url === `/api/ai-slides/${DECK_ID}`) return {
        body: {
          id: DECK_ID, title: "Bài 21", status: "ready", errorCode: null, revision: 1, prompt: "",
          slides: [
            { id: "s1", title: "Tính chất của dãy tỉ số", texts: [{ slot: "t1", text: "Tính chất của dãy tỉ số" }], hasImage: false, imageReady: false },
            { id: "s2", title: "Bài toán góp vốn", texts: [{ slot: "t1", text: "Bài toán góp vốn" }], hasImage: true, imageReady: true },
          ],
        },
      };
      return undefined;
    });
    render(<AiSlideStudio lessons={lessons} initialVersionId={VERSION_ID} />);
    fireEvent.click(await screen.findByRole("button", { name: /Mở bộ slide Bài 21/u }));
    expect(await screen.findByRole("button", { name: /2\. Bài toán góp vốn/u })).toBeTruthy();
    const frame = document.querySelector("iframe") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe(`/api/ai-slides/${DECK_ID}/render?v=1`);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  });
});

describe("AiSlideViewer — màn chờ AI thiết kế", () => {
  it("hiện khung slide đang dựng với đúng tên bài, các bước thật và thời gian tính từ lúc tạo", async () => {
    const createdAt = new Date(Date.now() - 95_000).toISOString();
    mockFetch((url) => (url === `/api/ai-slides/${DECK_ID}`
      ? { body: { id: DECK_ID, title: "Bài 21: Tính chất của dãy tỉ số bằng nhau", status: "generating", errorCode: null, revision: 0, prompt: "", createdAt, slides: [] } }
      : undefined));
    render(<AiSlideViewer deckId={DECK_ID} />);
    const stage = await screen.findByRole("status", { name: "Tiến trình tạo slide" });
    expect(stage.textContent).toContain("Bài 21: Tính chất của dãy tỉ số bằng nhau");
    const steps = screen.getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(steps.map((t) => t.replace(/\s+/gu, " "))).toEqual(expect.arrayContaining([
      expect.stringContaining("Đọc giáo án"),
      expect.stringContaining("Vẽ tranh minh hoạ"),
    ]));
    // 95 giây sau khi tạo: bước "Viết nội dung" đang chạy, hai bước đầu đã xong.
    expect(screen.getByText("Viết nội dung từng slide").closest("li")?.getAttribute("aria-current")).toBe("step");
    expect(stage.textContent).toMatch(/1 phút 3\d giây/u);
  });
});

describe("AiSlideViewer — sửa chữ", () => {
  function readyDeckFetch(state: { revision: number; texts: Record<string, string>; patches: Array<Record<string, unknown>> }) {
    return mockFetch((url, init) => {
      if (url === `/api/ai-slides/${DECK_ID}` && !init?.method) {
        return { body: { id: DECK_ID, title: "Bài 21", status: "ready", errorCode: null, revision: state.revision, prompt: "", slides: [{ id: "s1", title: state.texts.t1, texts: [{ slot: "t1", text: state.texts.t1 }, { slot: "t2", text: state.texts.t2 }], hasImage: false, imageReady: false }] } };
      }
      if (url === `/api/ai-slides/${DECK_ID}/slides/s1` && init?.method === "PATCH") {
        const body = JSON.parse(init.body as string) as { revision: number; edits: Array<{ slot: string; text: string }> };
        state.patches.push(body);
        if (body.revision !== state.revision) return { status: 409, body: { error: "stale_revision" } };
        for (const edit of body.edits) state.texts[edit.slot] = edit.text;
        state.revision += 1;
        return { body: { status: "ready", revision: state.revision } };
      }
      return undefined;
    });
  }

  it("sửa trực tiếp trên slide hiện nút lưu; bấm Lưu gửi một lần cho cả slide", async () => {
    const state = { revision: 1, texts: { t1: "Tiêu đề", t2: "Nội dung" }, patches: [] as Array<Record<string, unknown>> };
    readyDeckFetch(state);
    render(<AiSlideViewer deckId={DECK_ID} />);
    await screen.findByLabelText("Chữ t1 của slide 1");
    const frame = document.querySelector("iframe") as HTMLIFrameElement;
    window.dispatchEvent(new MessageEvent("message", { data: { type: "deck-slot-edited", slideId: "s1", slot: "t1", text: "Tiêu đề sửa trên slide" }, source: frame.contentWindow }));
    expect(await screen.findByText("1 thay đổi chưa lưu")).toBeTruthy();
    expect((screen.getByLabelText("Chữ t1 của slide 1") as HTMLTextAreaElement).value).toBe("Tiêu đề sửa trên slide");
    fireEvent.change(screen.getByLabelText("Chữ t2 của slide 1"), { target: { value: "Nội dung sửa bên phải" } });
    expect(await screen.findByText("2 thay đổi chưa lưu")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    await waitFor(() => expect(state.texts).toEqual({ t1: "Tiêu đề sửa trên slide", t2: "Nội dung sửa bên phải" }));
    expect(state.patches).toEqual([{ action: "texts", revision: 1, edits: [{ slot: "t1", text: "Tiêu đề sửa trên slide" }, { slot: "t2", text: "Nội dung sửa bên phải" }] }]);
    await waitFor(() => expect(screen.queryByText(/thay đổi chưa lưu/u)).toBeNull());
  });

  it("Huỷ bỏ mọi thay đổi chưa lưu và không gọi API", async () => {
    const state = { revision: 1, texts: { t1: "Tiêu đề", t2: "Nội dung" }, patches: [] as Array<Record<string, unknown>> };
    readyDeckFetch(state);
    render(<AiSlideViewer deckId={DECK_ID} />);
    fireEvent.change(await screen.findByLabelText("Chữ t1 của slide 1"), { target: { value: "Nháp" } });
    fireEvent.click(await screen.findByRole("button", { name: "Huỷ" }));
    expect((screen.getByLabelText("Chữ t1 của slide 1") as HTMLTextAreaElement).value).toBe("Tiêu đề");
    expect(screen.queryByText(/thay đổi chưa lưu/u)).toBeNull();
    expect(state.patches).toEqual([]);
  });

  it("chỉ nhận tin nhắn sửa chữ từ đúng khung slide", async () => {
    const state = { revision: 1, texts: { t1: "Tiêu đề", t2: "Nội dung" }, patches: [] as Array<Record<string, unknown>> };
    readyDeckFetch(state);
    render(<AiSlideViewer deckId={DECK_ID} />);
    await screen.findByLabelText("Chữ t1 của slide 1");
    window.dispatchEvent(new MessageEvent("message", { data: { type: "deck-slot-edited", slideId: "s1", slot: "t1", text: "giả mạo" }, source: window }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByText(/thay đổi chưa lưu/u)).toBeNull();
  });
});
