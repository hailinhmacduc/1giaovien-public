import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/queue.js", () => ({ getQueue: vi.fn() }));
vi.mock("../lib/ai/interactive-jobs.js", () => ({ enqueueInteractiveAi: vi.fn() }));

import { checkSampleFormUpload, getLessonForm, LESSON_FORM_MAX_BYTES } from "../lib/lesson-forms/lesson-form-service.js";

const PK = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
const PDF = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const OLE = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

describe("checkSampleFormUpload", () => {
  it("accepts docx and pdf by extension plus magic bytes, ignoring the browser MIME", () => {
    expect(checkSampleFormUpload({ name: "Giáo án mẫu.docx", size: 10 }, PK)).toMatchObject({ ok: true, extension: "docx", fileName: "Giáo án mẫu.docx" });
    expect(checkSampleFormUpload({ name: "mau.PDF", size: 10 }, PDF)).toMatchObject({ ok: true, extension: "pdf", mimeType: "application/pdf" });
  });

  it("explains legacy .doc files, including ones renamed to .docx", () => {
    expect(checkSampleFormUpload({ name: "mau.doc", size: 10 }, OLE)).toEqual({ ok: false, error: "legacy_doc" });
    expect(checkSampleFormUpload({ name: "mau.docx", size: 10 }, OLE)).toEqual({ ok: false, error: "legacy_doc" });
  });

  it("rejects mismatched content, empty and oversized files", () => {
    expect(checkSampleFormUpload({ name: "mau.pdf", size: 10 }, PK)).toEqual({ ok: false, error: "unsupported_type" });
    expect(checkSampleFormUpload({ name: "mau.docx", size: 0 }, PK)).toEqual({ ok: false, error: "empty_file" });
    expect(checkSampleFormUpload({ name: "mau.docx", size: LESSON_FORM_MAX_BYTES + 1 }, PK)).toEqual({ ok: false, error: "file_too_large" });
  });
});

function sessionClient(row: Record<string, unknown>) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    is: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data: row, error: null })),
  };
  return { from: vi.fn(() => query) };
}

function serviceClient() {
  const chain: { eq: ReturnType<typeof vi.fn>; then: (resolve: (value: unknown) => void) => void } = {
    eq: vi.fn(() => chain),
    then: (resolve) => resolve({ error: null }),
  };
  const update = vi.fn(() => chain);
  return { client: { from: vi.fn(() => ({ update })) }, update };
}

const ANALYZING = {
  id: "0f8fad5b-d9cb-469f-a165-70867728950e",
  name: "Mẫu",
  status: "analyzing",
  error_code: null,
  analysis_mode: null,
  source_file_name: "Mẫu.docx",
  created_at: "2026-09-13T00:00:00.000Z",
  updated_at: "2026-09-13T00:00:00.000Z",
  structure: null,
  analysis_job_id: "ai-authoring-0f8fad5b-d9cb-469f-a165-70867728950e",
};

describe("getLessonForm reconciliation", () => {
  it("marks an analysis failed when its job failed, surfacing the worker's public code", async () => {
    const service = serviceClient();
    const detail = await getLessonForm({
      db: sessionClient(ANALYZING) as never,
      service: service.client as never,
      userId: "teacher",
      formId: ANALYZING.id,
      jobState: async () => ({ state: "failed", failedReason: "interactive_ai_error:not_found" }),
      now: new Date("2026-09-13T00:01:00.000Z"),
    });
    expect(detail).toMatchObject({ status: "failed", errorCode: "not_found" });
    expect(service.update).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error_code: "not_found" }));
  });

  it("keeps a live analysis waiting and times out a vanished one", async () => {
    const live = await getLessonForm({
      db: sessionClient(ANALYZING) as never,
      service: serviceClient().client as never,
      userId: "teacher",
      formId: ANALYZING.id,
      jobState: async () => ({ state: "active" }),
      now: new Date("2026-09-13T00:30:00.000Z"),
    });
    expect(live.status).toBe("analyzing");

    const vanished = await getLessonForm({
      db: sessionClient(ANALYZING) as never,
      service: serviceClient().client as never,
      userId: "teacher",
      formId: ANALYZING.id,
      jobState: async () => null,
      now: new Date("2026-09-13T00:30:00.000Z"),
    });
    expect(vanished).toMatchObject({ status: "failed", errorCode: "analysis_timeout" });
  });
});

describe("lesson form assistant", () => {
  it("counts the daily allowance per action in Vietnam time", async () => {
    const { consumeLessonFormAssistAllowance } = await import("../lib/lesson-forms/lesson-form-service.js");
    const counts = new Map<string, number>();
    const redis = {
      incr: vi.fn(async (key: string) => { counts.set(key, (counts.get(key) ?? 0) + 1); return counts.get(key)!; }),
      expire: vi.fn(async () => 1),
    };
    const now = new Date("2026-09-13T18:30:00.000Z"); // 01:30 on 14/09 in Vietnam
    let last = { allowed: true, used: 0, limit: 0 };
    for (let i = 0; i < 11; i += 1) last = await consumeLessonFormAssistAllowance("u1", "review", { redis: redis as never, now });
    expect(last).toEqual({ allowed: false, used: 11, limit: 10 });
    expect([...counts.keys()]).toEqual(["lesson-form-assist:review:u1:2026-09-14"]);
    expect(redis.expire).toHaveBeenCalledTimes(1);
  });

  it("rejects non-custom lessons and unknown slots before charging or queueing", async () => {
    const { startLessonFormAssist } = await import("../lib/lesson-forms/lesson-form-service.js");
    const allowance = vi.fn();
    const enqueue = vi.fn();
    const db = (row: Record<string, unknown>) => ({
      from: vi.fn(() => {
        const query = { select: vi.fn(() => query), eq: vi.fn(() => query), maybeSingle: vi.fn(async () => ({ data: row, error: null })) };
        return query;
      }),
    });
    await expect(startLessonFormAssist({ db: db({ id: "l", organization_id: "o", working_schema_version: "lesson-plan-v2" }) as never, userId: "u", lessonPlanId: "l", body: { action: "review", content: {} }, allowance, enqueue }))
      .rejects.toMatchObject({ code: "unsupported_lesson_schema" });
    const content = {
      schemaVersion: "lesson-plan-custom-v1",
      metadata: { title: "Tia số", grade: 3, subject: "Toán", durationMinutes: 35 },
      form: { id: null, name: "Mẫu" },
      nodes: [{ kind: "field", id: "f", label: "", hint: "", value: "", multiline: true, bind: null }],
    };
    await expect(startLessonFormAssist({ db: db({ id: "l", organization_id: "o", working_schema_version: "lesson-plan-custom-v1" }) as never, userId: "u", lessonPlanId: "l", body: { action: "suggest", nodeId: "nope", content }, allowance, enqueue }))
      .rejects.toMatchObject({ code: "invalid_content" });
    expect(allowance).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe("createLessonFromForm", () => {
  const form = {
    schemaVersion: "lesson-form-v1",
    name: "KHBD Toán 7",
    nodes: [{ kind: "field", id: "f", label: "", hint: "", value: "Nội dung mẫu", multiline: true, bind: null }],
    detected: { subject: "Toán", grade: 7, title: "Dãy tỉ số bằng nhau", periods: 2 },
  };
  function db(overrides: { detected?: unknown; prefs?: unknown; existingLesson?: unknown } = {}) {
    const tables: Record<string, unknown> = {
      lesson_forms: { status: "ready", structure: { ...form, ...(overrides.detected !== undefined ? { detected: overrides.detected } : {}) } },
      grades: [{ id: 7, education_level_code: "lower_secondary", name_vi: "Lớp 7" }],
      subjects: [{ id: "math", name_vi: "Toán" }, { id: "lit", name_vi: "Ngữ văn" }],
      teacher_preferences: overrides.prefs ?? null,
      lesson_plans: overrides.existingLesson ?? null,
    };
    return {
      from: vi.fn((table: string) => {
        const query: Record<string, unknown> = {};
        for (const method of ["select", "eq", "is", "order", "contains", "or", "limit"]) query[method] = vi.fn(() => query);
        query.maybeSingle = vi.fn(async () => ({ data: tables[table], error: null }));
        query.then = (resolve: (value: unknown) => void) => resolve({ data: tables[table], error: null });
        return query;
      }),
    };
  }

  it("uses tên bài, lớp, môn and số tiết read from the sample", async () => {
    const { createLessonFromForm } = await import("../lib/lesson-forms/lesson-form-service.js");
    const createDraft = vi.fn(async () => ({ id: "lesson-1" }));
    await expect(createLessonFromForm({ db: db() as never, userId: "u", formId: "0f8fad5b-d9cb-469f-a165-70867728950e", body: {}, createDraft })).resolves.toEqual({ id: "lesson-1" });
    expect(createDraft).toHaveBeenCalledWith(expect.anything(), "u", expect.objectContaining({
      title: "Dãy tỉ số bằng nhau",
      gradeId: 7,
      subjectId: "math",
      durationMinutes: 90,
      inputConfig: expect.objectContaining({ authoringMode: "sample_form", sampleFormFill: "manual", sampleFormContent: "keep" }),
    }));
  });

  it("“Sửa giáo án” mở lại đúng giáo án đang sửa, không tạo bản trùng", async () => {
    const { createLessonFromForm } = await import("../lib/lesson-forms/lesson-form-service.js");
    const createDraft = vi.fn();
    await expect(createLessonFromForm({
      db: db({ existingLesson: { id: "lesson-cu" } }) as never,
      userId: "u",
      formId: "0f8fad5b-d9cb-469f-a165-70867728950e",
      body: { content: "keep" },
      createDraft,
    })).resolves.toEqual({ id: "lesson-cu" });
    expect(createDraft).not.toHaveBeenCalled();
  });

  it("“Dùng giáo án này làm khung mẫu” luôn tạo bài mới để trống", async () => {
    const { createLessonFromForm } = await import("../lib/lesson-forms/lesson-form-service.js");
    const createDraft = vi.fn(async () => ({ id: "lesson-moi" }));
    await expect(createLessonFromForm({
      db: db({ existingLesson: { id: "lesson-cu" } }) as never,
      userId: "u",
      formId: "0f8fad5b-d9cb-469f-a165-70867728950e",
      body: { content: "blank" },
      createDraft,
    })).resolves.toEqual({ id: "lesson-moi" });
    expect(createDraft).toHaveBeenCalledWith(expect.anything(), "u", expect.objectContaining({
      inputConfig: expect.objectContaining({ sampleFormContent: "blank" }),
    }));
  });

  it("asks only for lớp/môn when the sample and settings do not state them", async () => {
    const { createLessonFromForm } = await import("../lib/lesson-forms/lesson-form-service.js");
    const createDraft = vi.fn();
    await expect(createLessonFromForm({ db: db({ detected: { subject: null, grade: 7, title: null, periods: null } }) as never, userId: "u", formId: "0f8fad5b-d9cb-469f-a165-70867728950e", body: {}, createDraft }))
      .rejects.toMatchObject({ code: "needs_info", status: 422, details: expect.objectContaining({ missing: ["subject"], title: "KHBD Toán 7", gradeId: 7, durationMinutes: 45 }) });
    expect(createDraft).not.toHaveBeenCalled();
  });
});
