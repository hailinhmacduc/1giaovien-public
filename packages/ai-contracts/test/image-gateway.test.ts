import { describe, expect, it, vi } from "vitest";
import { createImageGateway } from "../src/image-gateway.js";

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

describe("createImageGateway", () => {
  it("trả null khi provider thật chưa khai model tranh", () => {
    expect(createImageGateway({ AI_PROVIDER: "openai-compatible", AI_API_KEY: "k" })).toBeNull();
  });

  it("fake trả PNG hợp lệ", async () => {
    const gateway = createImageGateway({ AI_PROVIDER: "fake" })!;
    const out = await gateway.generateImage("a red apple", { aspect: "square" });
    expect(out.mimeType).toBe("image/png");
    expect(Array.from(out.bytes.slice(0, 4))).toEqual(PNG_MAGIC);
  });

  it("gọi /images/generations đúng tham số và giải mã b64_json", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [{ b64_json: jpeg.toString("base64") }] }), { status: 200 }));
    const gateway = createImageGateway(
      { AI_PROVIDER: "openai-compatible", AI_API_KEY: "secret", AI_MODEL_ILLUSTRATION: "Image" },
      { fetchImpl },
    )!;
    const out = await gateway.generateImage("kids with piggy bank", { aspect: "landscape" });
    expect(out.mimeType).toBe("image/jpeg");
    expect(Buffer.from(out.bytes)).toEqual(jpeg);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://router.example.test/v1/images/generations");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret");
    expect(JSON.parse(init.body as string)).toEqual({ model: "Image", prompt: "kids with piggy bank", size: "1536x1024", quality: "low", n: 1 });
  });

  it("ném illustration_failed khi provider trả lỗi", async () => {
    const fetchImpl = vi.fn(async () => new Response("error code: 524", { status: 524 }));
    const gateway = createImageGateway({ AI_PROVIDER: "openai-compatible", AI_API_KEY: "k", AI_MODEL_ILLUSTRATION: "Image" }, { fetchImpl })!;
    await expect(gateway.generateImage("x", { aspect: "square" })).rejects.toThrow("illustration_failed");
  });
});
