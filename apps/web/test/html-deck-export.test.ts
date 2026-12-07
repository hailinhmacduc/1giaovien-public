// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock pptxgenjs (browser bundle) so the pure builder is testable without a real
// Office writer — we assert the slide/image calls, not the .pptx bytes.
const calls: {
  layouts: Array<{ name: string; width: number; height: number }>;
  layoutSet: string[];
  titleSet: string[];
  images: Array<{ data: string; x: number; y: number; w: number; h: number }>;
  writeOpts: unknown[];
} = { layouts: [], layoutSet: [], titleSet: [], images: [], writeOpts: [] };

vi.mock("pptxgenjs", () => {
  class FakePptx {
    defineLayout(o: { name: string; width: number; height: number }) { calls.layouts.push(o); }
    set layout(v: string) { calls.layoutSet.push(v); }
    set title(v: string) { calls.titleSet.push(v); }
    addSlide() { return { addImage: (o: { data: string; x: number; y: number; w: number; h: number }) => calls.images.push(o) }; }
    async write(o: unknown) { calls.writeOpts.push(o); return new Blob(["deck"], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" }); }
  }
  return { default: FakePptx };
});

// `exportHtmlDeckToPptx` dynamic-imports `measureDeck` and `buildEditableDeckPptx`
// (see html-deck-export.ts) so the fallback-wiring tests below can swap them out
// independently of the real (DOM/postMessage-driven) `captureDeckImages` path.
const { measureDeckMock, buildEditableDeckPptxMock } = vi.hoisted(() => ({
  measureDeckMock: vi.fn(),
  buildEditableDeckPptxMock: vi.fn(),
}));
vi.mock("../lib/derivatives/deck-measure.js", () => ({ measureDeck: measureDeckMock }));
vi.mock("../lib/derivatives/pptx-editable.js", () => ({ buildEditableDeckPptx: buildEditableDeckPptxMock }));

import { buildDeckPptxBlob, captureDeckImages, deckFileName, exportHtmlDeckToPptx } from "../lib/derivatives/html-deck-export.js";

afterEach(() => {
  calls.layouts = []; calls.layoutSet = []; calls.titleSet = []; calls.images = []; calls.writeOpts = [];
  vi.clearAllMocks();
});

describe("buildDeckPptxBlob", () => {
  it("adds one full-bleed image per slide, sized to the first image's aspect ratio", async () => {
    const images = [
      { data: "data:image/jpeg;base64,AAA", w: 1280, h: 720 },
      { data: "data:image/jpeg;base64,BBB", w: 1280, h: 720 },
      { data: "data:image/jpeg;base64,CCC", w: 1280, h: 720 },
    ];
    const blob = await buildDeckPptxBlob(images, { title: "Bài giảng thú vị" });
    expect(blob).toBeInstanceOf(Blob);

    // 16:9 → width 13.333in, height 13.333*9/16 = 7.5in
    expect(calls.layouts).toEqual([{ name: "DECK", width: 13.333, height: 7.5 }]);
    expect(calls.layoutSet).toEqual(["DECK"]);
    expect(calls.titleSet).toEqual(["Bài giảng thú vị"]);

    expect(calls.images).toHaveLength(3);
    for (const img of calls.images) {
      expect(img).toMatchObject({ x: 0, y: 0, w: 13.333, h: 7.5 });
      expect(img.data).toMatch(/^data:image\/jpeg/);
    }
    expect(calls.writeOpts).toEqual([{ outputType: "blob" }]);
  });

  it("keeps non-16:9 decks undistorted (height follows the first image ratio)", async () => {
    await buildDeckPptxBlob([{ data: "data:image/jpeg;base64,AAA", w: 1000, h: 1000 }]);
    expect(calls.layouts[0]).toEqual({ name: "DECK", width: 13.333, height: 13.333 });
  });

  it("throws when there are no images to build from", async () => {
    await expect(buildDeckPptxBlob([])).rejects.toThrow(/no-images/);
  });
});

describe("deckFileName", () => {
  it("uses the lesson title and appends .pptx", () => {
    expect(deckFileName("Các loài vật quanh em")).toBe("Các loài vật quanh em.pptx");
  });
  it("strips characters illegal in filenames", () => {
    expect(deckFileName('Bài 1: A/B*C?"<>|')).toBe("Bài 1 A B C.pptx");
  });
  it("falls back when the title is missing or blank", () => {
    expect(deckFileName(undefined)).toBe("bai-giang.pptx");
    expect(deckFileName("   ")).toBe("bai-giang.pptx");
  });
});

describe("captureDeckImages", () => {
  it("keeps the off-screen export iframe renderable so requestAnimationFrame can rasterize slides", async () => {
    const pending = captureDeckImages("11111111-1111-4111-8111-111111111111", { timeoutMs: 1, renderUrl: "/api/ai-slides/11111111-1111-4111-8111-111111111111/render" });
    const iframe = document.querySelector('iframe[src*="mode=export"]') as HTMLIFrameElement | null;
    expect(iframe).not.toBeNull();
    const visibility = iframe?.style.visibility;
    await expect(pending).rejects.toThrow("export-timeout");
    expect(visibility).not.toBe("hidden");
  });

  it("tải iframe xuất từ đúng renderUrl được truyền (bộ slide AI Slide Canvas)", async () => {
    const pending = captureDeckImages("deck-x", { timeoutMs: 1, renderUrl: "/api/ai-slides/deck-x/render" });
    const iframe = document.querySelector('iframe[src*="mode=export"]') as HTMLIFrameElement | null;
    expect(iframe?.getAttribute("src")).toMatch(/^\/api\/ai-slides\/deck-x\/render\?mode=export&requestId=/u);
    await expect(pending).rejects.toThrow("export-timeout");
  });
});

describe("exportHtmlDeckToPptx (fallback wiring)", () => {
  /** Answers the same `deck-export-ready` → `deck-export-done` handshake `captureDeckImages` drives, so the real image-only path can complete without a real render-route iframe. */
  function respondToExportBridge(images: Array<{ data: string; w: number; h: number }>): void {
    const iframe = document.querySelector('iframe[src*="mode=export"]') as HTMLIFrameElement | null;
    expect(iframe).not.toBeNull();
    const requestId = new URL(iframe!.src, "http://localhost").searchParams.get("requestId");
    window.dispatchEvent(new MessageEvent("message", { data: { type: "deck-export-ready", requestId } }));
    window.dispatchEvent(new MessageEvent("message", { data: { type: "deck-export-done", requestId, ok: true, images } }));
  }

  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    measureDeckMock.mockReset();
    buildEditableDeckPptxMock.mockReset();
    URL.createObjectURL = vi.fn(() => "blob:fake-url");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    document.querySelectorAll('iframe[src*="mode=export"]').forEach((el) => el.remove());
  });

  it("measurement rejecting falls back to the image path, still produces a file, and REPORTS the downgrade", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const cause = new Error("measure-timeout");
    measureDeckMock.mockRejectedValueOnce(cause);
    const pending = exportHtmlDeckToPptx("11111111-1111-4111-8111-111111111111", { title: "Bài giảng", renderUrl: "/api/ai-slides/11111111-1111-4111-8111-111111111111/render" });
    await vi.waitFor(() => expect(document.querySelector('iframe[src*="mode=export"]')).not.toBeNull());
    respondToExportBridge([{ data: "data:image/jpeg;base64,AAA", w: 1280, h: 720 }]);

    // A file IS produced…
    const result = await pending;
    expect(buildEditableDeckPptxMock).not.toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    // …but the caller is told it is the picture-only one, and the real cause
    // is logged. Without both, this failure is invisible to everyone.
    expect(result).toEqual({ editable: false });
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("editable .pptx failed"), expect.anything(), cause);
    consoleError.mockRestore();
  });

  it("measurement resolving with no slides falls back to the image path and still produces a downloadable file", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    measureDeckMock.mockResolvedValueOnce([]);
    const pending = exportHtmlDeckToPptx("11111111-1111-4111-8111-111111111111", { title: "Bài giảng", renderUrl: "/api/ai-slides/11111111-1111-4111-8111-111111111111/render" });
    await vi.waitFor(() => expect(document.querySelector('iframe[src*="mode=export"]')).not.toBeNull());
    respondToExportBridge([{ data: "data:image/jpeg;base64,AAA", w: 1280, h: 720 }]);
    const result = await pending;
    expect(buildEditableDeckPptxMock).not.toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ editable: false });
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("measurement succeeding uses the editable path and never invokes the image-only path", async () => {
    measureDeckMock.mockResolvedValueOnce([{ background: "data:image/jpeg;base64,AAA", w: 1280, h: 720, boxes: [], notes: [] }]);
    buildEditableDeckPptxMock.mockResolvedValueOnce(new Blob(["deck"], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" }));
    const result = await exportHtmlDeckToPptx("11111111-1111-4111-8111-111111111111", { title: "Bài giảng", renderUrl: "/api/ai-slides/11111111-1111-4111-8111-111111111111/render" });
    expect(result).toEqual({ editable: true });
    expect(buildEditableDeckPptxMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector('iframe[src*="mode=export"]')).toBeNull();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });
});
