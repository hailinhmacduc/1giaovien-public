import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  requirePlatformRole: vi.fn(),
  createTemplateRevision: vi.fn(),
  moderateTemplateRevision: vi.fn(),
  getModerationRevision: vi.fn(),
  listTemplateRevisions: vi.fn(),
  listModerationQueue: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/textbooks/platform-auth.js", () => ({
  requirePlatformRole: mocks.requirePlatformRole,
  PlatformAccessError: class PlatformAccessError extends Error { constructor(public code: string) { super(code); } },
}));
vi.mock("../lib/lesson-templates/moderation-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/lesson-templates/moderation-service.js")>()),
  createTemplateRevision: mocks.createTemplateRevision,
  moderateTemplateRevision: mocks.moderateTemplateRevision,
  getModerationRevision: mocks.getModerationRevision,
  listTemplateRevisions: mocks.listTemplateRevisions,
  listModerationQueue: mocks.listModerationQueue,
}));

import { POST as createRevision, GET as listRevisions } from "../app/api/lesson-templates/[id]/revisions/route.js";
import { GET as moderationDetail } from "../app/api/admin/template-revisions/[revisionId]/route.js";
import { POST as approve } from "../app/api/admin/template-revisions/[revisionId]/approve/route.js";
import { POST as needsChanges } from "../app/api/admin/template-revisions/[revisionId]/needs-changes/route.js";
import { POST as reject } from "../app/api/admin/template-revisions/[revisionId]/reject/route.js";
import { GET as moderationQueue } from "../app/api/admin/template-revisions/route.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const TEMPLATE_ID = "77777777-7777-4777-8777-777777777777";
const REVISION_ID = "88888888-8888-4888-8888-888888888888";
const plan = { schemaVersion: "lesson-plan-v1" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: USER_ID } }, error: null }) } });
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.requirePlatformRole.mockResolvedValue({ userId: USER_ID, role: "content_reviewer" });
  mocks.createTemplateRevision.mockResolvedValue({ revisionId: REVISION_ID, revisionNo: 2 });
  mocks.listTemplateRevisions.mockResolvedValue({ items: [] });
  mocks.listModerationQueue.mockResolvedValue({ items: [], status: "PENDING_REVIEW" });
  mocks.getModerationRevision.mockResolvedValue({ revisionId: REVISION_ID, templateId: TEMPLATE_ID, status: "PENDING_REVIEW", structuredContent: plan, aiPrecheck: { decision: "PASS", flags: [] } });
  mocks.moderateTemplateRevision.mockResolvedValue({ status: "PUBLISHED", eventId: "99999999-9999-4999-8999-999999999999" });
});

describe("lesson template revision and moderation routes", () => {
  it("creates an owner revision only from canonical content and rejects client lifecycle fields", async () => {
    const response = await createRevision(new Request("http://localhost/api/lesson-templates/tpl/revisions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ structuredContent: plan, sourceSnapshot: { note: "teacher" }, status: "PUBLISHED", visibility: "PUBLIC" }),
    }), { params: Promise.resolve({ id: TEMPLATE_ID }) });
    expect(response.status).toBe(400);
    expect(mocks.createTemplateRevision).not.toHaveBeenCalled();

    const valid = await createRevision(new Request("http://localhost/api/lesson-templates/tpl/revisions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ structuredContent: plan, sourceSnapshot: { note: "teacher" } }),
    }), { params: Promise.resolve({ id: TEMPLATE_ID }) });
    expect(valid.status).toBe(201);
    await expect(valid.json()).resolves.toEqual({ revision_id: REVISION_ID, revision_no: 2, status: "DRAFT" });
    expect(mocks.createTemplateRevision).toHaveBeenCalledWith(expect.anything(), USER_ID, TEMPLATE_ID, expect.objectContaining({ structuredContent: plan, sourceSnapshot: { note: "teacher" } }));
  });

  it("lists owner revisions and never lets an action endpoint accept arbitrary to_status", async () => {
    const listing = await listRevisions(new Request("http://localhost/api/lesson-templates/tpl/revisions"), { params: Promise.resolve({ id: TEMPLATE_ID }) });
    expect(listing.status).toBe(200);
    expect(mocks.listTemplateRevisions).toHaveBeenCalledWith(expect.anything(), USER_ID, TEMPLATE_ID);

    const invalidActionBody = await approve(new Request(`http://localhost/api/admin/template-revisions/${REVISION_ID}/approve`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "Đã kiểm tra", to_status: "REJECTED" }),
    }), { params: Promise.resolve({ revisionId: REVISION_ID }) });
    expect(invalidActionBody.status).toBe(400);

    const response = await approve(new Request(`http://localhost/api/admin/template-revisions/${REVISION_ID}/approve`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "Đã kiểm tra" }),
    }), { params: Promise.resolve({ revisionId: REVISION_ID }) });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "PUBLISHED", event_id: "99999999-9999-4999-8999-999999999999" });
    expect(mocks.moderateTemplateRevision).toHaveBeenCalledWith(expect.anything(), USER_ID, REVISION_ID, "APPROVE", "Đã kiểm tra", undefined);
  });

  it("maps moderator access and fixed lifecycle actions to stable responses", async () => {
    const forbidden = Object.assign(new Error("forbidden"), { code: "forbidden" });
    mocks.requirePlatformRole.mockRejectedValueOnce(forbidden);
    const denied = await moderationDetail(new Request(`http://localhost/api/admin/template-revisions/${REVISION_ID}`), { params: Promise.resolve({ revisionId: REVISION_ID }) });
    expect(denied.status).toBe(403);

    const changes = await needsChanges(new Request(`http://localhost/api/admin/template-revisions/${REVISION_ID}/needs-changes`, { method: "POST", body: JSON.stringify({ note: "Bổ sung mục tiêu" }) }), { params: Promise.resolve({ revisionId: REVISION_ID }) });
    expect(changes.status).toBe(200);
    expect(mocks.moderateTemplateRevision).toHaveBeenCalledWith(expect.anything(), USER_ID, REVISION_ID, "NEEDS_CHANGES", "Bổ sung mục tiêu", undefined);

    const rejected = await reject(new Request(`http://localhost/api/admin/template-revisions/${REVISION_ID}/reject`, { method: "POST", body: JSON.stringify({ reasonCode: "privacy", note: "Có dữ liệu cá nhân" }) }), { params: Promise.resolve({ revisionId: REVISION_ID }) });
    expect(rejected.status).toBe(200);
    expect(mocks.moderateTemplateRevision).toHaveBeenCalledWith(expect.anything(), USER_ID, REVISION_ID, "REJECT", "Có dữ liệu cá nhân", "privacy");
  });

  it("lists a safe moderation queue with bounded filters", async () => {
    mocks.listModerationQueue.mockResolvedValueOnce({
      items: [{ revisionId: REVISION_ID, templateId: TEMPLATE_ID, status: "PENDING_REVIEW", title: "Phép cộng" }],
      status: "PENDING_REVIEW",
    });
    const response = await moderationQueue(new Request("http://localhost/api/admin/template-revisions?status=PENDING_REVIEW&limit=250"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ items: [{ revisionId: REVISION_ID }], status: "PENDING_REVIEW" });
    expect(mocks.listModerationQueue).toHaveBeenCalledWith({}, { status: "PENDING_REVIEW", limit: 100 });

    const invalid = await moderationQueue(new Request("http://localhost/api/admin/template-revisions?status=HACKED"));
    expect(invalid.status).toBe(400);
    expect(mocks.listModerationQueue).toHaveBeenCalledTimes(1);
  });

  it("maps an invalid canonical source to an actionable moderation response", async () => {
    mocks.moderateTemplateRevision.mockRejectedValueOnce(Object.assign(new Error("invalid source"), { code: "invalid_source" }));
    const response = await approve(new Request(`http://localhost/api/admin/template-revisions/${REVISION_ID}/approve`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}),
    }), { params: Promise.resolve({ revisionId: REVISION_ID }) });
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({ error: "invalid_source" });
  });
});
