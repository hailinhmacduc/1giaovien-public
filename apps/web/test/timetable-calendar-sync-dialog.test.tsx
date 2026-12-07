// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { CalendarSyncDialog, type TimetableFeedToken } from "../components/timetable/calendar-sync-dialog.js";

afterEach(cleanup);

const token: TimetableFeedToken = {
  token: "abc123",
  url: "https://app.example.com/api/timetable/feed/abc123/lich-day.ics",
  createdAt: "2026-09-08T00:00:00.000Z",
  lastFetchedAt: null,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("CalendarSyncDialog", () => {
  it("renders the feed URL when a token already exists", () => {
    render(<CalendarSyncDialog feedToken={token} onTokenChange={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByDisplayValue(token.url)).toBeTruthy();
  });

  it("fetches the token on mount when it is not yet known, and shows it once loaded", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(token));
    const onTokenChange = vi.fn();
    render(<CalendarSyncDialog feedToken={undefined} onTokenChange={onTokenChange} onClose={vi.fn()} />);

    await waitFor(() => expect(onTokenChange).toHaveBeenCalledWith(token));
    expect(fetchMock).toHaveBeenCalledWith("/api/timetable/feed-token");
  });

  it("shows a create action instead of an empty box when there is no token", () => {
    render(<CalendarSyncDialog feedToken={null} onTokenChange={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByDisplayValue(/https?:\/\//)).toBeNull();
    expect(screen.getByRole("button", { name: "Tạo đường dẫn đồng bộ" })).toBeTruthy();
  });

  it("the primary action creates a token when none exists yet", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(token));
    const onTokenChange = vi.fn();
    render(<CalendarSyncDialog feedToken={null} onTokenChange={onTokenChange} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Tạo đường dẫn đồng bộ" }));

    await waitFor(() => expect(onTokenChange).toHaveBeenCalledWith(token));
    expect(fetchMock).toHaveBeenCalledWith("/api/timetable/feed-token", { method: "POST" });
  });

  it("asks for confirmation before regenerating and does not call the API when declined", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    render(<CalendarSyncDialog feedToken={token} onTokenChange={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Tạo lại đường dẫn" }));
    expect(screen.getByText(/ngừng cập nhật/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Huỷ" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText(/ngừng cập nhật/)).toBeNull();
  });

  it("regenerates the token only after the confirmation is accepted", async () => {
    const fresh = { ...token, token: "def456", url: token.url.replace("abc123", "def456") };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(fresh));
    const onTokenChange = vi.fn();
    render(<CalendarSyncDialog feedToken={token} onTokenChange={onTokenChange} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Tạo lại đường dẫn" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận tạo lại đường dẫn" }));

    await waitFor(() => expect(onTokenChange).toHaveBeenCalledWith(fresh));
    expect(fetchMock).toHaveBeenCalledWith("/api/timetable/feed-token", { method: "POST" });
  });

  it("does not show a success state when the clipboard write rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<CalendarSyncDialog feedToken={token} onTokenChange={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /Sao chép/ }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(token.url));
    expect(screen.queryByText("Đã sao chép")).toBeNull();
    expect(screen.getByText(/sao chép thủ công/)).toBeTruthy();
  });

  it("shows a confirmed success state only when the clipboard write actually succeeds", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<CalendarSyncDialog feedToken={token} onTokenChange={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /Sao chép/ }));

    await waitFor(() => expect(screen.getByText("Đã sao chép")).toBeTruthy());
  });

  it("states plainly that anyone with the link can view the timetable without logging in", () => {
    render(<CalendarSyncDialog feedToken={token} onTokenChange={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText(/không cần đăng nhập/)).toBeTruthy();
  });

  it("gives Google Calendar and iPhone/iPad instructions", () => {
    render(<CalendarSyncDialog feedToken={token} onTokenChange={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText(/Từ URL/)).toBeTruthy();
    expect(screen.getByText(/Thêm lịch đăng ký/)).toBeTruthy();
  });

  it("moves focus into the dialog on mount and closes on Escape", () => {
    const onClose = vi.fn();
    render(<CalendarSyncDialog feedToken={token} onTokenChange={vi.fn()} onClose={onClose} />);
    const dialog = screen.getByRole("dialog");
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uses an alpha-capable backdrop colour, not the var()-backed ink palette", () => {
    render(<CalendarSyncDialog feedToken={token} onTokenChange={vi.fn()} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("bg-black/40");
    expect(dialog.className).not.toContain("bg-ink-900/40");
  });

  // React 18 Strict Mode (on by default in Next 15 dev) mounts, runs the
  // cleanup, then mounts again on the SAME fiber — a once-guard backed by a
  // `useRef` survives that replay and can wedge state a plain unmount+remount
  // would never expose (a fresh instance gets a fresh ref). `<React.StrictMode>`
  // is what genuinely reproduces this in this harness — see
  // apps/web/test/query-provider.test.tsx's "StrictMode effect replay" test
  // for the same technique — not an approximation of it.
  it("recovers from React Strict Mode's double effect invocation instead of hanging on 'Đang tải…' forever", async () => {
    // Strict Mode fires this GET twice (harmless — see feed-token.ts). A
    // `Response` body can only be read once, so `mockResolvedValue` (which
    // hands both calls the SAME instance) would make the second call's own
    // `response.json()` throw "body already read" — a test-harness bug, not
    // the product bug this test targets. `mockImplementation` gives each
    // call its own fresh `Response`.
    vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(json(token)));

    // Mirrors the real wiring in timetable-screen.tsx: `feedToken` is owned
    // by a parent and updated via `onTokenChange`, not local to the dialog.
    function Wrapper() {
      const [current, setCurrent] = React.useState<TimetableFeedToken | null | undefined>(undefined);
      return <CalendarSyncDialog feedToken={current} onTokenChange={setCurrent} onClose={vi.fn()} />;
    }

    render(
      <React.StrictMode>
        <Wrapper />
      </React.StrictMode>,
    );

    await waitFor(() => expect(screen.getByDisplayValue(token.url)).toBeTruthy());
    expect(screen.queryByText("Đang tải…")).toBeNull();
  });
});
