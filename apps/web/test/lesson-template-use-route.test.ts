import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  useLessonTemplate: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/lesson-templates/use-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/lesson-templates/use-service.js")>()),
  useLessonTemplate: mocks.useLessonTemplate,
}));

import { POST } from "../app/api/lesson-templates/[id]/use/route.js";

let sessionClient: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  sessionClient = {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } }, error: null }) },
  };
  mocks.createServerSupabase.mockResolvedValue(sessionClient);
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.useLessonTemplate.mockResolvedValue({
    clonedLessonPlanId: "lesson-1",
    templateId: "tpl-1",
    revisionId: "rev-1",
    replayed: false,
    provenance: {
      origin_type: "LESSON_TEMPLATE",
      origin_template_id: "tpl-1",
      origin_template_revision_id: "rev-1",
    },
  });
});

describe("POST /api/lesson-templates/[id]/use", () => {
  it("requires a bounded idempotency key and never accepts client provenance/org fields", async () => {
    const missing = await POST(new Request("http://localhost/api/lesson-templates/tpl-1/use", { method: "POST", body: "{}" }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(missing.status).toBe(400);
    await expect(missing.json()).resolves.toEqual({ error: "invalid_input" });

    const spoofed = await POST(new Request("http://localhost/api/lesson-templates/tpl-1/use", {
      method: "POST",
      headers: { "content-type": "application/json", "x-idempotency-key": "use-1" },
      body: JSON.stringify({ organizationId: "other-org", provenance: { origin_template_id: "spoof" } }),
    }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(spoofed.status).toBe(400);
    expect(mocks.useLessonTemplate).not.toHaveBeenCalled();
  });

  it("passes the server-authenticated user and key to the clone service", async () => {
    const response = await POST(new Request("http://localhost/api/lesson-templates/tpl-1/use", {
      method: "POST",
      headers: { "x-idempotency-key": "use-1" },
    }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ lesson_plan_id: "lesson-1", revision_id: "rev-1", replayed: false });
    // use_lesson_template is a security-definer RPC keyed on auth.uid(); the service-role
    // client has no caller JWT, so it must receive the session client instead.
    expect(mocks.useLessonTemplate).toHaveBeenCalledWith(sessionClient, "user-1", "tpl-1", "use-1");
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();

    mocks.useLessonTemplate.mockResolvedValueOnce({
      clonedLessonPlanId: "lesson-1",
      templateId: "tpl-1",
      revisionId: "rev-1",
      replayed: true,
      provenance: { origin_type: "LESSON_TEMPLATE", origin_template_id: "tpl-1", origin_template_revision_id: "rev-1" },
    });
    const replay = await POST(new Request("http://localhost/api/lesson-templates/tpl-1/use", {
      method: "POST", headers: { "x-idempotency-key": "use-1" },
    }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(replay.status).toBe(200);
    await expect(replay.json()).resolves.toMatchObject({ lesson_plan_id: "lesson-1", replayed: true });
  });

  it("maps archived/missing clone failures without exposing database details", async () => {
    mocks.useLessonTemplate.mockRejectedValueOnce(Object.assign(new Error("hidden"), { code: "not_found" }));
    const notFound = await POST(new Request("http://localhost/api/lesson-templates/tpl-1/use", { method: "POST", headers: { "x-idempotency-key": "use-1" } }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(notFound.status).toBe(404);

    mocks.useLessonTemplate.mockRejectedValueOnce(Object.assign(new Error("hidden"), { code: "revision_not_ready" }));
    const conflict = await POST(new Request("http://localhost/api/lesson-templates/tpl-1/use", { method: "POST", headers: { "x-idempotency-key": "use-2" } }), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(conflict.status).toBe(409);
  });
});
