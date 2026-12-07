import { describe, expect, it, vi } from "vitest";
import type { AIGateway, ImageGateway } from "@soanday/ai-contracts";
import { createFakeGateway } from "@soanday/ai-contracts";
import type { AiSlideDeckDocumentV1 } from "@soanday/domain";
import {
  minFontPxForSource,
  runAiSlideCanvasJob,
  type AiSlideCanvasDependencies,
  type AiSlideCanvasStore,
  type AiSlideDeckRow,
} from "../src/jobs/ai-slide-canvas.js";

function baseRow(overrides: Partial<AiSlideDeckRow> = {}): AiSlideDeckRow {
  return {
    id: "deck-1",
    organizationId: "org-1",
    ownerUserId: "user-1",
    sourceKind: "lesson",
    sourceText: "{\"metadata\":{\"title\":\"Bài 21\"}}",
    prompt: "Hoạt hình vui nhộn",
    title: "Bài 21",
    status: "queued",
    document: null,
    revision: 0,
    quotaSubscriptionId: "sub-1",
    ...overrides,
  };
}

function memoryStore(initial: AiSlideDeckRow) {
  let row = { ...initial };
  const uploads: string[] = [];
  const store: AiSlideCanvasStore = {
    async claimGenerate() {
      if (row.status !== "queued" && row.status !== "generating") return null;
      row = { ...row, status: "generating" };
      return row;
    },
    async claimEdit(_deckId, revision) {
      if (row.status !== "updating" || row.revision !== revision) return null;
      return row;
    },
    async saveReady(_deckId, _token, document, revision) {
      row = { ...row, status: "ready", document, revision, errorCode: null };
      return true;
    },
    async markFailed(_deckId, errorCode) {
      if (row.status !== "queued" && row.status !== "generating") return null;
      row = { ...row, status: "failed", errorCode };
      return row;
    },
    async releaseEdit(_deckId, errorCode) {
      if (row.status === "updating") row = { ...row, status: "ready", errorCode };
    },
    async uploadImage(path) {
      uploads.push(path);
    },
  };
  return { store, get row() { return row; }, uploads };
}

function deps(store: AiSlideCanvasStore, overrides: Partial<AiSlideCanvasDependencies> = {}): AiSlideCanvasDependencies {
  return {
    store,
    gateway: createFakeGateway(),
    imageGateway: { generateImage: vi.fn(async () => ({ bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mimeType: "image/png" as const })) },
    logUsage: vi.fn(async () => {}),
    refund: vi.fn(async () => {}),
    randomToken: () => "token-1",
    ...overrides,
  };
}

describe("runAiSlideCanvasJob — generate", () => {
  it("lưu bộ slide đã lọc, gán id s1.., vẽ tranh cho slide có chỗ tranh", async () => {
    const mem = memoryStore(baseRow());
    const d = deps(mem.store);
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "generate" }, d);
    const doc = mem.row.document as AiSlideDeckDocumentV1;
    expect(mem.row.status).toBe("ready");
    expect(mem.row.revision).toBe(1);
    expect(doc.schemaVersion).toBe("ai-slide-deck-v1");
    expect(doc.slides.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4", "s5"]);
    expect(doc.slides[0]!.html).toContain('data-slot="t1"');
    const withImage = doc.slides.filter((s) => s.image);
    expect(withImage).toHaveLength(1);
    expect(withImage[0]!.image!.storagePath).toMatch(/^org-1\/deck-1\/s4-[0-9a-z]+\.png$/u);
    expect(mem.uploads).toHaveLength(1);
    expect(d.logUsage).toHaveBeenCalledWith(expect.objectContaining({ id: "deck-1" }), true, d.gateway);
  });

  it("tranh lỗi thì bộ slide vẫn ready, slide mất tranh chứ không hỏng", async () => {
    const mem = memoryStore(baseRow());
    const imageGateway: ImageGateway = { generateImage: vi.fn(async () => { throw new Error("illustration_failed: HTTP 524"); }) };
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "generate" }, deps(mem.store, { imageGateway }));
    const doc = mem.row.document as AiSlideDeckDocumentV1;
    expect(mem.row.status).toBe("ready");
    expect(doc.slides.find((s) => s.image)!.image!.storagePath).toBeNull();
  });

  it("tranh lỗi mạng lần đầu (522/fetch failed) thì thử lại một lần", async () => {
    const mem = memoryStore(baseRow());
    let calls = 0;
    const imageGateway: ImageGateway = { generateImage: vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("illustration_failed: HTTP 522");
      return { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mimeType: "image/png" as const };
    }) };
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "generate" }, deps(mem.store, { imageGateway }));
    const doc = mem.row.document as AiSlideDeckDocumentV1;
    expect(calls).toBe(2);
    expect(doc.slides.find((s) => s.image)!.image!.storagePath).not.toBeNull();
  });

  it("không có image gateway thì bỏ qua tranh", async () => {
    const mem = memoryStore(baseRow());
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "generate" }, deps(mem.store, { imageGateway: null }));
    expect(mem.row.status).toBe("ready");
    expect(mem.uploads).toHaveLength(0);
  });

  it("output hỏng hai lần thì ném invalid_ai_output (đúng một lần sửa)", async () => {
    const mem = memoryStore(baseRow());
    const generateStructured = vi.fn(async () => ({ title: "x", theme: { css: "" }, slides: [] }));
    const gateway = { generateStructured } as unknown as AIGateway;
    await expect(runAiSlideCanvasJob({ deckId: "deck-1", mode: "generate" }, deps(mem.store, { gateway }))).rejects.toThrow("invalid_ai_output");
    expect(generateStructured).toHaveBeenCalledTimes(2);
    expect((generateStructured.mock.calls[1] as unknown[])[1]).toMatchObject({ repair: { errors: expect.any(Array) } });
  });

  it("lần thử cuối thất bại thì đánh dấu failed và hoàn lượt đúng một lần", async () => {
    const mem = memoryStore(baseRow());
    const gateway = { generateStructured: vi.fn(async () => { throw new Error("upstream 503"); }) } as unknown as AIGateway;
    const d = deps(mem.store, { gateway });
    await expect(runAiSlideCanvasJob({ deckId: "deck-1", mode: "generate" }, d, { isFinalAttempt: true })).rejects.toThrow();
    expect(mem.row.status).toBe("failed");
    expect(mem.row.errorCode).toBe("ai_unavailable");
    expect(d.refund).toHaveBeenCalledTimes(1);
  });

  it("chưa phải lần cuối thì không hoàn lượt, không đánh dấu failed", async () => {
    const mem = memoryStore(baseRow());
    const gateway = { generateStructured: vi.fn(async () => { throw new Error("upstream 503"); }) } as unknown as AIGateway;
    const d = deps(mem.store, { gateway });
    await expect(runAiSlideCanvasJob({ deckId: "deck-1", mode: "generate" }, d, { isFinalAttempt: false })).rejects.toThrow();
    expect(mem.row.status).toBe("generating");
    expect(d.refund).not.toHaveBeenCalled();
  });

  it("bộ đã ready thì job lặp lại không làm gì", async () => {
    const mem = memoryStore(baseRow({ status: "ready", revision: 3 }));
    const d = deps(mem.store);
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "generate" }, d);
    expect(mem.row.revision).toBe(3);
    expect(d.logUsage).not.toHaveBeenCalled();
  });
});

function readyDoc(): AiSlideDeckDocumentV1 {
  return {
    schemaVersion: "ai-slide-deck-v1",
    title: "Bài 21",
    themeCss: ".slide{color:#111}",
    slides: [
      { id: "s1", html: '<h1 data-slot="t1">Bìa</h1>', notes: "", image: null },
      { id: "s2", html: '<h2 data-slot="t1">Tình huống</h2><img data-img alt="x">', notes: "", image: { prompt: "piggy bank", aspect: "square", storagePath: "org-1/deck-1/s2-old.png" } },
      { id: "s3", html: '<h2 data-slot="t1">Tổng kết</h2>', notes: "", image: null },
    ],
  };
}

describe("runAiSlideCanvasJob — edits", () => {
  it("redesign chỉ thay đúng slide được chọn và tăng revision", async () => {
    const mem = memoryStore(baseRow({ status: "updating", document: readyDoc(), revision: 4 }));
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "redesign", slideId: "s3", instruction: "chữ to hơn", revision: 4 }, deps(mem.store));
    const doc = mem.row.document as AiSlideDeckDocumentV1;
    expect(mem.row.status).toBe("ready");
    expect(mem.row.revision).toBe(5);
    expect(doc.slides[2]!.html).toContain("chữ to hơn");
    expect(doc.slides[2]!.html).toContain('data-slot="t1"');
    expect(doc.slides[0]).toEqual(readyDoc().slides[0]);
    expect(doc.slides[1]).toEqual(readyDoc().slides[1]);
  });

  it("revision lệch thì job cũ đứng yên", async () => {
    const mem = memoryStore(baseRow({ status: "updating", document: readyDoc(), revision: 5 }));
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "redesign", slideId: "s3", revision: 4 }, deps(mem.store));
    expect(mem.row.status).toBe("updating");
    expect(mem.row.revision).toBe(5);
  });

  it("redraw vẽ tranh mới theo lời dặn và giữ nguyên chữ", async () => {
    const mem = memoryStore(baseRow({ status: "updating", document: readyDoc(), revision: 2 }));
    const imageGateway: ImageGateway = { generateImage: vi.fn(async () => ({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 0]), mimeType: "image/jpeg" as const })) };
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "redraw", slideId: "s2", instruction: "màu hồng", revision: 2 }, deps(mem.store, { imageGateway }));
    const slide = (mem.row.document as AiSlideDeckDocumentV1).slides[1]!;
    expect(imageGateway.generateImage).toHaveBeenCalledWith("piggy bank. màu hồng", { aspect: "square" });
    expect(slide.image!.storagePath).toMatch(/^org-1\/deck-1\/s2-[0-9a-z]+\.jpg$/u);
    expect(slide.html).toBe(readyDoc().slides[1]!.html);
    expect(mem.row.status).toBe("ready");
  });

  it("redraw trên slide không có chỗ tranh thì trả về ready kèm lỗi", async () => {
    const mem = memoryStore(baseRow({ status: "updating", document: readyDoc(), revision: 2 }));
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "redraw", slideId: "s1", revision: 2 }, deps(mem.store));
    expect(mem.row.status).toBe("ready");
    expect(mem.row.errorCode).toBe("slide_has_no_image");
    expect(mem.row.revision).toBe(2);
  });

  it("lần thử cuối của một lần sửa thất bại thì mở khoá bộ slide, không hoàn lượt", async () => {
    const mem = memoryStore(baseRow({ status: "updating", document: readyDoc(), revision: 2 }));
    const gateway = { generateStructured: vi.fn(async () => { throw new Error("timeout"); }) } as unknown as AIGateway;
    const d = deps(mem.store, { gateway });
    await expect(runAiSlideCanvasJob({ deckId: "deck-1", mode: "redesign", slideId: "s1", revision: 2 }, d, { isFinalAttempt: true })).rejects.toThrow();
    expect(mem.row.status).toBe("ready");
    expect(mem.row.errorCode).toBe("ai_unavailable");
    expect(d.refund).not.toHaveBeenCalled();
  });
});

describe("runAiSlideCanvasJob — phong cách tranh đồng nhất", () => {
  const STYLE = "vintage watercolor and ink on aged paper, muted earth tones, 1940s northern Vietnam";
  const png = () => ({ generateImage: vi.fn(async () => ({ bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mimeType: "image/png" as const })) });
  const structured = (value: unknown) => ({ generateStructured: vi.fn(async () => value) } as unknown as AIGateway);

  it("lúc tạo: lưu imageStyle chung của bộ và ghép vào mọi tranh", async () => {
    const mem = memoryStore(baseRow());
    const draft = {
      title: "Vợ nhặt",
      imageStyle: STYLE,
      theme: { css: ".slide{color:#111}" },
      slides: [
        { html: "<h1>Vợ nhặt</h1>", notes: "", image: null },
        { html: '<h2>Tràng</h2><img data-img alt="Tràng" style="width:400px;height:400px">', notes: "", image: { prompt: "a young peasant man smiling on a village road", aspect: "portrait" } },
        { html: "<h2>Bối cảnh</h2>", notes: "", image: null },
        { html: "<h2>Tổng kết</h2>", notes: "", image: null },
      ],
    };
    const imageGateway = png();
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "generate" }, deps(mem.store, { gateway: structured(draft), imageGateway }));
    const doc = mem.row.document as AiSlideDeckDocumentV1;
    expect(doc.imageStyle).toBe(STYLE);
    expect(doc.slides[1]!.image!.prompt).toBe("a young peasant man smiling on a village road");
    const sent = (imageGateway.generateImage.mock.calls[0] as unknown[])[0] as string;
    expect(sent).toContain("a young peasant man smiling on a village road");
    expect(sent).toContain(STYLE);
  });

  it("làm lại slide: AI được biết phong cách + các tranh khác, tranh mới vẽ đúng phong cách của bộ", async () => {
    const doc = { ...readyDoc(), imageStyle: STYLE };
    const mem = memoryStore(baseRow({ status: "updating", document: doc, revision: 3 }));
    const gateway = structured({ html: '<h2>Tổng kết</h2><img data-img alt="x" style="width:300px;height:300px">', notes: "", image: { prompt: "a couple sharing a bowl of porridge", aspect: "square" } });
    const imageGateway = png();
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "redesign", slideId: "s3", instruction: "thêm tranh minh hoạ", revision: 3 }, deps(mem.store, { gateway, imageGateway }));
    const input = (gateway.generateStructured as ReturnType<typeof vi.fn>).mock.calls[0]![1] as { imageStyle?: string; otherImages?: string[] };
    expect(input.imageStyle).toBe(STYLE);
    expect(input.otherImages).toEqual(["piggy bank"]);
    const sent = (imageGateway.generateImage.mock.calls[0] as unknown[])[0] as string;
    expect(sent).toContain("a couple sharing a bowl of porridge");
    expect(sent).toContain(STYLE);
    const saved = mem.row.document as AiSlideDeckDocumentV1;
    expect(saved.imageStyle).toBe(STYLE);
    expect(saved.slides[2]!.image!.prompt).toBe("a couple sharing a bowl of porridge");
  });

  it("bộ cũ chưa có imageStyle: AI rút phong cách từ các tranh sẵn có, lưu lại cho lần sau", async () => {
    const mem = memoryStore(baseRow({ status: "updating", document: readyDoc(), revision: 3 }));
    const gateway = structured({ html: '<h2>Tổng kết</h2><img data-img alt="x" style="width:300px;height:300px">', notes: "", imageStyle: STYLE, image: { prompt: "a couple at dawn", aspect: "square" } });
    const imageGateway = png();
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "redesign", slideId: "s3", instruction: "thêm tranh", revision: 3 }, deps(mem.store, { gateway, imageGateway }));
    const input = (gateway.generateStructured as ReturnType<typeof vi.fn>).mock.calls[0]![1] as { imageStyle?: string | null };
    expect(input.imageStyle ?? null).toBeNull();
    expect((imageGateway.generateImage.mock.calls[0] as unknown[])[0]).toContain(STYLE);
    expect((mem.row.document as AiSlideDeckDocumentV1).imageStyle).toBe(STYLE);
  });

  it("vẽ lại tranh cũng giữ phong cách của bộ", async () => {
    const mem = memoryStore(baseRow({ status: "updating", document: { ...readyDoc(), imageStyle: STYLE }, revision: 2 }));
    const imageGateway = png();
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "redraw", slideId: "s2", instruction: "màu hồng", revision: 2 }, deps(mem.store, { imageGateway }));
    const sent = (imageGateway.generateImage.mock.calls[0] as unknown[])[0] as string;
    expect(sent).toContain("piggy bank. màu hồng");
    expect(sent).toContain(STYLE);
  });
});

describe("minFontPxForSource", () => {
  it("tiểu học (lớp 1–5) sàn 22px, THCS/THPT 20px, không rõ thì 20px", () => {
    expect(minFontPxForSource("lesson", JSON.stringify({ metadata: { grade: 2, educationLevel: "primary" } }))).toBe(22);
    expect(minFontPxForSource("lesson", JSON.stringify({ metadata: { grade: 7 } }))).toBe(20);
    expect(minFontPxForSource("lesson", JSON.stringify({ metadata: { educationLevel: "primary" } }))).toBe(22);
    expect(minFontPxForSource("upload", "KẾ HOẠCH BÀI DẠY\nMôn Toán – Lớp 3\nBài 2. Tia số")).toBe(22);
    expect(minFontPxForSource("upload", "Giáo án Ngữ văn lớp 11")).toBe(20);
    expect(minFontPxForSource("lesson", "{}")).toBe(20);
  });

  it("bộ slide tạo ra mang minFontPx theo lớp của giáo án", async () => {
    const mem = memoryStore(baseRow({ sourceText: JSON.stringify({ metadata: { title: "Tia số", grade: 2 } }) }));
    await runAiSlideCanvasJob({ deckId: "deck-1", mode: "generate" }, deps(mem.store));
    expect((mem.row.document as AiSlideDeckDocumentV1).minFontPx).toBe(22);
  });
});
