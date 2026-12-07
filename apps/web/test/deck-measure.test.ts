// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { splitRuns } from "../lib/derivatives/deck-measure.js";
import { autofitScript, deckMeasureSplitRunsScript, measureBridgeScript } from "../lib/derivatives/derivative-render.js";

describe("splitRuns", () => {
  it("tách chuỗi thành mẩu chữ và mẩu công thức, giữ đúng thứ tự", () => {
    expect(splitRuns("Ta có \\(a^2\\) và \\(b\\) nhé")).toEqual([
      { kind: "text", value: "Ta có " },
      { kind: "math", value: "a^2" },
      { kind: "text", value: " và " },
      { kind: "math", value: "b" },
      { kind: "text", value: " nhé" },
    ]);
  });

  it("chuỗi không có công thức trả về đúng một mẩu chữ", () => {
    expect(splitRuns("Xin chào")).toEqual([{ kind: "text", value: "Xin chào" }]);
  });

  it("bỏ mẩu chữ rỗng ở hai đầu", () => {
    expect(splitRuns("\\(x\\)")).toEqual([{ kind: "math", value: "x" }]);
  });
});

describe("splitRuns đồng bộ giữa deck-measure.ts và bản nhúng trong bridge", () => {
  // The in-sandbox bridge (measureBridgeScript, derivative-render.ts) carries
  // its own copy of splitRuns as plain text — it has no module system to
  // import the real one. Nothing enforces the two staying identical except
  // this test: it evals `deckMeasureSplitRunsScript()` (wrapped in parens so
  // the function DECLARATION becomes an expression `eval` can return) and
  // runs both implementations over the same case table.
  it("hai cách tách cho kết quả giống hệt nhau trên cùng bộ case", () => {
    // eslint-disable-next-line no-eval
    const inlineSplitRuns = eval(`(${deckMeasureSplitRunsScript()})`) as (value: string) => unknown;
    const cases = [
      "Xin chào", // plain
      "Trước \\(x\\) sau", // text + formula + text
      "\\(a\\)\\(b\\)", // adjacent formulas
      "\\(x\\) đứng đầu", // formula at start
      "đứng cuối \\(y\\)", // formula at end
      "", // empty string
      "mở \\(chưa đóng", // lone `\(`, never closes
    ];
    for (const value of cases) {
      expect(inlineSplitRuns(value)).toEqual(splitRuns(value));
    }
  });
});

/**
 * jsdom never lays anything out: `getBoundingClientRect` always returns all
 * zeros and doesn't know about CSS at all. This builds "honest fakes" —
 * `getBoundingClientRect` stubbed per element via `defineProperty` — while
 * leaving `getComputedStyle` alone, because jsdom DOES resolve an element's
 * own inline `style.*` properties (font-size, font-weight, color, ...)
 * through `getComputedStyle` without needing a layout engine; only
 * geometry needs faking.
 *
 * The `.slide` rect is deliberately NOT the same size as jsdom's default
 * viewport (1024x768), and the slot's x/y/w/h percentages are all distinct
 * from one another, so a bug that divides by the viewport instead of the
 * slide, or that swaps x/y or w/h, produces a visibly wrong number instead
 * of accidentally passing.
 */
function stubRect(el: Element, rect: { left: number; top: number; width: number; height: number }): void {
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON() { return rect; } }),
  });
}

function buildSlide(): HTMLElement {
  const slide = document.createElement("div");
  slide.className = "slide";
  stubRect(slide, { left: 100, top: 50, width: 800, height: 450 });
  document.body.appendChild(slide);
  return slide;
}

function fakeHtmlToImage() {
  const seenVisibilityAtCapture: string[] = [];
  const toJpeg = vi.fn(async (el: HTMLElement) => {
    // Recorded at capture time, so the test can prove hiding happens BEFORE
    // the background is rasterised, not after.
    const slotsInSlide = Array.from(el.querySelectorAll("[data-slot]")) as HTMLElement[];
    seenVisibilityAtCapture.push(slotsInSlide.map((s) => s.style.visibility).join(","));
    return "data:image/jpeg;base64,FAKE";
  });
  return { htmlToImage: { toJpeg }, seenVisibilityAtCapture, toJpeg };
}

// The real script attaches its own `window.addEventListener('message', ...)`
// and never removes it — exactly how it behaves for real inside the deck
// iframe (a page that's torn down between exports). jsdom keeps one `window`
// per test FILE, not per test, so this must eval exactly once for the whole
// file; eval-ing again per test would stack up duplicate listeners and
// double-measure on every later test.
// eslint-disable-next-line no-eval
eval(measureBridgeScript());

/** Dispatches `deck-measure` to the bridge evaluated above and returns its postMessage reply. */
async function runMeasureBridge(): Promise<{ type: string; ok: boolean; slides?: unknown[]; error?: string; requestId?: string }> {
  const received: Array<{ type: string; ok: boolean; slides?: unknown[]; error?: string; requestId?: string }> = [];
  const fakeSource = { postMessage: (m: typeof received[number]) => received.push(m) };

  const event = new MessageEvent("message", { data: { type: "deck-measure", requestId: "req-1" } });
  Object.defineProperty(event, "source", { value: fakeSource });
  window.dispatchEvent(event);

  // The bridge waits a real 16ms setTimeout per slide plus microtasks before
  // replying; poll for the reply instead of guessing a fixed delay.
  const deadline = Date.now() + 2000;
  while (received.length === 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5));
  }
  if (!received.length) throw new Error("measure bridge never replied");
  return received[0]!;
}

describe("measureBridgeScript (in-deck measurement bridge)", () => {
  // Each test builds its own `.slide` fixtures; without this, leftover
  // `.slide` elements from a previous test (`measureBridgeScript` queries
  // `document.querySelectorAll('.slide')` globally) would still be in the
  // document and get measured too, shifting slide/box indices.
  beforeEach(() => {
    document.body.innerHTML = "";
    delete (window as unknown as { htmlToImage?: unknown }).htmlToImage;
  });

  it("đo ô chữ theo phần trăm khung slide, lấy LaTeX từ data-latex, giữ đúng thứ tự runs", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide();
    const slot = document.createElement("div");
    slot.setAttribute("data-slot", "body");
    slot.style.fontFamily = '"Coiny", cursive';
    slot.style.fontSize = "32px"; // stands in for a size AUTOFIT already shrank to
    slot.style.fontWeight = "700";
    slot.style.fontStyle = "italic";
    slot.style.color = "rgb(10, 20, 30)";
    slot.style.textAlign = "center";
    slot.style.lineHeight = "40px";
    slot.appendChild(document.createTextNode("Diện tích: "));
    const math = document.createElement("span");
    math.className = "deck-math";
    math.setAttribute("data-latex", "S=ab");
    // Deliberately different from the LaTeX source — proves the run comes
    // from data-latex, not from these rendered KaTeX glyphs.
    math.textContent = "𝑆𝑎𝑏 (rendered glyphs, not source)";
    slot.appendChild(math);
    slot.appendChild(document.createTextNode(" (đơn vị: cm2)"));
    slide.appendChild(slot);

    // Four DISTINCT percentages (20/30/35/10) — a swapped-axis bug (x<->y or
    // w<->h) would produce a visibly wrong number here instead of silently
    // matching, unlike an equal-percentage fixture.
    // xPct=(260-100)/800=20%, yPct=(185-50)/450=30%, wPct=280/800=35%, hPct=45/450=10%
    stubRect(slot, { left: 260, top: 185, width: 280, height: 45 });

    const reply = await runMeasureBridge();

    expect(reply.type).toBe("deck-measure-done");
    expect(reply.ok).toBe(true);
    expect(reply.requestId).toBe("req-1");
    const slides = reply.slides as Array<{ background: string; w: number; h: number; notes: string[]; boxes: unknown[] }>;
    expect(slides).toHaveLength(1);

    expect(slides[0]!.boxes).toEqual([
      {
        xPct: 20,
        yPct: 30,
        wPct: 35,
        hPct: 10,
        fontFamily: "Coiny",
        fontSizePx: 32,
        bold: true,
        italic: true,
        color: "#0a141e",
        align: "center",
        lineHeightPx: 40,
        runs: [
          { kind: "text", value: "Diện tích: " },
          { kind: "math", value: "S=ab" },
          { kind: "text", value: " (đơn vị: cm2)" },
        ],
      },
    ]);

    // This fixture's slide carries no `data-speaker-notes` attribute at all.
    expect(slides[0]!.notes).toEqual([]);
    expect(slides[0]!.background).toBe("data:image/jpeg;base64,FAKE");
  });

  /** Matches `encodeSpeakerNotes` in the injector: base64 of UTF-8 JSON. */
  function encodeNotesAttr(notes: string[]): string {
    return Buffer.from(JSON.stringify(notes), "utf8").toString("base64");
  }

  it("đọc lời dẫn từ data-speaker-notes trên .slide và giải mã đúng JSON (giải mã base64)", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide();
    const notes = [`Nhắc "học sinh" mở SGK & so sánh <mục 2>.\nDòng hai: ăâđêôơư`, "Ghi chú thứ hai"];
    slide.setAttribute("data-speaker-notes", encodeNotesAttr(notes));
    const slot = document.createElement("div");
    slot.setAttribute("data-slot", "title");
    slot.style.fontSize = "20px";
    slot.appendChild(document.createTextNode("Tiêu đề"));
    slide.appendChild(slot);
    stubRect(slot, { left: 100, top: 50, width: 100, height: 20 });

    const reply = await runMeasureBridge();
    const slides = reply.slides as Array<{ notes: string[] }>;
    expect(slides[0]!.notes).toEqual(notes);
  });

  it("giải mã đúng ghi chú nhiều ký tự đa byte (mũi tên, chỉ số dưới, dấu tiếng Việt) qua atob+TextDecoder", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide();
    // Plain `atob` alone (without a proper UTF-8 re-decode) mangles every one
    // of these — this is the case that actually exercises `TextDecoder`.
    const notes = ["Phản ứng: 2H₂ + O₂ → 2H₂O, đọc là: nước — ăâđêôơư — 🎉 emoji cũng phải sống sót"];
    slide.setAttribute("data-speaker-notes", encodeNotesAttr(notes));
    const slot = document.createElement("div");
    slot.setAttribute("data-slot", "title");
    slot.style.fontSize = "20px";
    slot.appendChild(document.createTextNode("Tiêu đề"));
    slide.appendChild(slot);
    stubRect(slot, { left: 100, top: 50, width: 100, height: 20 });

    const reply = await runMeasureBridge();
    const slides = reply.slides as Array<{ notes: string[] }>;
    expect(slides[0]!.notes).toEqual(notes);
  });

  it("không có data-speaker-notes thì trả về mảng rỗng, không throw", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide();
    const slot = document.createElement("div");
    slot.setAttribute("data-slot", "title");
    slot.style.fontSize = "20px";
    slot.appendChild(document.createTextNode("Tiêu đề"));
    slide.appendChild(slot);
    stubRect(slot, { left: 100, top: 50, width: 100, height: 20 });

    const reply = await runMeasureBridge();
    const slides = reply.slides as Array<{ notes: string[] }>;
    expect(slides[0]!.notes).toEqual([]);
  });

  it("data-speaker-notes không phải base64 hợp lệ thì trả về mảng rỗng, không throw", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide();
    slide.setAttribute("data-speaker-notes", "!!!not-base64-at-all!!!");
    const slot = document.createElement("div");
    slot.setAttribute("data-slot", "title");
    slot.style.fontSize = "20px";
    slot.appendChild(document.createTextNode("Tiêu đề"));
    slide.appendChild(slot);
    stubRect(slot, { left: 100, top: 50, width: 100, height: 20 });

    const reply = await runMeasureBridge();
    const slides = reply.slides as Array<{ notes: string[] }>;
    expect(slides[0]!.notes).toEqual([]);
  });

  it("data-speaker-notes là base64 hợp lệ nhưng giải mã ra không phải JSON thì trả về mảng rỗng, không throw", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide();
    // Valid base64, decodes to valid UTF-8 text — just not JSON.
    slide.setAttribute("data-speaker-notes", Buffer.from("not json at all", "utf8").toString("base64"));
    const slot = document.createElement("div");
    slot.setAttribute("data-slot", "title");
    slot.style.fontSize = "20px";
    slot.appendChild(document.createTextNode("Tiêu đề"));
    slide.appendChild(slot);
    stubRect(slot, { left: 100, top: 50, width: 100, height: 20 });

    const reply = await runMeasureBridge();
    const slides = reply.slides as Array<{ notes: string[] }>;
    expect(slides[0]!.notes).toEqual([]);
  });

  it("ẩn [data-slot]/.deck-math bằng visibility trước khi chụp nền rồi khôi phục lại", async () => {
    const { htmlToImage, seenVisibilityAtCapture, toJpeg } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide();
    const slot = document.createElement("div");
    slot.setAttribute("data-slot", "title");
    slot.style.fontSize = "24px";
    slot.appendChild(document.createTextNode("Tiêu đề"));
    slide.appendChild(slot);
    stubRect(slot, { left: 100, top: 50, width: 200, height: 40 });

    expect(slot.style.visibility).toBe("");
    await runMeasureBridge();

    expect(toJpeg).toHaveBeenCalledTimes(1);
    // Hidden (not display:none, which would reflow) at the moment of capture...
    expect(seenVisibilityAtCapture).toEqual(["hidden"]);
    // ...and restored afterwards.
    expect(slot.style.visibility).toBe("");
  });

  it("bỏ qua ô không có chữ hiển thị (không throw, vẫn tiếp tục các ô khác)", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide();
    const empty = document.createElement("div");
    empty.setAttribute("data-slot", "icon");
    const icon = document.createElement("svg");
    empty.appendChild(icon); // no text, no .deck-math — nothing to show
    slide.appendChild(empty);
    stubRect(empty, { left: 0, top: 0, width: 10, height: 10 });

    const real = document.createElement("div");
    real.setAttribute("data-slot", "title");
    real.style.fontSize = "20px";
    real.appendChild(document.createTextNode("Có chữ"));
    slide.appendChild(real);
    stubRect(real, { left: 200, top: 200, width: 100, height: 20 });

    const reply = await runMeasureBridge();
    const slides = reply.slides as Array<{ boxes: Array<{ runs: unknown[] }> }>;
    expect(slides[0]!.boxes).toHaveLength(1);
    expect(slides[0]!.boxes[0]!.runs).toEqual([{ kind: "text", value: "Có chữ" }]);
  });

  it("lineHeight 'normal' được quy đổi thành 1.2 lần cỡ chữ; textAlign mặc định là left", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide();
    const slot = document.createElement("div");
    slot.setAttribute("data-slot", "body");
    slot.style.fontSize = "25px";
    slot.style.lineHeight = "normal";
    slot.appendChild(document.createTextNode("Văn bản thường"));
    slide.appendChild(slot);
    stubRect(slot, { left: 100, top: 50, width: 200, height: 40 });

    const reply = await runMeasureBridge();
    const slides = reply.slides as Array<{ boxes: Array<{ lineHeightPx: number; align: string; bold: boolean; italic: boolean }> }>;
    expect(slides[0]!.boxes[0]!.lineHeightPx).toBe(30); // 25 * 1.2
    expect(slides[0]!.boxes[0]!.align).toBe("left");
    expect(slides[0]!.boxes[0]!.bold).toBe(false);
    expect(slides[0]!.boxes[0]!.italic).toBe(false);
  });

  it("đo nhiều slide, mỗi slide trả về boxes riêng theo đúng thứ tự", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slideA = buildSlide();
    const slotA = document.createElement("div");
    slotA.setAttribute("data-slot", "title");
    slotA.style.fontSize = "20px";
    slotA.appendChild(document.createTextNode("Slide A"));
    slideA.appendChild(slotA);
    stubRect(slotA, { left: 100, top: 50, width: 100, height: 20 });

    const slideB = buildSlide();
    const slotB = document.createElement("div");
    slotB.setAttribute("data-slot", "title");
    slotB.style.fontSize = "20px";
    slotB.appendChild(document.createTextNode("Slide B"));
    slideB.appendChild(slotB);
    stubRect(slotB, { left: 100, top: 50, width: 100, height: 20 });

    const reply = await runMeasureBridge();
    const slides = reply.slides as Array<{ boxes: Array<{ runs: Array<{ value: string }> }> }>;
    expect(slides).toHaveLength(2);
    expect(slides[0]!.boxes[0]!.runs[0]!.value).toBe("Slide A");
    expect(slides[1]!.boxes[0]!.runs[0]!.value).toBe("Slide B");
  });

  it("hai ô trên cùng một slide đo đúng x/y/w/h riêng biệt (không lệch hệ thống)", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide(); // slide rect: left=100, top=50, width=800, height=450
    const boxA = document.createElement("div");
    boxA.setAttribute("data-slot", "boxA");
    boxA.appendChild(document.createTextNode("A"));
    slide.appendChild(boxA);
    // offset x=100 (12.5%), offset y=135 (30%), w=200 (25%), h=180 (40%) — all distinct.
    stubRect(boxA, { left: 200, top: 185, width: 200, height: 180 });

    const boxB = document.createElement("div");
    boxB.setAttribute("data-slot", "boxB");
    boxB.appendChild(document.createTextNode("B"));
    slide.appendChild(boxB);
    // Different offsets again (60% / 5% / 15% / 8%) — a systematic offset or
    // swapped-axis bug that happened to cancel out for box A would still show
    // up here, since these values don't share box A's structure.
    stubRect(boxB, { left: 580, top: 72.5, width: 120, height: 36 });

    const reply = await runMeasureBridge();
    const slides = reply.slides as Array<{ boxes: Array<{ xPct: number; yPct: number; wPct: number; hPct: number }> }>;
    const [a, b] = slides[0]!.boxes;

    expect(a!.xPct).toBe(12.5);
    expect(a!.yPct).toBe(30);
    expect(a!.wPct).toBe(25);
    expect(a!.hPct).toBe(40);

    expect(b!.xPct).toBe(60);
    expect(b!.yPct).toBe(5);
    expect(b!.wPct).toBe(15);
    expect(b!.hPct).toBe(8);
  });

  it("đọc fontSizePx SAU khi autofit đã thu nhỏ — không phải cỡ gốc trước khi autofit chạy", async () => {
    const { htmlToImage } = fakeHtmlToImage();
    (window as unknown as { htmlToImage: unknown }).htmlToImage = htmlToImage;

    const slide = buildSlide();
    const slot = document.createElement("div");
    slot.setAttribute("data-slot", "body");
    slot.style.fontSize = "40px";
    slot.appendChild(document.createTextNode("Đoạn văn tràn khung"));
    slide.appendChild(slot);
    stubRect(slot, { left: 100, top: 50, width: 200, height: 40 });

    // Same fixture shape as deck-autofit.test.ts's "thu nhỏ cỡ chữ cho tới khi
    // hết tràn": jsdom never lays out text, so scrollHeight/clientHeight are
    // faked to make the box need <=36px to fit — autofit settles at 36px.
    Object.defineProperty(slot, "clientHeight", { configurable: true, get: () => 100 });
    Object.defineProperty(slot, "scrollHeight", {
      configurable: true,
      get: () => {
        const current = parseFloat(slot.style.fontSize) || 40;
        return Math.round((100 * current) / 36);
      },
    });

    // Installs autofit's MutationObserver. The slide isn't `.active` yet
    // (buildSlide() doesn't set it), so this eval's own immediate `fit()`
    // call is a no-op — the shrink only happens once measureBridgeScript's
    // own active-cycling loop below adds `.active` to this slide, exactly
    // like in the real deck where both scripts run on the same page.
    // eslint-disable-next-line no-eval
    eval(autofitScript());

    const reply = await runMeasureBridge();

    // Sanity: autofit really ran and actually shrank the element.
    expect(slot.style.fontSize).toBe("36px");

    const slides = reply.slides as Array<{ boxes: Array<{ fontSizePx: number }> }>;
    // Must read the LIVE (post-shrink) computed size, not the 40px original.
    expect(slides[0]!.boxes[0]!.fontSizePx).toBe(36);
  });
});
