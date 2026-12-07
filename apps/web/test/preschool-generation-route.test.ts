import { beforeEach, describe, expect, it, vi } from "vitest";

const ids = {
  user: "11111111-1111-4111-8111-111111111111",
  run: "22222222-2222-4222-8222-222222222222",
};
const input = {
  topic: "Lá cây",
  ageGroup: "4-5",
  kind: "activity",
  domain: "cognitive",
  durationMinutes: 25,
  objectives: "Quan sát lá.",
  materials: "Lá lớn.",
  notes: "",
};
const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  boundedJson: vi.fn(),
  requestGeneration: vi.fn(),
  getGeneration: vi.fn(),
}));

vi.mock("../lib/preschool/api.js", () => ({
  preschoolAccess: mocks.access,
  boundedJson: mocks.boundedJson,
}));
vi.mock("../lib/preschool/generation.js", () => ({
  requestPreschoolGeneration: mocks.requestGeneration,
  getPreschoolGeneration: mocks.getGeneration,
}));

import { POST } from "../app/api/preschool/generations/route.js";
import { GET } from "../app/api/preschool/generations/[id]/route.js";

function post(key = ids.run): Request {
  return new Request("http://localhost/api/preschool/generations", {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify(input),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({ db: { owner: true }, user: { id: ids.user } });
  mocks.boundedJson.mockResolvedValue(input);
  mocks.requestGeneration.mockResolvedValue({
    id: ids.run,
    planId: ids.run,
    status: "queued",
    result: null,
    error: null,
    source: "fake",
    expiresAt: "2026-09-13T14:00:00.000Z",
  });
});

describe("preschool generation routes", () => {
  it("stops unauthorized/setup requests before durable reservation", async () => {
    for (const status of [401, 403]) {
      mocks.access.mockResolvedValueOnce({ response: Response.json({ error: "denied" }, { status }) });
      expect((await POST(post())).status).toBe(status);
    }
    expect(mocks.requestGeneration).not.toHaveBeenCalled();
  });

  it("rejects invalid body and exact UUID key before reservation", async () => {
    mocks.boundedJson.mockResolvedValueOnce({ ...input, ownerId: ids.user });
    expect((await POST(post())).status).toBe(400);
    mocks.boundedJson.mockResolvedValueOnce(input);
    expect((await POST(post("not-a-uuid"))).status).toBe(400);
    expect(mocks.requestGeneration).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON with 400 before reservation", async () => {
    mocks.boundedJson.mockRejectedValueOnce(new SyntaxError("Unexpected end of JSON input"));
    const response = await POST(post());
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_generation_request" });
    expect(mocks.requestGeneration).not.toHaveBeenCalled();
  });

  it("returns the durable DTO with 202 nonterminal and 200 terminal", async () => {
    const queued = await POST(post());
    expect(queued.status).toBe(202);
    await expect(queued.json()).resolves.toEqual({ run: expect.objectContaining({ id: ids.run, status: "queued" }) });
    mocks.requestGeneration.mockResolvedValueOnce({
      id: ids.run,
      planId: ids.run,
      status: "failed",
      result: null,
      error: "enqueue_failed",
      source: "fake",
      expiresAt: "2026-09-13T14:00:00.000Z",
    });
    expect((await POST(post())).status).toBe(200);
  });

  it("maps an ownership/payload collision to a generic conflict", async () => {
    mocks.requestGeneration.mockRejectedValueOnce(Object.assign(new Error("private detail"), { code: "preschool_generation_conflict" }));
    const response = await POST(post());
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "generation_conflict" });
  });

  it("does not leak infrastructure details", async () => {
    mocks.requestGeneration.mockRejectedValueOnce(new Error("postgres host private.internal refused password"));
    const response = await POST(post());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private.internal");
  });

  it("does not turn a later internal parsing failure into a definitive input rejection", async () => {
    mocks.requestGeneration.mockRejectedValueOnce(new SyntaxError("private internal payload"));
    const response = await POST(post());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private internal");
  });

  it("maps the quota RPC exception to exhausted quota without leaking database details", async () => {
    mocks.requestGeneration.mockRejectedValueOnce({ code: "P0001", message: "QUOTA_EXHAUSTED", details: "private database detail" });
    const response = await POST(post());
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({ error: {
      code: "QUOTA_EXHAUSTED",
      message: "Gói hiện tại đã hết lượt soạn giáo án AI.",
    } });
  });

  it("does not interpret an arbitrary SQL exception as a quota denial", async () => {
    mocks.requestGeneration.mockRejectedValueOnce({ code: "P0001", message: "private QUOTA_EXHAUSTED detail" });
    const response = await POST(post());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private");
  });

  it("owner GET returns a durable run while absent/foreign is 404", async () => {
    mocks.getGeneration.mockResolvedValueOnce({ id: ids.run, planId: ids.run, status: "completed", result: { title: "Nháp" }, error: null, source: "ai", expiresAt: "x" });
    const found = await GET(new Request(`http://localhost/api/preschool/generations/${ids.run}`), { params: Promise.resolve({ id: ids.run }) });
    expect(found.status).toBe(200);
    mocks.getGeneration.mockResolvedValueOnce(null);
    const hidden = await GET(new Request(`http://localhost/api/preschool/generations/${ids.run}`), { params: Promise.resolve({ id: ids.run }) });
    expect(hidden.status).toBe(404);
  });
});
