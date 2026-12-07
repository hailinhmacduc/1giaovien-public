// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SettingsEditor } from "../components/homeroom/settings-editor.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn());
  // A native prompt would silently pass in jsdom (it returns null), so fail loudly
  // if the competition-rule flow ever regresses back to browser chrome.
  vi.stubGlobal("prompt", vi.fn(() => { throw new Error("native prompt() must not be used"); }));
  vi.stubGlobal("confirm", vi.fn(() => { throw new Error("native confirm() must not be used"); }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function renderEditor() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsEditor
        classId="class-1"
        className="6A1"
        initialSettings={{}}
        initialRules={[{ id: "rule-1", name: "Đi muộn", category: null, allowed_scope: "student", default_points: -2, enabled: true, class_id: "class-1" }]}
      />
    </QueryClientProvider>,
  );
}

describe("settings editor dialogs", () => {
  it("adds a competition rule through the in-app dialog instead of window.prompt", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: "rule-2" }) });
    vi.stubGlobal("fetch", fetchMock);
    renderEditor();

    fireEvent.click(screen.getByText("+ Thêm quy tắc"));
    expect(screen.getByRole("dialog", { name: "Thêm quy tắc thi đua" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Tên quy tắc"), { target: { value: "Việc tốt" } });
    fireEvent.change(screen.getByLabelText(/Điểm mặc định/), { target: { value: "3" } });
    fireEvent.click(screen.getByText("Thêm quy tắc"));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/homeroom/settings/class-1/competition-rules");
    expect(JSON.parse(String(init.body))).toMatchObject({ name: "Việc tốt", default_points: 3, allowed_scope: "both" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Việc tốt")).toBeTruthy();
  });

  it("rejects an empty rule name without calling the API", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderEditor();

    fireEvent.click(screen.getByText("+ Thêm quy tắc"));
    fireEvent.click(screen.getByText("Thêm quy tắc"));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("confirms rule deletion in a dialog before calling the API", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    renderEditor();

    fireEvent.click(screen.getByText("Xóa"));
    expect(screen.getByRole("dialog", { name: "Xóa quy tắc thi đua?" })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Xóa quy tắc"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/homeroom/settings/class-1/competition-rules?id=rule-1",
      { method: "DELETE" },
    ));
    await waitFor(() => expect(screen.queryByText("Đi muộn")).toBeNull());
  });
});
