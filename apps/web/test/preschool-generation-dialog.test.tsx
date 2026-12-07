// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GenerationDialog } from "../components/preschool/generation-dialog.js";
import { PreschoolWorkspace } from "../components/preschool/preschool-workspace.js";

const userId = "0d154c8b-07aa-462b-a899-bffc4119c96d";
const runId = "82a38df5-c3f3-4e90-a6ee-5d8267d9bcd1";
let storage = new Map<string, string>();
const draft = {
  title: "Bé khám phá cây xanh",
  ageGroup: "4-5" as const,
  kind: "activity" as const,
  content: {
    schemaVersion: "preschool-plan-v2" as const,
    theme: "Cây xanh",
    domain: "cognitive" as const,
    durationMinutes: 25,
    objectives: "Trẻ quan sát và mô tả cây.",
    preparation: "Tranh cây xanh.",
    steps: [{
      title: "Khám phá",
      description: "Cô cùng trẻ quan sát.",
      teacherSupport: "Cô gợi mở.",
      childExperience: "Trẻ quan sát.",
      observationCue: "Cách trẻ mô tả.",
    }],
    observations: "Ghi nhận sự tham gia, không xếp hạng.",
    expectedOutcomes: "Trẻ mô tả được một đặc điểm.",
    childContext: "Trẻ thích quan sát vật thật.",
    organization: "Nhóm nhỏ.",
    safetyAndInclusion: "Vật liệu an toàn và hỗ trợ theo khả năng.",
    familyConnection: "Quan sát cây cùng gia đình.",
    evaluationAndAdjustment: "Điều chỉnh câu hỏi sau quan sát.",
  },
  scheduledDate: null,
  scheduledTime: null,
};

function response(status: number, run: Partial<{
  id: string;
  planId: string | null;
  status: "queued" | "running" | "completed" | "failed";
  result: typeof draft | null;
  error: string | null;
  source: "fake" | "ai";
  expiresAt: string;
}> = {}) {
  return Response.json({
    run: {
      id: runId,
      planId: null,
      status: "queued",
      result: null,
      error: null,
      source: "ai",
      expiresAt: "2026-09-13T12:30:00.000Z",
      ...run,
    },
  }, { status });
}

function fillAndSubmit(topic = "Cây xanh") {
  const next = screen.queryByRole("button", { name: "Tiếp tục" });
  if (next) fireEvent.click(next);
  fireEvent.change(screen.getByLabelText("Chủ đề"), { target: { value: topic } });
  fireEvent.click(screen.getByRole("radio", { name: "Phát triển nhận thức" }));
  fireEvent.click(screen.getByRole("button", { name: "Tạo giáo án" }));
}

beforeEach(() => {
  storage = new Map();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
      clear: () => storage.clear(),
    },
  });
  vi.stubGlobal("crypto", { randomUUID: () => runId });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("preschool AI generation dialog", () => {
  it("retries an ambiguous POST with the identical idempotency key and serialized body", async () => {
    const writes: Array<{ body: string; key: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      writes.push({
        body: String(init.body),
        key: new Headers(init.headers).get("Idempotency-Key") ?? "",
      });
      return writes.length === 1
        ? new Response("{}", { status: 503 })
        : response(202, { status: "queued" });
    }));

    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    fillAndSubmit();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Thử gửi lại đúng yêu cầu" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual(writes[0]);
    expect(JSON.parse(writes[0]!.body)).toEqual({
      topic: "Cây xanh",
      ageGroup: "4-5",
      kind: "activity",
      domain: "cognitive",
      durationMinutes: 25,
      objectives: "",
      materials: "",
      notes: "",
      programFramework: "current-vietnam-preschool",
      className: "",
      expectedOutcomes: "",
      childContext: "",
      organization: "",
      safetyAndInclusion: "",
      localRequirements: "",
    });
  });

  it("guides the teacher through three visual steps and keeps optional context folded", () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(202, { status: "queued" })));
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    expect(screen.getByText(/Chương trình GDMN hiện hành/i)).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Kế hoạch hoạt động (giáo án)" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Kế hoạch chủ đề" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Kế hoạch ngày" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Mẫu giáo 4–5 tuổi" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));
    fireEvent.click(screen.getByRole("button", { name: "Gợi ý: Động vật" }));
    expect((screen.getByLabelText("Chủ đề") as HTMLInputElement).value).toBe("Động vật");
    fireEvent.click(screen.getByRole("radio", { name: "30 phút" }));
    expect((screen.getByLabelText("Số phút") as HTMLInputElement).value).toBe("30");
    fireEvent.click(screen.getByRole("button", { name: "Thêm chi tiết" }));
    expect(screen.getByText("Mục tiêu & kết quả mong đợi")).toBeTruthy();
    expect(screen.getByLabelText("Khả năng, hứng thú và nhu cầu của trẻ")).toBeTruthy();
    expect(screen.getByLabelText("An toàn và hỗ trợ cá nhân")).toBeTruthy();
    expect(screen.queryByLabelText("Đã điền")).toBeNull();
    fireEvent.change(screen.getByLabelText("Kết quả mong đợi"), { target: { value: "Trẻ gọi tên con vật." } });
    expect(screen.getByLabelText("Đã điền")).toBeTruthy();
  });

  it("shows an honest waiting screen instead of the form while the run is queued or running", async () => {
    vi.useFakeTimers();
    let status: "queued" | "running" = "queued";
    vi.stubGlobal("fetch", vi.fn(async () => response(202, { status })));
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    fillAndSubmit();
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toContain("Đang xếp hàng"));
    expect(screen.queryByLabelText("Chủ đề")).toBeNull();
    expect(screen.getByRole("heading", { name: "Cây xanh" })).toBeTruthy();
    status = "running";
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toContain("AI đang viết giáo án"));
  });

  it("hands a completed draft to the existing editor only after explicit review", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(200, {
      status: "completed",
      result: draft,
      source: "ai",
    })));
    const onDraft = vi.fn();
    const onClose = vi.fn();
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={onClose} onDraft={onDraft} />);
    fillAndSubmit();
    await screen.findByRole("button", { name: "Xem lại và chỉnh sửa" });
    expect(onDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Xem lại và chỉnh sửa" }));
    expect(onDraft).toHaveBeenCalledWith(draft);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("opens the already saved plan automatically instead of handing off an unsaved browser draft", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(200, { status: "completed", result: draft, source: "ai", planId: runId })));
    const onDraft = vi.fn();
    const onPlanReady = vi.fn();
    const onClose = vi.fn();
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={onClose} onDraft={onDraft} onPlanReady={onPlanReady} />);
    fillAndSubmit();
    await waitFor(() => expect(onPlanReady).toHaveBeenCalledWith(runId));
    expect(onPlanReady).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(onDraft).not.toHaveBeenCalled();
  });
  it("labels deterministic fake output as test data", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(200, {
      status: "completed",
      result: draft,
      source: "fake",
    })));
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    fillAndSubmit();
    expect(await screen.findByText("Dữ liệu thử nghiệm (AI giả lập)")).toBeTruthy();
  });

  it("restores only the current user's run with GET and never auto-POSTs", async () => {
    localStorage.setItem(`preschool-ai-generation:v3:${userId}`, JSON.stringify({
      runId,
      body: JSON.stringify({
        topic: "Cây xanh",
        ageGroup: "4-5",
        kind: "activity",
        domain: "cognitive",
        durationMinutes: 25,
        objectives: "",
        materials: "",
        notes: "",
      }),
    }));
    localStorage.setItem("preschool-ai-generation:v3:other-user", JSON.stringify({
      runId: "ca889e9b-9868-4cc1-a2b7-42b7bfd5377d",
      body: "{}",
    }));
    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET" });
      return response(200, { status: "completed", result: draft });
    }));

    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    await screen.findByRole("button", { name: "Xem lại và chỉnh sửa" });
    expect(calls).toEqual([{
      url: `/api/preschool/generations/${runId}`,
      method: "GET",
    }]);
  });

  it("cleans the poll timer and aborts the request when closed", async () => {
    vi.useFakeTimers();
    const aborts: boolean[] = [];
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) return Promise.resolve(response(202, { status: "running" }));
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborts.push(true);
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    }));
    const onClose = vi.fn();
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={onClose} onDraft={() => {}} />);
    fillAndSubmit();
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toContain("AI đang viết giáo án"));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Đóng soạn bằng AI" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(aborts).toEqual([true]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("restores the same request by GET only after its edited age becomes the workspace age", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET" });
      return init?.method === "POST"
        ? response(202, { status: "running" })
        : response(200, { status: "completed", result: draft });
    }));
    const first = render(
      <GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Mẫu giáo 3–4 tuổi" }));
    fillAndSubmit();
    await screen.findByRole("status");
    fireEvent.click(screen.getByRole("button", { name: "Đóng soạn bằng AI" }));
    first.unmount();

    render(<GenerationDialog ageGroup="3-4" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    await screen.findByRole("button", { name: "Xem lại và chỉnh sửa" });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({
      url: `/api/preschool/generations/${runId}`,
      method: "GET",
    });
  });

  it("aborts a hanging GET at the real two-minute deadline", async () => {
    vi.useFakeTimers();
    const aborts: boolean[] = [];
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) return Promise.resolve(response(202, { status: "running" }));
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborts.push(true);
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    }));
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    fillAndSubmit();
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toContain("AI đang viết giáo án"));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(aborts).toEqual([true]);
    expect(screen.getByRole("status").textContent).toContain("Đã chờ 2 phút");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps frozen inputs after a conflict until the teacher explicitly starts a new request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 409 })));
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    fillAndSubmit();
    await screen.findByText(/yêu cầu trùng mã/i);
    expect(screen.queryByLabelText("Chủ đề")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu yêu cầu mới" }));
    const topic = screen.getByLabelText("Chủ đề") as HTMLInputElement;
    expect(topic.matches(":disabled")).toBe(false);
    expect(topic.value).toBe("Cây xanh");
  });
  it("keeps the form usable when browser storage throws", async () => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: () => { throw new DOMException("Disabled", "SecurityError"); },
        setItem: () => { throw new DOMException("Full", "QuotaExceededError"); },
        removeItem: () => { throw new DOMException("Disabled", "SecurityError"); },
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => response(200, {
      status: "completed",
      result: draft,
    })));
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    fillAndSubmit();
    expect(await screen.findByRole("button", { name: "Xem lại và chỉnh sửa" })).toBeTruthy();
  });

  it("unlocks a definitely rejected 400 request so edits submit under a new key", async () => {
    const nextRunId = "b30eec66-e8d0-4b10-a609-2fa9b3fa4747";
    const ids = [runId, nextRunId];
    vi.stubGlobal("crypto", { randomUUID: () => ids.shift()! });
    const writes: Array<{ body: string; key: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      writes.push({ body: String(init.body), key: new Headers(init.headers).get("Idempotency-Key")! });
      return writes.length === 1
        ? new Response("{}", { status: 400 })
        : response(202, { id: nextRunId });
    }));
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    fillAndSubmit();
    await screen.findByText(/thông tin chưa hợp lệ/i);
    fireEvent.change(screen.getByLabelText("Chủ đề"), { target: { value: "Vườn rau" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo giáo án" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes.map((item) => item.key)).toEqual([runId, nextRunId]);
    expect(writes[1]!.body).not.toBe(writes[0]!.body);
  });

  it("stops automatic polling at the two-minute deadline and offers explicit recovery", async () => {
    vi.useFakeTimers();
    const posts: Array<{ body: string; key: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/preschool/generations" && init?.method === "POST") {
        posts.push({
          body: String(init.body),
          key: new Headers(init.headers).get("Idempotency-Key") ?? "",
        });
      }
      return response(202, { status: "running" });
    }));
    render(<GenerationDialog ageGroup="4-5" userId={userId} onClose={() => {}} onDraft={() => {}} />);
    fillAndSubmit();
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toContain("AI đang viết giáo án"));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(screen.getByRole("status").textContent).toContain("Đã chờ 2 phút");
    expect(screen.getByRole("button", { name: "Kiểm tra lại" })).toBeTruthy();
    expect(vi.getTimerCount()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Thử gửi lại đúng yêu cầu" }));
    await vi.waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toEqual(posts[0]);
  });
});

describe("preschool AI authoring entry points", () => {
  it.each(["home", "plans"])("opens the AI draft form from the %s view while retaining manual create", async (view) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ plans: [], hasMore: false })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PreschoolWorkspace
          view={view}
          userId={userId}
          teacherName="Lan"
          ages={["4-5"]}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: /tạo kế hoạch/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Soạn bằng AI" }));
    expect(screen.getByRole("heading", { name: "Soạn bằng AI" })).toBeTruthy();
  });

  it("restores the teacher's last selected preschool age on a new view", async () => {
    localStorage.setItem("preschool-workspace:age:v1", "4-5");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ plans: [], hasMore: false })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <PreschoolWorkspace view="activities" userId={userId} teacherName="Lan" ages={["nursery", "4-5"]} />
      </QueryClientProvider>,
    );

    await waitFor(() => expect((screen.getByLabelText("Độ tuổi gợi ý") as HTMLSelectElement).value).toBe("4-5"));
  });

  it("places scheduled plans in a weekly calendar that can be scanned quickly", async () => {
    const plan = (id: string, title: string, scheduledDate: string) => ({
      ...draft,
      id,
      title,
      scheduledDate,
      scheduledTime: "08:30",
      revision: 1,
      updatedAt: "2026-09-13T00:00:00.000Z",
      archived: false,
    });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("/api/preschool/events")
      ? Response.json({ events: [] })
      : Response.json({
        plans: [
          plan("11111111-1111-4111-8111-111111111111", "Chào buổi sáng", "2026-09-14"),
          plan("22222222-2222-4222-8222-222222222222", "Khám phá lá cây", "2026-09-15"),
        ],
        hasMore: false,
      })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <PreschoolWorkspace view="calendar" userId={userId} teacherName="Lan" ages={["4-5"]} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Chào buổi sáng")).toBeTruthy();
    expect(screen.getByText("Khám phá lá cây")).toBeTruthy();
    expect(screen.getByText("0 sự kiện · 2 giáo án trong khoảng đang xem")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tuần" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText(/Tiết 1/i)).toBeNull();
  });

  it("opens a simple event form from the calendar instead of the lesson-plan editor", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      return Response.json(url.includes("/api/preschool/events") ? { events: [] } : { plans: [], hasMore: false });
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <PreschoolWorkspace view="calendar" userId={userId} teacherName="Lan" ages={["4-5"]} />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Tạo sự kiện" }));
    expect(screen.getByRole("heading", { name: "Tạo sự kiện mới" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Tên sự kiện" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Tên kế hoạch" })).toBeNull();
  });

  it("offers a preschool-specific Zalo daily digest from the calendar", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/preschool/zalo/status")) return Response.json({ linked: true, botName: "Bot 1Giaovien", botChatUrl: "https://zalo.me/bot", digestEnabled: true, digestSendAt: "06:00" });
      return Response.json(url.includes("/api/preschool/events") ? { events: [] } : { plans: [], hasMore: false });
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(<QueryClientProvider client={client}><PreschoolWorkspace view="calendar" userId={userId} teacherName="Lan" ages={["4-5"]} /></QueryClientProvider>);

    const button = await screen.findByRole("button", { name: /Nhận lịch Mầm non qua Zalo/ });
    expect(button.textContent).toContain("Đã kết nối");
    fireEvent.click(button);
    expect(await screen.findByRole("heading", { name: "Nhận lịch Mầm non qua Zalo" })).toBeTruthy();
    expect(screen.getByText("Bản tin sự kiện & giáo án hằng ngày")).toBeTruthy();
  });

  it("offers a simpler listen-and-name activity for nursery children", () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ plans: [], hasMore: false })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <PreschoolWorkspace view="activities" userId={userId} teacherName="Lan" ages={["nursery"]} />
      </QueryClientProvider>,
    );

    expect(screen.getByRole("heading", { name: "Cùng bé nghe và gọi tên" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Thỏ con tìm bạn" })).toBeTruthy();
    expect(screen.queryByText("Chơi ngay: Ai sống ở đâu?")).toBeNull();
    expect(screen.getByRole("button", { name: /mở bộ tranh nghe - nói/i })).toBeTruthy();
  });
});
