import { parse } from "node-html-parser";
import { describe, expect, it } from "vitest";
import type { AiSlideDeckDocumentV1 } from "@soanday/domain";
import { renderAiDeckHtml } from "../src/ai-deck/render.js";
import { sanitizeAiSlideHtml } from "../src/ai-deck/sanitize.js";

const doc: AiSlideDeckDocumentV1 = {
  schemaVersion: "ai-slide-deck-v1",
  title: "Bài 21",
  themeCss: "@import url('https://fonts.googleapis.com/css2?family=Lexend&display=swap'); .slide{background:#fff}",
  slides: [
    { id: "s1", html: sanitizeAiSlideHtml("<h1>Tỉ lệ thức</h1><p>Ta có \\(x^2\\)</p>"), notes: "Giới thiệu bài", image: null },
    { id: "s2", html: sanitizeAiSlideHtml('<h2>Tình huống</h2><img data-img alt="Heo đất">'), notes: "", image: { prompt: "piggy bank", aspect: "square", storagePath: "o/d/s2.png" } },
    { id: "s3", html: sanitizeAiSlideHtml('<h2>Không có tranh</h2><img data-img alt="x">'), notes: "", image: { prompt: "x", aspect: "square", storagePath: null } },
  ],
};

describe("renderAiDeckHtml", () => {
  const html = renderAiDeckHtml(doc, { images: { s2: "data:image/png;base64,AAAA" } });
  const root = parse(html);

  it("mỗi slide một section.slide, chỉ slide đầu active", () => {
    const slides = root.querySelectorAll("section.slide");
    expect(slides).toHaveLength(3);
    expect(slides[0]!.classList.contains("active")).toBe(true);
    expect(slides.filter((s) => s.classList.contains("active"))).toHaveLength(1);
    expect(slides[1]!.getAttribute("data-slide-id")).toBe("s2");
  });

  it("dựng KaTeX trong ô chữ và giữ LaTeX gốc ở data-latex", () => {
    const math = root.querySelector('section[data-slide-id="s1"] .deck-math');
    expect(math?.getAttribute("data-latex")).toBe("x^2");
    expect(html).toContain("katex");
  });

  it("dựng cả công thức dạng khối \\[...\\] mà model hay viết", () => {
    const out = renderAiDeckHtml({ ...doc, slides: [{ id: "s1", html: sanitizeAiSlideHtml("<p>\\[\\frac{a}{b} = \\frac{c}{d}\\]</p>"), notes: "", image: null }] }, { images: {} });
    expect(out).not.toContain("\\[");
    expect(parse(out).querySelector(".deck-math")?.getAttribute("data-latex")).toBe("\\displaystyle \\frac{a}{b} = \\frac{c}{d}");
  });

  it("gắn src cho tranh có dữ liệu, xoá img của tranh chưa có", () => {
    expect(root.querySelector('section[data-slide-id="s2"] img')?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    expect(root.querySelector('section[data-slide-id="s3"] img')).toBeNull();
  });

  it("ghi notes dạng base64 JSON mà measure bridge đọc được", () => {
    const encoded = root.querySelector('section[data-slide-id="s1"]')!.getAttribute("data-speaker-notes")!;
    expect(JSON.parse(Buffer.from(encoded, "base64").toString("utf8"))).toEqual(["Giới thiệu bài"]);
    expect(root.querySelector('section[data-slide-id="s2"]')!.hasAttribute("data-speaker-notes")).toBe(false);
  });

  it("đặt @import font trước mọi luật khác và có runtime điều hướng", () => {
    const style = root.querySelector("style[data-ai-deck-theme]")!.textContent;
    expect(style.trimStart().startsWith("@import")).toBe(true);
    expect(html).toContain("deck-slide-changed");
    expect(html).toContain("deck-goto");
  });

  it("ghép lại HTML cũ chưa lọc đúng cách cũng không để lọt script", () => {
    const out = renderAiDeckHtml({ ...doc, slides: [{ id: "s1", html: '<p data-slot="t1">a<scr<script>x</script>ipt>alert(1)</scr<script></script>ipt> <img/src=x/onerror=alert(2)></p>', notes: "", image: null }] }, { images: {} });
    const body = out.slice(out.indexOf("<body>"), out.indexOf("<script data-ai-deck-runtime"));
    expect(body).not.toMatch(/<script|<img/iu);
  });

  it("gắn nonce cho script runtime khi được truyền", () => {
    const out = renderAiDeckHtml(doc, { images: {}, nonce: "abc123" });
    expect(out).toContain('<script nonce="abc123" data-ai-deck-runtime>');
  });

  it("escape tiêu đề trong <title>", () => {
    const out = renderAiDeckHtml({ ...doc, title: "</title><script>x</script>" }, { images: {} });
    expect(out).not.toContain("<script>x</script>");
  });
});
