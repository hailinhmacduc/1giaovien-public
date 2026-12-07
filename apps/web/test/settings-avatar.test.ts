import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";

vi.mock("server-only", () => ({}));

import {
  avatarPublicUrl,
  isOwnedAvatarPath,
  removeTeacherAvatar,
  replaceTeacherAvatar,
  validateAvatarImage,
} from "../lib/settings/avatar.js";

const userId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const objectId = "33333333-3333-4333-8333-333333333333";

/** 1×1 opaque PNG — the smallest input a teacher could plausibly upload. */
const pngFixture = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";

function pngFile(name = "avatar.png") {
  return new File([Buffer.from(pngFixture, "base64")], name, { type: "image/png" });
}

function fakeStorage(overrides: { uploadError?: unknown } = {}) {
  const calls = { uploaded: [] as Array<{ path: string; contentType?: string }>, removed: [] as string[][] };
  const bucket = {
    upload: vi.fn(async (path: string, _body: unknown, options?: { contentType?: string }) => {
      calls.uploaded.push({ path, contentType: options?.contentType });
      return { error: overrides.uploadError ?? null };
    }),
    remove: vi.fn(async (paths: string[]) => {
      calls.removed.push(paths);
      return { error: null };
    }),
    getPublicUrl: vi.fn((path: string) => ({ data: { publicUrl: `https://db.example.com/storage/v1/object/public/avatars/${path}` } })),
  };
  return { calls, serviceDb: { storage: { from: vi.fn(() => bucket) } } as never };
}

function fakeSessionDb(rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>) {
  return { rpc: vi.fn(rpc) } as never;
}

describe("isOwnedAvatarPath", () => {
  it("accepts a webp object inside the owner's own folder", () => {
    expect(isOwnedAvatarPath(`teachers/${userId}/${objectId}.webp`, userId)).toBe(true);
  });

  it("rejects an object belonging to another teacher", () => {
    expect(isOwnedAvatarPath(`teachers/${otherUserId}/${objectId}.webp`, userId)).toBe(false);
  });

  it("rejects a path that escapes the avatar folder", () => {
    expect(isOwnedAvatarPath(`teachers/${userId}/../${objectId}.webp`, userId)).toBe(false);
  });

  it("rejects a non-webp object", () => {
    expect(isOwnedAvatarPath(`teachers/${userId}/${objectId}.svg`, userId)).toBe(false);
  });
});

describe("validateAvatarImage", () => {
  it("re-encodes an uploaded photo as a 256×256 webp", async () => {
    const webp = await validateAvatarImage(pngFile());
    const metadata = await sharp(webp).metadata();
    expect(metadata.format).toBe("webp");
    expect(metadata.width).toBe(256);
    expect(metadata.height).toBe(256);
  });

  it("rejects a file larger than the upload limit", async () => {
    const huge = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "huge.png", { type: "image/png" });
    await expect(validateAvatarImage(huge)).rejects.toThrow("image_too_large");
  });

  it("rejects bytes that are not a decodable image", async () => {
    const fake = new File([Buffer.from("<svg onload=alert(1)>")], "avatar.png", { type: "image/png" });
    await expect(validateAvatarImage(fake)).rejects.toThrow("invalid_image");
  });

  it("rejects a content type the bucket does not accept", async () => {
    const gif = new File([Buffer.from(pngFixture, "base64")], "avatar.gif", { type: "image/gif" });
    await expect(validateAvatarImage(gif)).rejects.toThrow("invalid_image");
  });
});

describe("replaceTeacherAvatar", () => {
  it("uploads a webp, points the profile at it and returns its public URL", async () => {
    const { calls, serviceDb } = fakeStorage();
    const sessionDb = fakeSessionDb(async () => ({ data: null, error: null }));

    const result = await replaceTeacherAvatar({ sessionDb, serviceDb, userId, file: pngFile() });

    expect(calls.uploaded).toHaveLength(1);
    expect(calls.uploaded[0]?.contentType).toBe("image/webp");
    expect(isOwnedAvatarPath(result.avatarPath, userId)).toBe(true);
    expect(result.avatarUrl).toBe(`https://db.example.com/storage/v1/object/public/avatars/${result.avatarPath}`);
    expect((sessionDb as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc)
      .toHaveBeenCalledWith("set_teacher_avatar_path", { p_path: result.avatarPath });
    expect(calls.removed).toEqual([]);
  });

  it("deletes the replaced object once the pointer has moved", async () => {
    const previousPath = `teachers/${userId}/${objectId}.webp`;
    const { calls, serviceDb } = fakeStorage();
    const sessionDb = fakeSessionDb(async () => ({ data: previousPath, error: null }));

    await replaceTeacherAvatar({ sessionDb, serviceDb, userId, file: pngFile() });

    expect(calls.removed).toEqual([[previousPath]]);
  });

  it("leaves another teacher's object alone when the stored pointer is foreign", async () => {
    const { calls, serviceDb } = fakeStorage();
    const sessionDb = fakeSessionDb(async () => ({ data: `teachers/${otherUserId}/${objectId}.webp`, error: null }));

    await replaceTeacherAvatar({ sessionDb, serviceDb, userId, file: pngFile() });

    expect(calls.removed).toEqual([]);
  });

  it("removes the uploaded object when the profile refuses the new pointer", async () => {
    const { calls, serviceDb } = fakeStorage();
    const sessionDb = fakeSessionDb(async () => ({ data: null, error: { code: "42501", message: "settings_unauthorized" } }));

    await expect(replaceTeacherAvatar({ sessionDb, serviceDb, userId, file: pngFile() })).rejects.toMatchObject({ code: "42501" });

    expect(calls.removed).toEqual([[calls.uploaded[0]?.path]]);
  });
});

describe("removeTeacherAvatar", () => {
  it("clears the pointer and deletes the object it was holding", async () => {
    const previousPath = `teachers/${userId}/${objectId}.webp`;
    const { calls, serviceDb } = fakeStorage();
    const sessionDb = fakeSessionDb(async () => ({ data: previousPath, error: null }));

    await removeTeacherAvatar({ sessionDb, serviceDb, userId });

    expect((sessionDb as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc)
      .toHaveBeenCalledWith("set_teacher_avatar_path", { p_path: null });
    expect(calls.removed).toEqual([[previousPath]]);
  });

  it("stays quiet when the teacher had no avatar", async () => {
    const { calls, serviceDb } = fakeStorage();
    const sessionDb = fakeSessionDb(async () => ({ data: null, error: null }));

    await removeTeacherAvatar({ sessionDb, serviceDb, userId });

    expect(calls.removed).toEqual([]);
  });
});

describe("avatarPublicUrl", () => {
  it("builds the public URL for the owner's object", () => {
    const { serviceDb } = fakeStorage();
    expect(avatarPublicUrl(serviceDb, `teachers/${userId}/${objectId}.webp`, userId))
      .toBe(`https://db.example.com/storage/v1/object/public/avatars/teachers/${userId}/${objectId}.webp`);
  });

  it("returns null for a stored path that is not the owner's avatar", () => {
    const { serviceDb } = fakeStorage();
    expect(avatarPublicUrl(serviceDb, `teachers/${otherUserId}/${objectId}.webp`, userId)).toBeNull();
    expect(avatarPublicUrl(serviceDb, null, userId)).toBeNull();
  });
});
