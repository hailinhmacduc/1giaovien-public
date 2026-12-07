import { describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  getAccountEntitlement: vi.fn(),
}));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: routeMocks.createServerSupabase }));
vi.mock("../lib/licensing/account-entitlement.js", () => ({ getAccountEntitlement: routeMocks.getAccountEntitlement }));

import { loadToolkitLessonPage } from "../lib/toolkit/load-toolkit-lessons.js";
import { GET as listLessonPlans } from "../app/api/lesson-plans/route.js";
import { GET as listExamLessons } from "../app/api/exams/lessons/route.js";

function query(result: { data: unknown; error: unknown }) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ["select", "eq", "or", "order", "range", "ilike", "maybeSingle"]) {
    chain[method] = vi.fn(() => chain);
  }
  Object.assign(chain, {
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  });
  chain.maybeSingle = vi.fn(async () => result);
  return chain;
}

describe("toolkit source visibility for slide intakes", () => {
  it("filters hidden intake lessons from ordinary pages but preserves explicit selected-version lookup", async () => {
    const page = query({ data: [], error: null });
    const selectedVersion = query({ data: { id: "version-hidden", lesson_plan_id: "lesson-hidden", version_number: 1 }, error: null });
    const selectedLesson = query({ data: { id: "lesson-hidden", title: "Tệp vừa xác nhận", current_version_id: "version-hidden", status: "ready" }, error: null });
    const versions = query({ data: [{ id: "version-hidden", lesson_plan_id: "lesson-hidden", version_number: 1 }], error: null });
    const queues = [page, selectedVersion, selectedLesson, versions];
    const supabase = { from: vi.fn(() => queues.shift()) };

    const result = await loadToolkitLessonPage(supabase as never, {
      selectedVersionId: "version-hidden",
      page: 1,
      limit: 24,
    });

    expect(page.eq).toHaveBeenCalledWith("source_mode", "authored");
    expect(selectedLesson.eq).toHaveBeenCalledWith("id", "lesson-hidden");
    expect(selectedLesson.eq).not.toHaveBeenCalledWith("source_mode", "authored");
    expect(result.lessons).toEqual([{
      id: "lesson-hidden",
      title: "Tệp vừa xác nhận",
      current_version_id: "version-hidden",
      version_number: 1,
    }]);
  });

  it("filters hidden intake lessons from the ordinary library and exam picker", async () => {
    routeMocks.getAccountEntitlement.mockResolvedValue({ hasAccess: true });
    const filters: Array<[string, unknown]> = [];
    const chain: Record<string, unknown> = {};
    const record = (column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    };
    Object.assign(chain, {
      select: () => chain,
      eq: record,
      is: () => chain,
      not: () => chain,
      order: () => chain,
      limit: () => chain,
      ilike: () => chain,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
    });
    routeMocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "teacher-1" } } })) },
      from: vi.fn(() => chain),
    });

    expect((await listLessonPlans()).status).toBe(200);
    expect((await listExamLessons(new Request("https://1giaovien.example/api/exams/lessons"))).status).toBe(200);
    expect(filters.filter(([column, value]) => column === "source_mode" && value === "authored")).toHaveLength(2);
  });
});
