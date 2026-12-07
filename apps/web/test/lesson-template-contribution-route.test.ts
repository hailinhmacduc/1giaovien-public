import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContributionServiceError } from "../lib/lesson-templates/contribution-service.js";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  createContributionFromLesson: vi.fn(),
  createContributionUpload: vi.fn(),
  archiveContribution: vi.fn(),
  listContributions: vi.fn(),
  getContribution: vi.fn(),
  submitContribution: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/lesson-templates/contribution-service.js", () => ({
  ContributionInputError: class ContributionInputError extends Error { issues: string[] = []; },
  ContributionServiceError: class ContributionServiceError extends Error { constructor(readonly code: string) { super(code); } },
  createContributionFromLesson: mocks.createContributionFromLesson,
  createContributionUpload: mocks.createContributionUpload,
  archiveContribution: mocks.archiveContribution,
  listContributions: mocks.listContributions,
  getContribution: mocks.getContribution,
  submitContribution: mocks.submitContribution,
}));

import { POST as create, GET as list } from "../app/api/lesson-template-contributions/route.js";
import { GET as detail } from "../app/api/lesson-template-contributions/[id]/route.js";
import { POST as submit } from "../app/api/lesson-template-contributions/[id]/submit/route.js";
import { POST as upload } from "../app/api/lesson-template-contributions/[id]/upload/route.js";
import { POST as archive } from "../app/api/lesson-template-contributions/[id]/archive/route.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const LESSON_ID = "55555555-5555-4555-8555-555555555555";
const TEMPLATE_ID = "77777777-7777-4777-8777-777777777777";
const REVISION_ID = "88888888-8888-4888-8888-888888888888";
const SUBJECT_ID = "33333333-3333-4333-8333-333333333333";

const metadata = {
  educationLevel: "PRIMARY",
  grade: 4,
  subjectId: SUBJECT_ID,
  title: "Phép cộng phân số",
  topic: "Cộng hai phân số khác mẫu",
  durationMinutes: 40,
  curriculumVersion: null,
  textbookSeries: null,
};
const declarations = { rightsConfirmed: true, privacyConfirmed: true, termsAccepted: true };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: USER_ID } }, error: null }) } });
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.createContributionFromLesson.mockResolvedValue({ templateId: TEMPLATE_ID, revisionId: REVISION_ID });
  mocks.createContributionUpload.mockResolvedValue({ templateId: TEMPLATE_ID, revisionId: REVISION_ID, storagePath: "org/lesson-template-contributions/rev/source.pdf" });
  mocks.archiveContribution.mockResolvedValue({ templateId: TEMPLATE_ID, status: "ARCHIVED" });
  mocks.listContributions.mockResolvedValue({ items: [], quota: { used: 0, limit: 10, periodStart: "2026-08-01" } });
  mocks.getContribution.mockResolvedValue({ id: TEMPLATE_ID, status: "DRAFT", visibility: "PRIVATE", revisionId: REVISION_ID });
  mocks.submitContribution.mockResolvedValue({ templateId: TEMPLATE_ID, revisionId: REVISION_ID, status: "PUBLISHED", visibility: "PUBLIC", quota: { used: 1, limit: 10, periodStart: "2026-08-01" } });
});

describe("lesson template contribution routes", () => {
  it("requires authentication and all declarations before creating a lesson contribution", async () => {
    mocks.createServerSupabase.mockResolvedValueOnce({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }) } });
    const unauthorized = await create(new Request("http://localhost/api/lesson-template-contributions", { method: "POST", body: "{}" }));
    expect(unauthorized.status).toBe(401);

    const missingDeclaration = await create(new Request("http://localhost/api/lesson-template-contributions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceType: "LESSON_PLAN", lessonPlanId: LESSON_ID, metadata, declarations: { rightsConfirmed: true, privacyConfirmed: true } }),
    }));
    expect(missingDeclaration.status).toBe(400);
    expect(mocks.createContributionFromLesson).not.toHaveBeenCalled();
  });

  it("creates an in-app immutable snapshot without accepting publish/organization input", async () => {
    const response = await create(new Request("http://localhost/api/lesson-template-contributions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceType: "LESSON_PLAN", lessonPlanId: LESSON_ID, metadata, declarations }),
    }));
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ template_id: TEMPLATE_ID, revision_id: REVISION_ID, status: "DRAFT" });
    expect(mocks.createContributionFromLesson).toHaveBeenCalledWith(expect.anything(), USER_ID, LESSON_ID, metadata);

    const spoofed = await create(new Request("http://localhost/api/lesson-template-contributions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceType: "LESSON_PLAN", lessonPlanId: LESSON_ID, metadata, declarations, status: "PUBLISHED", organizationId: "other" }),
    }));
    expect(spoofed.status).toBe(400);
  });

  it("exposes only safe owner contribution data and submits a direct public-share action", async () => {
    const listing = await list(new Request("http://localhost/api/lesson-template-contributions"));
    expect(listing.status).toBe(200);
    expect(mocks.listContributions).toHaveBeenCalledWith(expect.anything(), USER_ID);

    const response = await detail(new Request("http://localhost/api/lesson-template-contributions/tpl", { method: "GET" }), { params: Promise.resolve({ id: TEMPLATE_ID }) });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.template.source_file_path).toBeUndefined();

    const submitted = await submit(new Request(`http://localhost/api/lesson-template-contributions/${TEMPLATE_ID}/submit`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ declarations }),
    }), { params: Promise.resolve({ id: TEMPLATE_ID }) });
    expect(submitted.status).toBe(200);
    await expect(submitted.json()).resolves.toMatchObject({ status: "PUBLISHED", visibility: "PUBLIC", quota: { used: 1, limit: 10 } });
    expect(mocks.submitContribution).toHaveBeenCalledWith(expect.anything(), USER_ID, TEMPLATE_ID, declarations);
  });

  it("maps a full monthly share quota to a stable 429 response", async () => {
    mocks.submitContribution.mockRejectedValueOnce(new ContributionServiceError("share_quota_exceeded"));
    const response = await submit(new Request(`http://localhost/api/lesson-template-contributions/${TEMPLATE_ID}/submit`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ declarations }),
    }), { params: Promise.resolve({ id: TEMPLATE_ID }) });
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({ error: "share_quota_exceeded" });
  });

  it("validates private PDF/DOCX uploads and does not return the raw storage path", async () => {
    const form = new FormData();
    form.append("file", new File(["pdf"], "Giáo án.pdf", { type: "application/pdf" }));
    const response = await upload(new Request(`http://localhost/api/lesson-template-contributions/${TEMPLATE_ID}/upload`, { method: "POST", body: form }), { params: Promise.resolve({ id: TEMPLATE_ID }) });
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toMatchObject({ template_id: TEMPLATE_ID, revision_id: REVISION_ID });
    expect(body.storage_path).toBeUndefined();
    expect(mocks.createContributionUpload).toHaveBeenCalledWith(expect.anything(), USER_ID, expect.objectContaining({ name: "Giáo án.pdf" }), { templateId: TEMPLATE_ID });

    const badForm = new FormData();
    badForm.append("file", new File(["text"], "notes.txt", { type: "text/plain" }));
    const bad = await upload(new Request(`http://localhost/api/lesson-template-contributions/${TEMPLATE_ID}/upload`, { method: "POST", body: badForm }), { params: Promise.resolve({ id: TEMPLATE_ID }) });
    expect(bad.status).toBe(400);
  });

  it("archives an owner contribution without exposing a delete operation", async () => {
    const response = await archive(new Request(`http://localhost/api/lesson-template-contributions/${TEMPLATE_ID}/archive`, { method: "POST" }), { params: Promise.resolve({ id: TEMPLATE_ID }) });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ templateId: TEMPLATE_ID, status: "ARCHIVED" });
    expect(mocks.archiveContribution).toHaveBeenCalledWith(expect.anything(), USER_ID, TEMPLATE_ID);
  });
});
