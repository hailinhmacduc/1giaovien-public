import { beforeEach, describe, expect, it, vi } from "vitest";

const billing = vi.hoisted(() => ({
  assertEntitlement: vi.fn(),
  consumeQuota: vi.fn(),
}));
const auth = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
}));

vi.mock("../lib/billing/service.js", () => billing);
vi.mock("../lib/supabase/server.js", () => auth);

import {
  SlideIntakeServiceError,
  createSlideIntake,
  type CreateSlideIntakeDependencies,
} from "../lib/slides/slide-intake-upload.js";
import {
  getSlideIntake,
  type SlideIntakeLifecycleDependencies,
} from "../lib/slides/slide-intake-service.js";
import { POST as postIntake } from "../app/api/slides/intakes/route.js";
import { GET as getIntake } from "../app/api/slides/intakes/[id]/route.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PEER_ID = "22222222-2222-4222-8222-222222222222";
const ORG_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INTAKE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SUBJECT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function parsedFile() {
  return {
    ok: true as const,
    filename: "lesson.pdf",
    mimeType: "application/pdf" as const,
    sizeBytes: 9,
    contentSha256: "a".repeat(64),
    bytes: new Uint8Array(Buffer.from("%PDF-1.7\n")),
  };
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: INTAKE_ID,
    organization_id: ORG_ID,
    owner_user_id: USER_ID,
    status: "queued",
    filename: "lesson.pdf",
    mime_type: "application/pdf",
    size_bytes: 9,
    content_sha256: "a".repeat(64),
    storage_path: `${ORG_ID}/${USER_ID}/${INTAKE_ID}.pdf`,
    upload_idempotency_key: "upload-key-1",
    analysis: null,
    confirmed_brief: null,
    analysis_revision: 0,
    lesson_plan_id: null,
    lesson_plan_version_id: null,
    error_code: null,
    expires_at: "2026-09-28T00:00:00.000Z",
    created_at: "2026-09-21T00:00:00.000Z",
    updated_at: "2026-09-21T00:00:00.000Z",
    ...overrides,
  };
}

function createDependencies(overrides: Partial<CreateSlideIntakeDependencies> = {}): CreateSlideIntakeDependencies {
  return {
    assertEntitlement: vi.fn().mockResolvedValue(undefined),
    resolveOrganizationId: vi.fn().mockResolvedValue(ORG_ID),
    findByIdempotencyKey: vi.fn().mockResolvedValue(null),
    countActive: vi.fn().mockResolvedValue(0),
    insertStaged: vi.fn().mockResolvedValue(row({ status: "uploading" })),
    assertPrivateBucket: vi.fn().mockResolvedValue(undefined),
    upload: vi.fn().mockResolvedValue(undefined),
    transitionQueued: vi.fn().mockResolvedValue(row()),
    markFailure: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    enqueue: vi.fn().mockResolvedValue(undefined),
    randomUuid: vi.fn().mockReturnValue(INTAKE_ID),
    ...overrides,
  };
}

function lifecycleDependencies(overrides: Partial<SlideIntakeLifecycleDependencies> = {}): SlideIntakeLifecycleDependencies {
  return {
    loadOwned: vi.fn().mockResolvedValue(row()),
    ...overrides,
  };
}

describe("createSlideIntake", () => {
  beforeEach(() => vi.clearAllMocks());

  it("checks entitlement, enforces three active intakes, and never consumes quota", async () => {
    const denied = createDependencies({
      assertEntitlement: vi.fn().mockRejectedValue(new SlideIntakeServiceError("entitlement_denied")),
    });
    await expect(createSlideIntake({ userId: USER_ID, idempotencyKey: "upload-key-1", file: parsedFile() }, denied))
      .rejects.toMatchObject({ code: "entitlement_denied" });
    expect(denied.insertStaged).not.toHaveBeenCalled();

    const limited = createDependencies({ countActive: vi.fn().mockResolvedValue(3) });
    await expect(createSlideIntake({ userId: USER_ID, idempotencyKey: "upload-key-1", file: parsedFile() }, limited))
      .rejects.toMatchObject({ code: "too_many_active_intakes" });
    expect(billing.consumeQuota).not.toHaveBeenCalled();
  });

  it("asserts the private bucket, uploads once, transitions to queued, and enqueues a stable job", async () => {
    const dependencies = createDependencies();
    const result = await createSlideIntake(
      { userId: USER_ID, idempotencyKey: "upload-key-1", file: parsedFile() },
      dependencies,
    );
    expect(result).toMatchObject({ id: INTAKE_ID, status: "queued", replay: false });
    expect(dependencies.assertPrivateBucket).toHaveBeenCalledOnce();
    expect(dependencies.upload).toHaveBeenCalledWith(
      `${ORG_ID}/${USER_ID}/${INTAKE_ID}.pdf`,
      expect.any(Uint8Array),
      "application/pdf",
    );
    expect(dependencies.enqueue).toHaveBeenCalledWith(INTAKE_ID);
    expect(billing.consumeQuota).not.toHaveBeenCalled();
  });

  it("returns an identical replay and rejects a mismatched reuse of the key", async () => {
    const replay = createDependencies({ findByIdempotencyKey: vi.fn().mockResolvedValue(row()) });
    await expect(createSlideIntake(
      { userId: USER_ID, idempotencyKey: "upload-key-1", file: parsedFile() }, replay,
    )).resolves.toMatchObject({ id: INTAKE_ID, replay: true });
    expect(replay.upload).not.toHaveBeenCalled();

    const conflict = createDependencies({
      findByIdempotencyKey: vi.fn().mockResolvedValue(row({ content_sha256: "b".repeat(64) })),
    });
    await expect(createSlideIntake(
      { userId: USER_ID, idempotencyKey: "upload-key-1", file: parsedFile() }, conflict,
    )).rejects.toMatchObject({ code: "idempotency_conflict" });
  });

  it("compensates enqueue failure and records cleanup_pending if exact removal fails", async () => {
    const removed = createDependencies({ enqueue: vi.fn().mockRejectedValue(new Error("redis down")) });
    await expect(createSlideIntake(
      { userId: USER_ID, idempotencyKey: "upload-key-1", file: parsedFile() }, removed,
    )).rejects.toMatchObject({ code: "enqueue_failed" });
    expect(removed.remove).toHaveBeenCalledWith(`${ORG_ID}/${USER_ID}/${INTAKE_ID}.pdf`);
    expect(removed.markFailure).toHaveBeenCalledWith(INTAKE_ID, "failed", "enqueue_failed", true);

    const ambiguous = createDependencies({
      enqueue: vi.fn().mockRejectedValue(new Error("redis down")),
      remove: vi.fn().mockRejectedValue(new Error("storage down")),
    });
    await expect(createSlideIntake(
      { userId: USER_ID, idempotencyKey: "upload-key-1", file: parsedFile() }, ambiguous,
    )).rejects.toMatchObject({ code: "cleanup_pending" });
    expect(ambiguous.markFailure).toHaveBeenCalledWith(INTAKE_ID, "cleanup_pending", "enqueue_failed", false);
  });

  it("keeps a safe failed row when bucket validation or upload fails", async () => {
    const dependencies = createDependencies({
      assertPrivateBucket: vi.fn().mockRejectedValue(new Error("bucket is public")),
    });
    await expect(createSlideIntake(
      { userId: USER_ID, idempotencyKey: "upload-key-1", file: parsedFile() }, dependencies,
    )).rejects.toMatchObject({ code: "upload_failed" });
    expect(dependencies.upload).not.toHaveBeenCalled();
    expect(dependencies.markFailure).toHaveBeenCalledWith(INTAKE_ID, "failed", "upload_failed", false);
  });
});

describe("slide intake routes", () => {
  it("rejects unauthenticated collection and item requests before allocating service work", async () => {
    auth.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
    });
    const body = new FormData();
    body.append("file", new File([Buffer.from("%PDF-1.7\n")], "lesson.pdf", { type: "application/pdf" }));
    const post = await postIntake(new Request("http://localhost/api/slides/intakes", {
      method: "POST",
      headers: { "Idempotency-Key": "upload-key-1" },
      body,
    }));
    expect(post.status).toBe(401);

    const get = await getIntake(
      new Request(`http://localhost/api/slides/intakes/${INTAKE_ID}`),
      { params: Promise.resolve({ id: INTAKE_ID }) },
    );
    expect(get.status).toBe(401);
  });
});

describe("slide intake owner lifecycle", () => {
  it("returns only safe DTO fields and treats another owner's row as not found", async () => {
    const safe = await getSlideIntake(USER_ID, INTAKE_ID, lifecycleDependencies());
    expect(safe).not.toHaveProperty("storagePath");
    expect(safe).not.toHaveProperty("extractedText");

    await expect(getSlideIntake(PEER_ID, INTAKE_ID, lifecycleDependencies({
      loadOwned: vi.fn().mockResolvedValue(null),
    }))).rejects.toMatchObject({ code: "not_found" });
  });
});
