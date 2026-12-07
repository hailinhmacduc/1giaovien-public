import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  replaceTeacherAvatar: vi.fn(),
  removeTeacherAvatar: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/settings/avatar.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/settings/avatar.js")>()),
  replaceTeacherAvatar: mocks.replaceTeacherAvatar,
  removeTeacherAvatar: mocks.removeTeacherAvatar,
}));

import { DELETE, POST } from "../app/api/settings/avatar/route.js";

const userId = "11111111-1111-4111-8111-111111111111";
const avatarPath = `teachers/${userId}/33333333-3333-4333-8333-333333333333.webp`;
const avatarUrl = `https://db.example.com/storage/v1/object/public/avatars/${avatarPath}`;
const pngFixture = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";

function signedIn(user: { id: string } | null = { id: userId }) {
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: async () => ({ data: { user } }) } });
}

function uploadRequest(file: File, field = "avatar") {
  const body = new FormData();
  body.set(field, file);
  return new Request("http://localhost/api/settings/avatar", { method: "POST", body });
}

function pngFile() {
  return new File([Buffer.from(pngFixture, "base64")], "avatar.png", { type: "image/png" });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.replaceTeacherAvatar.mockResolvedValue({ avatarPath, avatarUrl });
  mocks.removeTeacherAvatar.mockResolvedValue(undefined);
  signedIn();
});

describe("POST /api/settings/avatar", () => {
  it("stores the upload and answers with its public URL", async () => {
    const response = await POST(uploadRequest(pngFile()));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ avatar_url: avatarUrl });
    expect(mocks.replaceTeacherAvatar).toHaveBeenCalledWith(expect.objectContaining({ userId }));
  });

  it("refuses an anonymous caller before touching Storage", async () => {
    signedIn(null);

    const response = await POST(uploadRequest(pngFile()));

    expect(response.status).toBe(401);
    expect(mocks.replaceTeacherAvatar).not.toHaveBeenCalled();
  });

  it("rejects a request whose form field holds no file", async () => {
    const body = new FormData();
    body.set("avatar", "not-a-file");
    const response = await POST(new Request("http://localhost/api/settings/avatar", { method: "POST", body }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_image" });
    expect(mocks.replaceTeacherAvatar).not.toHaveBeenCalled();
  });

  it("rejects a payload that is not a decodable image", async () => {
    const response = await POST(uploadRequest(new File([Buffer.from("<svg onload=alert(1)>")], "avatar.png", { type: "image/png" })));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_image" });
    expect(mocks.replaceTeacherAvatar).not.toHaveBeenCalled();
  });

  it("refuses an oversized upload without reading the body", async () => {
    const request = new Request("http://localhost/api/settings/avatar", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(20 * 1024 * 1024) },
      body: "x",
    });

    const response = await POST(request);

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("reports a storage failure as a server error", async () => {
    mocks.replaceTeacherAvatar.mockRejectedValue(new Error("storage down"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await POST(uploadRequest(pngFile()));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "internal_error" });
    consoleError.mockRestore();
  });
});

describe("DELETE /api/settings/avatar", () => {
  it("clears the teacher's avatar", async () => {
    const response = await DELETE();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(mocks.removeTeacherAvatar).toHaveBeenCalledWith(expect.objectContaining({ userId }));
  });

  it("refuses an anonymous caller", async () => {
    signedIn(null);

    const response = await DELETE();

    expect(response.status).toBe(401);
    expect(mocks.removeTeacherAvatar).not.toHaveBeenCalled();
  });
});
