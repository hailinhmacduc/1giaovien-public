// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiSlideDeckDocumentV1 } from "@soanday/domain";
import { renderAiDeckHtml } from "../src/ai-deck/render.js";
import { sanitizeAiSlideHtml } from "../src/ai-deck/sanitize.js";

const doc: AiSlideDeckDocumentV1 = {
  schemaVersion: "ai-slide-deck-v1",
  title: "Bài 21",
  themeCss: "",
  slides: [
    { id: "s1", html: sanitizeAiSlideHtml("<h1>Tiêu đề</h1><p>Ta có \\(x^2\\) nhé</p>"), notes: "", image: null },
    { id: "s2", html: sanitizeAiSlideHtml("<h2>Slide hai</h2>"), notes: "", image: null },
  ],
};

/** Loads the rendered deck into jsdom and runs its runtime script, the way the sandboxed iframe does. */
function mountDeck(): { posted: unknown[] } {
  const html = renderAiDeckHtml(doc, { images: {} });
  const body = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script data-ai-deck-runtime>"));
  document.body.innerHTML = body;
  const script = html.slice(html.indexOf("<script data-ai-deck-runtime>") + "<script data-ai-deck-runtime>".length, html.lastIndexOf("</script>"));
  const posted: unknown[] = [];
  vi.spyOn(window.parent, "postMessage").mockImplementation((message: unknown) => { posted.push(message); });
  // eslint-disable-next-line no-eval
  (0, eval)(script);
  return { posted };
}

function fromParent(data: unknown) {
  window.dispatchEvent(new MessageEvent("message", { data, source: window.parent }));
}

beforeEach(() => {
  vi.restoreAllMocks();
  document.documentElement.className = "";
});

describe("AI deck edit bridge", () => {
  it("chế độ sửa bật/tắt contenteditable trên đúng các ô chữ", () => {
    mountDeck();
    fromParent({ type: "deck-edit-mode", on: true });
    const slots = document.querySelectorAll("[data-slot]");
    expect(slots.length).toBe(3);
    slots.forEach((slot) => expect(slot.getAttribute("contenteditable")).toBe("true"));
    fromParent({ type: "deck-edit-mode", on: false });
    slots.forEach((slot) => expect(slot.hasAttribute("contenteditable")).toBe(false));
  });

  it("gõ vào một ô thì báo lên trang cha đúng slide, đúng ô và chữ thuần", () => {
    const { posted } = mountDeck();
    fromParent({ type: "deck-edit-mode", on: true });
    const title = document.querySelector('section[data-slide-id="s1"] [data-slot="t1"]') as HTMLElement;
    title.textContent = "Tiêu đề mới";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    expect(posted).toContainEqual({ type: "deck-slot-edited", slideId: "s1", slot: "t1", text: "Tiêu đề mới" });
  });

  it("ô có công thức hiện lại LaTeX nguồn khi bấm vào, và báo chữ giữ nguyên \\(...\\)", () => {
    const { posted } = mountDeck();
    fromParent({ type: "deck-edit-mode", on: true });
    const math = document.querySelector('section[data-slide-id="s1"] [data-slot="t2"]') as HTMLElement;
    expect(math.querySelector(".deck-math")).not.toBeNull();
    math.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(math.querySelector(".deck-math")).toBeNull();
    expect(math.textContent).toBe("Ta có \\(x^2\\) nhé");
    math.dispatchEvent(new Event("input", { bubbles: true }));
    expect(posted).toContainEqual({ type: "deck-slot-edited", slideId: "s1", slot: "t2", text: "Ta có \\(x^2\\) nhé" });
  });

  it("chữ gõ ở cột bên phải được đặt vào slide dưới dạng chữ thuần", () => {
    mountDeck();
    fromParent({ type: "deck-set-slot-text", slideId: "s2", slot: "t1", text: "<b>Không phải HTML</b>" });
    const slot = document.querySelector('section[data-slide-id="s2"] [data-slot="t1"]') as HTMLElement;
    expect(slot.textContent).toBe("<b>Không phải HTML</b>");
    expect(slot.querySelector("b")).toBeNull();
  });

  it("phím ← → trong lúc đang gõ không chuyển slide", () => {
    const { posted } = mountDeck();
    fromParent({ type: "deck-edit-mode", on: true });
    const title = document.querySelector('section[data-slide-id="s1"] [data-slot="t1"]') as HTMLElement;
    posted.length = 0;
    title.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(posted.filter((m) => (m as { type?: string }).type === "deck-slide-changed")).toHaveLength(0);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(posted).toContainEqual({ type: "deck-slide-changed", index: 1, total: 2 });
  });

  it("bỏ qua lệnh không đến từ trang cha", () => {
    mountDeck();
    window.dispatchEvent(new MessageEvent("message", { data: { type: "deck-edit-mode", on: true }, source: null }));
    expect(document.querySelector("[contenteditable]")).toBeNull();
  });
});
