import { beforeEach, describe, expect, it, vi } from "vitest";
import type React from "react";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  redirect: vi.fn(),
  notFound: vi.fn(),
  lessonEditor: vi.fn(() => null),
  customLessonEditor: vi.fn(() => null),
  parseCustom: vi.fn((): { ok: boolean; value?: unknown; errors?: string[] } => ({ ok: false, errors: [] })),
  listRubrics: vi.fn(async () => [{ id: "builtin:tu-do", name: "Form tự do", source: "builtin", definition: {} }]),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("@soanday/ai-contracts", () => ({
  parseLessonPlanV1: () => ({ ok: true, value: { schemaVersion: "lesson-plan-v1", metadata: { subject: "Toán", grade: 3 } } }),
  parseLessonPlanV2: () => ({ ok: false, errors: [] }),
  parseLessonPlanCustomV1: mocks.parseCustom,
}));
vi.mock("../components/editor/lesson-editor.js", () => ({ LessonEditor: mocks.lessonEditor }));
vi.mock("../components/editor/custom-lesson-editor.js", () => ({ CustomLessonEditor: mocks.customLessonEditor }));
vi.mock("../lib/lesson-quality/rubric-service.js", () => ({ listRubrics: mocks.listRubrics }));

import LessonEditorPage from "../app/(app)/lessons/[id]/page.js";

function lessonQuery() {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({
      data: {
        id: "lesson-1", title: "Bài 1", status: "ready", grade_id: 3, subject_id: "toan",
        education_level_code: "primary", duration_minutes: 35, working_content: {}, working_revision: 7, current_version_id: null,
      },
      error: null,
    })),
  };
  return query;
}

function activeRunQuery(runId: string | null, error: { code: string } | null = null) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
    order: vi.fn(() => query),
    limit: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data: runId ? { id: runId } : null, error })),
  };
  return query;
}

describe("LessonEditorPage rewrite recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.parseCustom.mockReturnValue({ ok: false, errors: [] });
  });

  it("renders the custom editor for a giáo án written on the teacher's sample form", async () => {
    const custom = { schemaVersion: "lesson-plan-custom-v1", metadata: { subject: "Toán", grade: 3 }, form: { id: null, name: "Mẫu" }, nodes: [] };
    mocks.parseCustom.mockReturnValue({ ok: true, value: custom });
    const active = activeRunQuery(null);
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "teacher-1" } } })) },
      from: vi.fn((table: string) => table === "lesson_plans" ? lessonQuery() : active),
    });

    const element = await LessonEditorPage({ params: Promise.resolve({ id: "lesson-1" }) });

    expect((element as React.ReactElement).type).toBe(mocks.customLessonEditor);
    expect((element as React.ReactElement).props).toMatchObject({
      lessonPlanId: "lesson-1",
      initialContent: custom,
      initialRevision: 7,
      status: "ready",
      initialRubricRef: "builtin:tu-do",
      rubrics: [expect.objectContaining({ id: "builtin:tu-do" })],
    });
    expect(active.select).not.toHaveBeenCalled();
  });

  it("passes the latest visible active block patch run to the editor without blocking the lesson", async () => {
    const active = activeRunQuery("run-1");
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "teacher-1" } } })) },
      from: vi.fn((table: string) => table === "lesson_plans" ? lessonQuery() : active),
    });

    const element = await LessonEditorPage({ params: Promise.resolve({ id: "lesson-1" }) });

    expect(active.eq).toHaveBeenCalledWith("run_type", "block_patch");
    expect(active.in).toHaveBeenCalledWith("status", ["queued", "retrieving", "planning", "generating", "validating"]);
    expect((element as React.ReactElement).props).toMatchObject({ initialRewriteRunId: "run-1" });
  });

  it("keeps the lesson usable when the recovery query fails", async () => {
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "teacher-1" } } })) },
      from: vi.fn((table: string) => table === "lesson_plans" ? lessonQuery() : activeRunQuery(null, { code: "42P01" })),
    });

    const element = await LessonEditorPage({ params: Promise.resolve({ id: "lesson-1" }) });

    expect((element as React.ReactElement).props).toMatchObject({ initialRewriteRunId: null });
    expect(mocks.notFound).not.toHaveBeenCalled();
  });
});
