// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LessonAiRewrite } from "../components/editor/lesson-ai-rewrite.js";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const ACTION_ID = "22222222-2222-4222-8222-222222222222";
const SECOND_ACTION_ID = "33333333-3333-4333-8333-333333333333";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function renderRewrite(overrides: Partial<React.ComponentProps<typeof LessonAiRewrite>> = {}) {
  return render(
    <LessonAiRewrite
      lessonPlanId="lesson-1"
      expectedRevision={7}
      initialRunId={null}
      disabled={false}
      onCompleted={vi.fn()}
      {...overrides}
    />,
  );
}

function RewriteLockHarness() {
  const [active, setActive] = React.useState(false);
  const [manualEdits, setManualEdits] = React.useState(0);
  return (
    <>
      <LessonAiRewrite
        lessonPlanId="lesson-1"
        expectedRevision={7}
        initialRunId={null}
        disabled={false}
        onCompleted={vi.fn()}
        onActiveChange={setActive}
      />
      <button type="button" disabled={active} onClick={() => setManualEdits((value) => value + 1)}>Sửa thủ công</button>
      <button type="button">Điều khiển ngoài hộp thoại</button>
      <output aria-label="Số lần sửa thủ công">{manualEdits}</output>
    </>
  );
}

function openPrompt(instruction = "  Viết phần luyện tập chi tiết hơn.  ") {
  fireEvent.click(screen.getByRole("button", { name: "Nội dung chưa ổn? AI sửa lại" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Bạn muốn AI sửa như thế nào?" }), {
    target: { value: instruction },
  });
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("LessonAiRewrite", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("crypto", { randomUUID: vi.fn(() => ACTION_ID) });
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("portals the dialog outside a transformed page transition and bounds mobile scrolling", () => {
    const pageTransition = document.createElement("div");
    pageTransition.className = "page-transition";
    document.body.append(pageTransition);

    render(
      <LessonAiRewrite
        lessonPlanId="lesson-1"
        expectedRevision={7}
        initialRunId={null}
        disabled={false}
        onCompleted={vi.fn()}
      />,
      { container: pageTransition },
    );
    fireEvent.click(screen.getByRole("button", { name: "Nội dung chưa ổn? AI sửa lại" }));

    const dialog = screen.getByRole("dialog", { name: "AI sửa lại nội dung" });
    const overlay = dialog.parentElement;
    expect(overlay?.parentElement).toBe(document.body);
    expect(overlay?.className).toContain("overflow-y-auto");
    expect(dialog.className).toContain("max-h-[calc(100dvh-1.5rem)]");
    expect(dialog.className).toContain("overflow-y-auto");

    pageTransition.remove();
  });

  it("submits one trimmed request and truthfully shows the queued state", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(json({ jobId: RUN_ID, statusUrl: `/api/jobs/${RUN_ID}` }, 202));

    renderRewrite();
    openPrompt();
    fireEvent.click(screen.getByRole("button", { name: "AI tạo lại nội dung" }));
    await settle();

    expect(screen.getAllByText("Đang chờ lượt…")).not.toHaveLength(0);
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/lesson-plans/lesson-1/ai-rewrite", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": ACTION_ID },
      body: JSON.stringify({ instruction: "Viết phần luyện tập chi tiết hơn.", expectedRevision: 7 }),
      signal: expect.any(AbortSignal),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(fetchMock).toHaveBeenNthCalledWith(2, `/api/jobs/${RUN_ID}`, expect.objectContaining({
      method: "GET",
      credentials: "same-origin",
      signal: expect.any(AbortSignal),
    }));
  });

  it("announces active progress through exactly one polite live region", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(json({ jobId: RUN_ID, statusUrl: `/api/jobs/${RUN_ID}` }, 202));

    const { container } = renderRewrite();
    openPrompt();
    fireEvent.click(screen.getByRole("button", { name: "AI tạo lại nội dung" }));
    await settle();

    const liveRegions = container.querySelectorAll('[aria-live="polite"]');
    expect(liveRegions).toHaveLength(1);
    expect(liveRegions[0]?.textContent).toContain("Đang chờ lượt…");
  });

  it("does not POST blank or over-limit instructions", () => {
    const fetchMock = vi.mocked(fetch);
    renderRewrite();
    openPrompt("   ");
    expect((screen.getByRole("button", { name: "AI tạo lại nội dung" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByRole("textbox", { name: "Bạn muốn AI sửa như thế nào?" }), {
      target: { value: "x".repeat(2_001) },
    });
    expect((screen.getByRole("button", { name: "AI tạo lại nội dung" }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps the route's nested quota error without exposing billing details", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(json({ error: { code: "QUOTA_EXHAUSTED", message: "internal billing detail" } }, 429));
    renderRewrite();
    openPrompt("Sửa phần luyện tập.");
    fireEvent.click(screen.getByRole("button", { name: "AI tạo lại nội dung" }));
    await settle();

    expect(screen.getByRole("alert").textContent).toContain("Quota AI đã hết. Vui lòng thử lại vào kỳ tiếp theo.");
    expect(screen.queryByText(/internal billing detail/i)).toBeNull();
  });

  it("derives the same-run local status URL instead of trusting a returned statusUrl", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(json({ jobId: RUN_ID, statusUrl: "https://attacker.example/steal" }, 202))
      .mockResolvedValueOnce(json({ status: "queued", stage: "queued" }));

    renderRewrite();
    openPrompt("Sửa phần luyện tập.");
    fireEvent.click(screen.getByRole("button", { name: "AI tạo lại nội dung" }));
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });

    expect(fetchMock).toHaveBeenNthCalledWith(2, `/api/jobs/${RUN_ID}`, expect.objectContaining({ method: "GET" }));
    expect(fetchMock.mock.calls.some(([url]) => url === "https://attacker.example/steal")).toBe(false);
  });

  it("terminates a not-found status immediately without replaying the POST", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(json({ jobId: RUN_ID, statusUrl: `/api/jobs/${RUN_ID}` }, 202))
      .mockResolvedValueOnce(json({ error: "not_found" }, 404));

    renderRewrite();
    openPrompt("Sửa phần luyện tập.");
    fireEvent.click(screen.getByRole("button", { name: "AI tạo lại nội dung" }));
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });

    expect(screen.getByRole("alert").textContent).toContain("Bạn không còn quyền chỉnh sửa giáo án này.");
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit).method === "POST")).toHaveLength(1);
  });

  it("locks manual editing and keeps the modal open while the explicit POST is pending", async () => {
    let resolvePost: ((value: Response) => void) | undefined;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { resolvePost = resolve; }));
    render(<><div id="__next-route-announcer__" role="alert" aria-live="assertive" /><RewriteLockHarness /></>);
    openPrompt("Sửa phần luyện tập.");
    fireEvent.click(screen.getByRole("button", { name: "AI tạo lại nội dung" }));
    await settle();

    expect(screen.getAllByText("Đang gửi yêu cầu…")).not.toHaveLength(0);
    expect((screen.getByRole("button", { name: "Sửa thủ công" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Sửa thủ công" }));
    expect(screen.getByLabelText("Số lần sửa thủ công").textContent).toBe("0");
    const dialog = screen.getByRole("dialog", { name: "AI sửa lại nội dung" });
    screen.getByRole("button", { name: "Điều khiển ngoài hộp thoại" }).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(dialog).toBeTruthy();

    await act(async () => { resolvePost?.(json({ error: "revision_conflict" }, 409)); });
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(screen.getByText("Giáo án đã thay đổi. Vui lòng tải lại trang trước khi yêu cầu AI sửa lại.", { exact: true }).textContent)
      .toBe("Giáo án đã thay đổi. Vui lòng tải lại trang trước khi yêu cầu AI sửa lại.");
    expect((screen.getByRole("button", { name: "Sửa thủ công" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("uses one POST for a double click while the explicit submit is in flight", async () => {
    let resolvePost: ((value: Response) => void) | undefined;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { resolvePost = resolve; }));
    renderRewrite();
    openPrompt("Sửa phần khởi động.");

    const submit = screen.getByRole("button", { name: "AI tạo lại nội dung" });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePost?.(json({ jobId: RUN_ID, statusUrl: `/api/jobs/${RUN_ID}` }, 202));
    });
  });

  it("uses only actual status transitions when recovering an existing run without a POST", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(json({ status: "queued", stage: "queued" }))
      .mockResolvedValueOnce(json({ status: "queued", stage: "generating" }))
      .mockResolvedValueOnce(json({ status: "queued", stage: "validating" }));

    renderRewrite({ initialRunId: RUN_ID });
    await settle();
    expect(screen.getByText("Đang chờ lượt…")).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(screen.getByText("Đang chờ lượt…")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(screen.getAllByText("AI đang soạn lại nội dung…")).not.toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(screen.getByText("AI đang kiểm tra nội dung…")).toBeTruthy();
    expect(fetchMock.mock.calls.every(([url, init]) => url === `/api/jobs/${RUN_ID}` && (init as RequestInit).method === "GET")).toBe(true);
  });

  it("reuses one action UUID when retrying an ambiguous POST failure", async () => {
    const randomUUID = vi.mocked(crypto.randomUUID);
    randomUUID.mockReset();
    randomUUID.mockReturnValueOnce(ACTION_ID).mockReturnValueOnce(SECOND_ACTION_ID);
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(json({ error: "internal_error" }, 500))
      .mockResolvedValueOnce(json({ jobId: RUN_ID, statusUrl: `/api/jobs/${RUN_ID}` }, 202));

    renderRewrite();
    openPrompt("Sửa phần luyện tập.");
    fireEvent.click(screen.getByRole("button", { name: "AI tạo lại nội dung" }));
    await settle();
    expect(screen.getByRole("alert")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "AI tạo lại nội dung" }));
    await settle();

    const posts = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit).method === "POST");
    expect(posts).toHaveLength(2);
    expect((posts[0]![1] as RequestInit).headers).toMatchObject({ "Idempotency-Key": ACTION_ID });
    expect((posts[1]![1] as RequestInit).headers).toMatchObject({ "Idempotency-Key": ACTION_ID });
    expect(randomUUID).toHaveBeenCalledTimes(1);
  });

  it("does not poll an invalid recovered run id", async () => {
    const fetchMock = vi.mocked(fetch);

    renderRewrite({ initialRunId: "not-a-uuid" });
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Nội dung chưa ổn? AI sửa lại" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("retries a transient status GET without replaying the POST", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(json({ jobId: RUN_ID, statusUrl: `/api/jobs/${RUN_ID}` }, 202))
      .mockResolvedValueOnce(json({ error: "internal_error" }, 500))
      .mockResolvedValueOnce(json({ status: "generating", stage: "generating" }));

    renderRewrite();
    openPrompt("Sửa phần luyện tập.");
    fireEvent.click(screen.getByRole("button", { name: "AI tạo lại nội dung" }));
    await settle();

    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(screen.getAllByText("AI đang soạn lại nội dung…")).not.toHaveLength(0);
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit).method === "POST")).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit).method === "GET")).toHaveLength(2);
  });

  it.each([
    ["quota_exhausted", "Quota AI đã hết. Vui lòng thử lại vào kỳ tiếp theo."],
    ["revision_conflict", "Giáo án đã thay đổi. Vui lòng tải lại trang trước khi yêu cầu AI sửa lại."],
    ["provider_unavailable", "Dịch vụ AI đang tạm gián đoạn. Vui lòng thử lại sau."],
  ])("keeps the prompt for correction and maps %s without exposing raw errors", async (errorCode, expectedMessage) => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(json({ jobId: RUN_ID, statusUrl: `/api/jobs/${RUN_ID}` }, 202))
      .mockResolvedValueOnce(json({ status: "failed", stage: "failed", errorCode }));

    renderRewrite();
    openPrompt("  Làm rõ ví dụ. ");
    fireEvent.click(screen.getByRole("button", { name: "AI tạo lại nội dung" }));
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });

    expect(screen.getByRole("alert").textContent).toContain(expectedMessage);
    expect((screen.getByRole("textbox", { name: "Bạn muốn AI sửa như thế nào?" }) as HTMLTextAreaElement).value).toBe("  Làm rõ ví dụ. ");
    expect(screen.queryByText(/internal_error/i)).toBeNull();
  });

  it("reloads exactly once after a completed run", async () => {
    const reload = vi.fn();
    Object.defineProperty(window, "location", { configurable: true, value: { reload } });
    const completed = vi.fn();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(json({ status: "completed", stage: "completed" }));

    renderRewrite({ initialRunId: RUN_ID, onCompleted: completed });
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(completed).toHaveBeenCalledTimes(1);
  });

  it("clears the pending poll timer when the component unmounts", async () => {
    const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
    const { unmount } = renderRewrite({ initialRunId: RUN_ID });
    await settle();

    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();

    expect(clearTimeoutSpy).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("traps Tab and Shift+Tab inside the rewrite dialog", () => {
    renderRewrite();
    openPrompt("Viết phần luyện tập rõ hơn.");
    const dialog = screen.getByRole("dialog", { name: "AI sửa lại nội dung" });
    const close = screen.getByRole("button", { name: "Đóng AI sửa lại nội dung" });
    const submit = screen.getByRole("button", { name: "AI tạo lại nội dung" });

    submit.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    expect(dialog.contains(document.activeElement)).toBe(true);

    close.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(submit);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("restores focus and closes the prompt with Escape", () => {
    renderRewrite();
    const trigger = screen.getByRole("button", { name: "Nội dung chưa ổn? AI sửa lại" });
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "AI sửa lại nội dung" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    act(() => { vi.advanceTimersByTime(0); });
    expect(screen.queryByRole("dialog", { name: "AI sửa lại nội dung" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
