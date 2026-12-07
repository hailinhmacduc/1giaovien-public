import { beforeEach, describe, expect, it, vi } from "vitest";
import { homeroomStudentIntakePngBase64 } from "../e2e/homeroom-student-intake.fixture.js";

vi.mock("server-only", () => ({}));

import { replaceStudentPhoto, signStudentPhoto, validateStudentPhoto } from "../lib/homeroom/student-photos.js";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getStudentProfile: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/homeroom/students.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/homeroom/students.js")>()),
  getStudentProfile: mocks.getStudentProfile,
}));

import { POST } from "../app/api/homeroom/students/[classId]/[studentId]/photo/route.js";
import { GET as getStudent } from "../app/api/homeroom/students/[classId]/[studentId]/route.js";

const classId = "11111111-1111-4111-8111-111111111111";
const studentId = "22222222-2222-4222-8222-222222222222";
const organizationId = "33333333-3333-4333-8333-333333333333";
const context = { params: Promise.resolve({ classId, studentId }) };
const fixtures = {
  "image/png": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
  "image/jpeg": "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAHCf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ADoDFU3/2Q==",
  "image/webp": "UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoBAAEAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=",
} as const;
const validJpegFixture = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAHCf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ADoDFU3/2Q==";
const indexedInterlacedPngFixture = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACAQMAAAE/f6/xAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGUExURf8AAP///0EdNBEAAAABYktHRAH/Ai3eAAAAB3RJTUUH6ggXEQ04Bv25NwAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0wOC0yM1QxNzoxMzo1NiswMDowMGvNvXEAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMDgtMjNUMTc6MTM6NTYrMDA6MDAakAXNAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTA4LTIzVDE3OjEzOjU2KzAwOjAwTYUkEgAAAAtJREFUCNdjYAABAAAGAAFm9MlsAAAAAElFTkSuQmCC";
const foreignOrganizationId = "44444444-4444-4444-8444-444444444444";
const foreignStudentId = "55555555-5555-4555-8555-555555555555";

function image(bytes: number, type: string, name = "portrait.png") {
  const fixtureSource = type === "image/jpeg" ? validJpegFixture : fixtures[type as keyof typeof fixtures];
  const fixture = fixtureSource ? Buffer.from(fixtureSource, "base64") : new Uint8Array(bytes);
  const body = bytes > 5 * 1024 * 1024 ? new Uint8Array(bytes) : new Uint8Array(fixture);
  body.set(fixture);
  return new File([body], name, { type });
}

function imageFromBytes(bytes: number[], type: string, name = "portrait.png") {
  return new File([new Uint8Array(bytes)], name, { type });
}

function authorizedProfile(photoPath: string | null = null) {
  return {
    student: {
      id: studentId,
      full_name: "Nguyễn Minh Anh",
      student_code: null,
      gender: null,
      date_of_birth: null,
      email: null,
      phone: null,
      nickname: null,
      identifying_features: null,
      contact_address: null,
      photo_path: photoPath,
      status: "active",
    },
    group_id: null,
    group_name: null,
    role_label: null,
    guardians: [],
    grade_average: null,
    attendance: null,
    recent_events: [],
    alert: null,
  };
}

function photoService() {
  const upload = vi.fn<(path: string, body: ArrayBuffer, options: { contentType: string; upsert: boolean }) => Promise<{ data: { path: string }; error: null }>>(async () => ({ data: { path: "new-path" }, error: null }));
  const remove = vi.fn(async () => ({ data: [], error: null }));
  const createSignedUrl = vi.fn(async (path: string) => ({ data: { signedUrl: `https://storage.test/${path}` }, error: null }));
  const from = vi.fn(() => ({ upload, remove, createSignedUrl }));
  return { db: { storage: { from } } as never, upload, remove, createSignedUrl, from };
}

function photoSession(oldPath: string | null = `students/${organizationId}/${studentId}/99999999-9999-4999-8999-999999999999.png`) {
  const rpc = vi.fn<(...args: unknown[]) => Promise<{ data: string | null; error: Error | null }>>(async () => ({ data: oldPath, error: null }));
  const maybeSingle = vi.fn(async () => ({ data: { organization_id: organizationId }, error: null }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { db: { rpc, from } as never, rpc, from };
}

describe("student photo policy", () => {
  it("rejects files over the private bucket limit", async () => {
    await expect(validateStudentPhoto(image(6 * 1024 * 1024, "image/jpeg", "portrait.jpg")))
      .rejects.toThrow("image_too_large");
  });

  it("rejects image MIME types outside the private bucket allowlist", async () => {
    await expect(validateStudentPhoto(image(1024, "image/gif", "portrait.gif")))
      .rejects.toThrow("invalid_image");
  });

  it.each(["image/png", "image/jpeg", "image/webp"] as const)("normalizes a decodable %s to bytes and its exact MIME type", async (contentType) => {
    await expect(validateStudentPhoto(image(1024, contentType))).resolves.toMatchObject({
      contentType,
      bytes: expect.any(ArrayBuffer),
    });
  });

  it("accepts a Sharp-decodable indexed interlaced PNG", async () => {
    await expect(validateStudentPhoto(imageFromBytes([...Buffer.from(indexedInterlacedPngFixture, "base64")], "image/png")))
      .resolves.toMatchObject({ contentType: "image/png" });
  });

  it("accepts the exact PNG fixture uploaded by the homeroom intake E2E", async () => {
    await expect(validateStudentPhoto(imageFromBytes([...Buffer.from(homeroomStudentIntakePngBase64, "base64")], "image/png", "student.png")))
      .resolves.toMatchObject({ contentType: "image/png" });
  });

  it("rejects a claimed PNG whose bytes are not an image", async () => {
    await expect(validateStudentPhoto(imageFromBytes(new Array(1024).fill(0), "image/png")))
      .rejects.toThrow("invalid_image");
  });

  it("rejects a claimed PNG whose magic bytes identify a different allowed format", async () => {
    await expect(validateStudentPhoto(imageFromBytes([0xff, 0xd8, 0xff, 0xe0], "image/png")))
      .rejects.toThrow("invalid_image");
  });

  it.each(["image/png", "image/jpeg", "image/webp"] as const)("rejects truncated %s data despite a valid leading signature", async (contentType) => {
    const fixture = Buffer.from(contentType === "image/jpeg" ? validJpegFixture : fixtures[contentType], "base64");
    await expect(validateStudentPhoto(imageFromBytes([...fixture.subarray(0, -1)], contentType)))
      .rejects.toThrow("invalid_image");
  });

  it("rejects JPEG bytes with a valid container but invalid compressed image data", async () => {
    const malformed = Buffer.from(validJpegFixture, "base64");
    malformed[malformed.length - 12] = 0xff;

    await expect(validateStudentPhoto(imageFromBytes([...malformed], "image/jpeg", "portrait.jpg")))
      .rejects.toThrow("invalid_image");
  });

  it("stores a replacement under the authorized organization without upsert", async () => {
    const session = photoSession();
    const service = photoService();

    const result = await replaceStudentPhoto({
      sessionDb: session.db,
      serviceDb: service.db,
      classId,
      studentId,
      file: image(1024, "image/png"),
    });

    expect(service.from).toHaveBeenCalledWith("homeroom");
    expect(service.upload).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^students/${organizationId}/${studentId}/[0-9a-f-]+\\.png$`)),
      expect.any(ArrayBuffer),
      { contentType: "image/png", upsert: false },
    );
    expect(session.rpc).toHaveBeenCalledWith("homeroom_set_student_photo_path", {
      p_class_id: classId,
      p_student_id: studentId,
      p_photo_path: result.photoPath,
    });
    expect(service.remove).toHaveBeenCalledWith([`students/${organizationId}/${studentId}/99999999-9999-4999-8999-999999999999.png`]);
    expect(session.rpc.mock.invocationCallOrder[0]).toBeLessThan(service.remove.mock.invocationCallOrder[0]!);
    expect(result.photoUrl).toBe(`https://storage.test/${result.photoPath}`);
  });

  it("cleans its new object when the manager-gated path update fails", async () => {
    const session = photoSession();
    session.rpc.mockResolvedValueOnce({ data: null, error: new Error("forbidden") });
    const service = photoService();

    await expect(replaceStudentPhoto({
      sessionDb: session.db,
      serviceDb: service.db,
      classId,
      studentId,
      file: image(1024, "image/webp", "portrait.webp"),
    })).rejects.toThrow("forbidden");

    const uploadedPath = service.upload.mock.calls[0]?.[0];
    expect(service.remove).toHaveBeenCalledWith([uploadedPath]);
    expect(service.remove).not.toHaveBeenCalledWith([`students/${organizationId}/${studentId}/99999999-9999-4999-8999-999999999999.png`]);
  });

  it("returns a short-lived signed URL only for a supplied private path", async () => {
    const service = photoService();

    const path = `students/${organizationId}/${studentId}/88888888-8888-4888-8888-888888888888.png`;
    await expect(signStudentPhoto(service.db, path, organizationId, studentId))
      .resolves.toBe(`https://storage.test/${path}`);
    expect(service.createSignedUrl).toHaveBeenCalledWith(path, 120);
  });

  it("refuses to sign another student's canonical-looking object path", async () => {
    const service = photoService();
    const foreignPath = `students/${foreignOrganizationId}/${foreignStudentId}/88888888-8888-4888-8888-888888888888.png`;

    await expect(signStudentPhoto(service.db, foreignPath, organizationId, studentId)).resolves.toBeNull();
    expect(service.createSignedUrl).not.toHaveBeenCalled();
  });
});

describe("student photo routes", () => {
  beforeEach(() => {
    mocks.createServerSupabase.mockReset();
    mocks.createServiceSupabase.mockReset();
    mocks.getStudentProfile.mockReset();
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "user-1" } }, error: null })) },
      rpc: vi.fn(async () => ({ data: organizationId, error: null })),
      from: vi.fn(() => ({ select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: { organization_id: organizationId }, error: null })) })) })) })),
    });
    mocks.getStudentProfile.mockResolvedValue(authorizedProfile());
  });

  it("returns invalid_image before creating a service client for a disallowed photo", async () => {
    const body = new FormData();
    body.set("photo", image(1024, "image/gif", "portrait.gif"));

    const response = await POST(new Request("http://localhost/api", { method: "POST", body }), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_image" });
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("rejects an oversized multipart stream before constructing the service client", async () => {
    let emittedBytes = 0;
    const chunk = new Uint8Array(64 * 1024);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (emittedBytes >= 6 * 1024 * 1024) return controller.close();
        emittedBytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const request = new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=photo" },
      body,
      duplex: "half",
    } as RequestInit);

    const response = await POST(request, context);

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
    expect(emittedBytes).toBeLessThan(6 * 1024 * 1024);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it.each([
    ["42501", "forbidden", 403],
    ["P0002", "not_found", 404],
  ])("rejects a session photo preflight %s before constructing the service client", async (code, error, status) => {
    const preflight = vi.fn(async () => ({ data: null, error: { code } }));
    mocks.createServerSupabase.mockResolvedValueOnce({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "reader-1" } }, error: null })) },
      rpc: preflight,
    });
    const body = new FormData();
    body.set("photo", image(1024, "image/png"));

    const response = await POST(new Request("http://localhost/api", { method: "POST", body }), context);

    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error });
    expect(preflight).toHaveBeenCalledWith("homeroom_preflight_student_photo_update", {
      p_class_id: classId,
      p_student_id: studentId,
    });
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("signs a profile photo only after the RLS profile read and never returns the raw path", async () => {
    const service = photoService();
    const ownedPath = `students/${organizationId}/${studentId}/66666666-6666-4666-8666-666666666666.png`;
    mocks.getStudentProfile.mockResolvedValueOnce(authorizedProfile(ownedPath));
    mocks.createServiceSupabase.mockReturnValue(service.db);

    const response = await getStudent(new Request("http://localhost/api"), context);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ student: { photo_url: `https://storage.test/${ownedPath}` } });
    expect(body.student).not.toHaveProperty("photo_path");
    expect(service.createSignedUrl).toHaveBeenCalledWith(ownedPath, 120);
  });

  it("does not sign an arbitrary foreign profile path", async () => {
    const service = photoService();
    const foreignPath = `students/${foreignOrganizationId}/${foreignStudentId}/66666666-6666-4666-8666-666666666666.png`;
    mocks.getStudentProfile.mockResolvedValueOnce(authorizedProfile(foreignPath));
    mocks.createServiceSupabase.mockReturnValue(service.db);

    const response = await getStudent(new Request("http://localhost/api"), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ student: { photo_url: null } });
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
    expect(service.createSignedUrl).not.toHaveBeenCalled();
  });
});
