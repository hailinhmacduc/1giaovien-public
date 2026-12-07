// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { autofitScript } from "../lib/derivatives/derivative-render.js";

/**
 * jsdom never lays out text, so `scrollHeight`/`clientHeight` are always 0
 * and never change. This builds a fake `[data-slot]` box whose `scrollHeight`
 * is derived from its *current* font-size and the font-size it would fit at,
 * so shrinking the font in the script actually resolves (or fails to
 * resolve) the overflow — exactly like a real box would, just without a
 * layout engine underneath.
 */
function makeSlot(opts: { clientHeight: number; fitsAtPx: number; startPx: number }): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("data-slot", "body");
  el.style.fontSize = `${opts.startPx}px`;
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => opts.clientHeight });
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    get: () => {
      const current = parseFloat(el.style.fontSize) || opts.startPx;
      return Math.round((opts.clientHeight * current) / opts.fitsAtPx);
    },
  });
  return el;
}

function buildActiveSlide(slots: HTMLElement[]): HTMLElement {
  document.body.innerHTML = "";
  const slide = document.createElement("div");
  slide.className = "slide active";
  for (const slot of slots) slide.appendChild(slot);
  document.body.appendChild(slide);
  return slide;
}

function runAutofit(): void {
  // The real script is inlined into a sandboxed deck's own <script> tag and
  // has no module system to import; eval is how it actually runs there, and
  // how the brief specifies exercising it in jsdom.
  // eslint-disable-next-line no-eval
  eval(autofitScript());
}

describe("autofit", () => {
  it("thu nhỏ cỡ chữ cho tới khi hết tràn", () => {
    const el = makeSlot({ clientHeight: 100, fitsAtPx: 36, startPx: 40 });
    buildActiveSlide([el]);

    runAutofit();

    // Fits as soon as font-size reaches 36px (90% of 40px) — stops right there.
    expect(el.style.fontSize).toBe("36px");
    expect(el.scrollHeight).toBeLessThanOrEqual(el.clientHeight + 1);
  });

  it("không thu nhỏ dưới 70% cỡ gốc", () => {
    // fitsAtPx is far below reach, so it never actually fits.
    const el = makeSlot({ clientHeight: 100, fitsAtPx: 10, startPx: 40 });
    buildActiveSlide([el]);

    runAutofit();

    expect(el.style.fontSize).toBe("28px"); // 40 * 0.7, the floor after 6 passes
  });

  it("vẫn tràn ở mức sàn thì postMessage deck-overflow kèm tên slot", () => {
    const el = makeSlot({ clientHeight: 100, fitsAtPx: 10, startPx: 40 });
    buildActiveSlide([el]);
    const postMessage = vi.spyOn(window, "postMessage");

    runAutofit();

    expect(postMessage).toHaveBeenCalledWith({ type: "deck-overflow", requestId: null, slides: [{ index: 0, slot: "body" }] }, "*");
  });

  it("không đụng tới ô không tràn", () => {
    // fitsAtPx way above the box's actual need, so it never overflows.
    const el = makeSlot({ clientHeight: 100, fitsAtPx: 1000, startPx: 40 });
    buildActiveSlide([el]);
    const postMessage = vi.spyOn(window, "postMessage");

    runAutofit();

    expect(el.style.fontSize).toBe("40px"); // untouched
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("hiện lại slide đã thu nhỏ không thu nhỏ thêm (idempotent)", () => {
    // Never fits, so the first run floors it at 28px (70% of 40px).
    const el = makeSlot({ clientHeight: 100, fitsAtPx: 10, startPx: 40 });
    buildActiveSlide([el]);

    runAutofit();
    expect(el.style.fontSize).toBe("28px");
    const recordedOriginal = el.dataset.deckAutofitOriginal;

    // Simulate the deck re-showing the same slide (nav back to it, or the
    // export bridge cycling through slides again) without a page reload —
    // this is a second, independent invocation of the whole script.
    runAutofit();

    // Must re-derive from the cached 40px original, not compound onto the
    // already-shrunk 28px on-screen size (which would floor at 28 * 0.7 =
    // 19.6px instead).
    expect(el.style.fontSize).toBe("28px");
    expect(el.dataset.deckAutofitOriginal).toBe(recordedOriginal);
  });

  it("không vượt quá 6 vòng thu nhỏ (đếm qua data attribute, độc lập với mức sàn)", () => {
    // Never fits, so every pass gets used up to the cap.
    const el = makeSlot({ clientHeight: 100, fitsAtPx: 10, startPx: 40 });
    buildActiveSlide([el]);

    runAutofit();

    expect(el.dataset.deckAutofitPasses).toBe("6");
  });
});
