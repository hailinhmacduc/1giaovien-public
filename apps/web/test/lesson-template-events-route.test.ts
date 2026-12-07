import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  saveLessonTemplate: vi.fn(),
  unsaveLessonTemplate: vi.fn(),
  reportLessonTemplate: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/lesson-templates/use-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/lesson-templates/use-service.js")>()),
  saveLessonTemplate: mocks.saveLessonTemplate,
  unsaveLessonTemplate: mocks.unsaveLessonTemplate,
  reportLessonTemplate: mocks.reportLessonTemplate,
}));

import { POST as save } from "../app/api/lesson-templates/[id]/save/route.js";
import { DELETE as unsave } from "../app/api/lesson-templates/[id]/save/route.js";
import { POST as report } from "../app/api/lesson-templates/[id]/report/route.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } }, error: null }) },
  });
  mocks.saveLessonTemplate.mockResolvedValue({ saved: true });
  mocks.unsaveLessonTemplate.mockResolvedValue({ saved: false });
  mocks.reportLessonTemplate.mockResolvedValue({ reported: true });
});

describe("lesson template save/report routes", () => {
  it("toggles a save without exposing identity and remains idempotent", async () => {
    const response = await save(new Request("http://localhost/api/lesson-templates/tpl-1/save", { method: "POST" }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ saved: true });
    expect(mocks.saveLessonTemplate).toHaveBeenCalledWith(expect.objectContaining({ auth: expect.anything() }), "user-1", "tpl-1");

    const removed = await unsave(new Request("http://localhost/api/lesson-templates/tpl-1/save", { method: "DELETE" }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(removed.status).toBe(200);
    await expect(removed.json()).resolves.toEqual({ saved: false });
  });

  it("validates reports and omits reporter identity from the response", async () => {
    const invalid = await report(new Request("http://localhost/api/lesson-templates/tpl-1/report", {
      method: "POST", body: JSON.stringify({ reason: "doxxing", details: "x" }),
    }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(invalid.status).toBe(400);

    const response = await report(new Request("http://localhost/api/lesson-templates/tpl-1/report", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "copyright", details: "Cần kiểm tra nguồn." }),
    }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toEqual({ reported: true });
    expect(body.reporter_id).toBeUndefined();
    expect(mocks.reportLessonTemplate).toHaveBeenCalledWith(expect.objectContaining({ auth: expect.anything() }), "user-1", "tpl-1", { reason: "copyright", details: "Cần kiểm tra nguồn." });
  });

  it("maps duplicate report windows to 409", async () => {
    mocks.reportLessonTemplate.mockRejectedValueOnce(Object.assign(new Error("duplicate"), { code: "duplicate_report" }));
    const response = await report(new Request("http://localhost/api/lesson-templates/tpl-1/report", {
      method: "POST", body: JSON.stringify({ reason: "quality", details: "Trùng nội dung." }),
    }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(response.status).toBe(409);
  });
});
