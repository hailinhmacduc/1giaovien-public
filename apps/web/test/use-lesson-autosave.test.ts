// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { LessonPlanV1 } from "@soanday/ai-contracts";
import { useLessonAutosave } from "../hooks/use-lesson-autosave.js";

function makePlan(): LessonPlanV1 {
  return {
    schemaVersion: "lesson-plan-v1",
    metadata: { title: "Bài 1", grade: 5, subject: "Toán", durationMinutes: 35 },
    objectives: [{ id: "o1", category: "knowledge_skill", text: "Hiểu khái niệm", sourceRefs: [] }],
    preparation: { teacher: ["Giáo án"], students: ["SGK"] },
    activities: [
      {
        id: "a1",
        title: "Khởi động",
        durationMinutes: 5,
        objectiveIds: ["o1"],
        teacherActions: ["Giới thiệu bài"],
        studentActions: ["Lắng nghe"],
        expectedProducts: ["Câu trả lời"],
        assessment: { method: ["Quan sát"], evidence: ["Vở ghi"] },
        resources: [],
        sourceRefs: [],
        locked: false,
      },
    ],
    assessment: { duringLesson: [], afterLesson: [] },
    citations: [],
    assumptions: [],
  };
}

describe("useLessonAutosave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("debounces a burst of setBlock calls into exactly one PATCH", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ revision: 2 }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() =>
      useLessonAutosave({ lessonPlanId: "lesson-1", initial: makePlan(), initialRevision: 1 }),
    );

    act(() => {
      result.current.setBlock(["activities", 0, "teacherActions"], ["Giới thiệu bài mới"]);
      result.current.setBlock(["activities", 0, "teacherActions"], ["Giới thiệu bài mới 2"]);
      result.current.setBlock(["activities", 0, "teacherActions"], ["Giới thiệu bài mới 3"]);
    });

    // No save has fired yet — still within the debounce window.
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/lesson-plans/lesson-1");
    expect(init.method).toBe("PATCH");
    const body = JSON.parse(init.body as string);
    expect(body.expectedRevision).toBe(1);
    expect(body.content.activities[0].teacherActions).toEqual(["Giới thiệu bài mới 3"]);

    expect(result.current.status).toBe("Đã lưu");
    expect(result.current.conflict).toBe(false);
    expect(result.current.revision).toBe(2);
    expect(result.current.hasPendingChanges).toBe(false);
  });

  it("tracks pending changes until a successful save returns the authoritative revision", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ revision: 5 }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() =>
      useLessonAutosave({ lessonPlanId: "lesson-1", initial: makePlan(), initialRevision: 4 }),
    );

    expect(result.current.revision).toBe(4);
    expect(result.current.hasPendingChanges).toBe(false);

    act(() => {
      result.current.setBlock(["objectives", 0, "text"], "Hiểu phép cộng có nhớ");
    });

    expect(result.current.hasPendingChanges).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(result.current.revision).toBe(5);
    expect(result.current.hasPendingChanges).toBe(false);
  });

  it("retains pending changes when the save request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));

    const { result } = renderHook(() =>
      useLessonAutosave({ lessonPlanId: "lesson-1", initial: makePlan(), initialRevision: 4 }),
    );

    act(() => {
      result.current.setBlock(["objectives", 0, "text"], "Hiểu phép cộng có nhớ");
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(result.current.status).toBe("Lỗi lưu");
    expect(result.current.revision).toBe(4);
    expect(result.current.hasPendingChanges).toBe(true);
  });

  it("sets conflict=true on a 409 and stops autosaving", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ currentRevision: 5 }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() =>
      useLessonAutosave({ lessonPlanId: "lesson-1", initial: makePlan(), initialRevision: 1 }),
    );

    act(() => {
      result.current.setBlock(["activities", 0, "teacherActions"], ["Sửa lần 1"]);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.conflict).toBe(true);
    expect(result.current.status).toBe("Xung đột");
    expect(result.current.hasPendingChanges).toBe(true);

    // Further edits must not trigger another save.
    act(() => {
      result.current.setBlock(["activities", 0, "teacherActions"], ["Sửa lần 2"]);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never overlaps two PATCHes — a save started while one is in flight waits for the confirmed revision", async () => {
    // A slow first PATCH: the teacher keeps typing while it is still on the
    // wire. Firing a second PATCH now would reuse the same (already
    // superseded) expectedRevision and come back 409 — the spurious
    // "Giáo án đã được cập nhật ở nơi khác" banner.
    let resolveFirst: (value: unknown) => void = () => {};
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => first)
      .mockResolvedValue({ ok: true, status: 200, json: async () => ({ revision: 3 }) });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() =>
      useLessonAutosave({ lessonPlanId: "lesson-1", initial: makePlan(), initialRevision: 1 }),
    );

    act(() => {
      result.current.setBlock(["objectives", 0, "text"], "Sửa lần 1");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Keep typing while the first save is unresolved.
    act(() => {
      result.current.setBlock(["objectives", 0, "text"], "Sửa lần 2");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    // Still exactly one request: the second is queued, not raced.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst({ ok: true, status: 200, json: async () => ({ revision: 2 }) });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse((fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string);
    // The queued save uses the revision the server just confirmed, and the
    // latest content — so it succeeds instead of conflicting.
    expect(secondBody.expectedRevision).toBe(2);
    expect(secondBody.content.objectives[0].text).toBe("Sửa lần 2");
    expect(result.current.conflict).toBe(false);
    expect(result.current.revision).toBe(3);
    expect(result.current.hasPendingChanges).toBe(false);
  });
});
