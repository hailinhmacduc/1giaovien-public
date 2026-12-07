// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useConfirmedRows } from "../components/homeroom/use-confirmed-rows.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const initial = [{ id: "1", name: "old" }];
const options = { url: "/api/rows", field: "items" };
const response = (name: string) => new Response(JSON.stringify({ items: [{ id: "1", name }] }));

it("a new route snapshot after a save triggers a fresh read instead of retaining the confirmed row forever", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => response("external edit")));
  const hook = renderHook(({ rows }) => useConfirmedRows(rows, options), { initialProps: { rows: initial } });
  act(() => hook.result.current.confirm({ id: "1", name: "saved" }));
  hook.rerender({ rows: [...initial] });
  await waitFor(() => expect(hook.result.current.rows[0]?.name).toBe("external edit"));
});

it("a read started before a newer save cannot undo that save", async () => {
  let resolve!: (value: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => { resolve = r; })));
  const hook = renderHook(({ rows }) => useConfirmedRows(rows, options), { initialProps: { rows: initial } });
  act(() => hook.result.current.confirm({ id: "1", name: "first save" }));
  hook.rerender({ rows: [...initial] });
  act(() => hook.result.current.confirm({ id: "1", name: "second save" }));
  await act(async () => resolve(response("stale read")));
  expect(hook.result.current.rows[0]?.name).toBe("second save");
});

it("failed background reads retain confirmed rows and focus retries with current server truth", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("", { status: 500 })).mockResolvedValueOnce(response("current")));
  const hook = renderHook(({ rows }) => useConfirmedRows(rows, options), { initialProps: { rows: initial } });
  act(() => hook.result.current.confirm({ id: "1", name: "saved" }));
  hook.rerender({ rows: [...initial] });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(hook.result.current.rows[0]?.name).toBe("saved");
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(hook.result.current.rows[0]?.name).toBe("current"));
});

it("reconciles saved rows after fifteen seconds even when the route does not refresh", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => response("current")));
  const hook = renderHook(() => useConfirmedRows(initial, options));
  act(() => hook.result.current.confirm({ id: "1", name: "saved" }));
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(hook.result.current.rows[0]?.name).toBe("current");
});
