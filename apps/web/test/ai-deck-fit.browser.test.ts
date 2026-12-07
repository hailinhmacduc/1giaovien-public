import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import type { AiSlideDeckDocumentV1 } from "@soanday/domain";
import { renderAiDeckHtml, sanitizeAiSlideHtml } from "@soanday/slide-render";

/**
 * Layout-level checks for the deck runtime's fitting pass. These need a real
 * layout engine (jsdom has none), so they run the rendered deck in Chromium
 * at the native 1280×720 stage size.
 */

const LONG = "Tia số là một đường thẳng có mũi tên ở một đầu, trên đó có các vạch số cách đều nhau để biểu diễn các số theo thứ tự.";

function deck(minFontPx: number | undefined, slides: string[]): AiSlideDeckDocumentV1 {
  return {
    schemaVersion: "ai-slide-deck-v1",
    title: "Tia số",
    themeCss: ".slide{font-family:Arial,sans-serif;padding:56px 72px}",
    ...(minFontPx ? { minFontPx } : {}),
    slides: slides.map((html, index) => ({ id: `s${index + 1}`, html: sanitizeAiSlideHtml(html), notes: "", image: null })),
  };
}

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
}, 30_000);

afterAll(async () => {
  await browser?.close();
});

async function load(doc: AiSlideDeckDocumentV1): Promise<void> {
  await page.setContent(renderAiDeckHtml(doc, { images: {} }), { waitUntil: "load" });
  await page.waitForTimeout(250);
}

/** Computed font size of the first element (inside slide `index`) whose own text starts with `prefix`. */
function fontSizeOf(index: number, prefix: string): Promise<number> {
  return page.evaluate(({ index, prefix }) => {
    const slide = document.querySelectorAll(".deck-stage>.slide")[index] as HTMLElement;
    slide.classList.add("active");
    const el = [...slide.querySelectorAll<HTMLElement>("*")].find((node) => [...node.childNodes].some((c) => c.nodeType === 3 && (c.nodeValue ?? "").trim().startsWith(prefix)));
    const size = el ? parseFloat(getComputedStyle(el).fontSize) : -1;
    if (index !== 0) slide.classList.remove("active");
    return size;
  }, { index, prefix });
}

describe("AI deck runtime — cỡ chữ tối thiểu và chống tràn", () => {
  it("nâng chữ thân nhỏ lên mức sàn của cấp học, nhãn ngắn lên mức thấp hơn", async () => {
    await load(deck(22, [`<span style="font-size:11px">MỤC TIÊU</span><p style="font-size:14px">${LONG}</p>`]));
    expect(await fontSizeOf(0, "Tia số là")).toBeGreaterThanOrEqual(22);
    const label = await fontSizeOf(0, "MỤC TIÊU");
    expect(label).toBeGreaterThanOrEqual(16);
    expect(label).toBeLessThan(22);
  });

  it("không đụng chữ vốn đã to hơn mức sàn", async () => {
    await load(deck(20, [`<h1 style="font-size:60px">Tia số</h1><p style="font-size:30px">${LONG}</p>`]));
    expect(await fontSizeOf(0, "Tia số")).toBe(60);
    expect(await fontSizeOf(0, "Tia số là")).toBe(30);
  });

  it("thiếu minFontPx thì dùng mức sàn mặc định 20px", async () => {
    await load(deck(undefined, [`<p style="font-size:12px">${LONG}</p>`]));
    expect(await fontSizeOf(0, "Tia số là")).toBeGreaterThanOrEqual(20);
  });

  it("nâng chữ mà làm slide tràn dọc thì hạ dần cho vừa khung", async () => {
    const many = Array.from({ length: 14 }, (_, i) => `<p style="font-size:14px;margin:4px 0">Dòng ${i + 1}: ${LONG.slice(0, 60)}</p>`).join("");
    await load(deck(22, [many]));
    const fits = await page.evaluate(() => {
      const slide = document.querySelector(".deck-stage>.slide") as HTMLElement;
      return slide.scrollHeight <= slide.clientHeight + 2;
    });
    expect(fits).toBe(true);
  });

  it("hàng rộng hơn khung (tia số 10–20) được thu nhỏ vừa, không phần tử nào lọt ra mép phải", async () => {
    const ticks = Array.from({ length: 11 }, (_, i) => `<div style="flex:0 0 auto;width:120px;text-align:center">${10 + i}</div>`).join("");
    await load(deck(20, [`<h2>Tia số từ 10 đến 20</h2><div style="display:flex;gap:20px">${ticks}</div>`]));
    const result = await page.evaluate(() => {
      const slide = document.querySelector(".deck-stage>.slide") as HTMLElement;
      const box = slide.getBoundingClientRect();
      const lastTick = [...slide.querySelectorAll("div")].find((el) => el.textContent === "20") as HTMLElement;
      return { lastRight: lastTick.getBoundingClientRect().right, slideRight: box.right };
    });
    expect(result.lastRight).toBeLessThanOrEqual(result.slideRight + 1);
  });

  it("hàng tràn ngang được thu nhỏ cả hàng — nhãn cuối không bị bóp nhỏ riêng", async () => {
    const tick = (n: number) => `<div style="display:flex;flex-direction:column;align-items:center"><div style="font-size:26px;width:60px;text-align:center">${n}</div><div style="width:4px;height:16px;background:red"></div></div><div style="height:4px;width:50px;background:red"></div>`;
    const ticks = Array.from({ length: 11 }, (_, i) => tick(10 + i)).join("");
    await load(deck(22, [`<h2>Tia số</h2><div style="padding:32px 40px"><div style="display:flex;align-items:center"><div style="font-size:22px;margin-right:8px">0</div><div style="flex:0 0 24px;height:4px"></div><div style="display:flex;align-items:flex-end"><div style="display:flex;align-items:center">${ticks}</div></div></div></div>`]));
    const sizes = await page.evaluate(() => {
      const slide = document.querySelector(".deck-stage>.slide") as HTMLElement;
      const box = slide.getBoundingClientRect();
      const cell = (t: string) => [...slide.querySelectorAll("div")].find((el) => el.textContent === t) as HTMLElement;
      const h = (t: string) => cell(t).getBoundingClientRect().height;
      return { first: h("10"), last: h("20"), lastRight: cell("20").getBoundingClientRect().right, slideRight: box.right };
    });
    expect(sizes.lastRight).toBeLessThanOrEqual(sizes.slideRight + 1);
    expect(Math.abs(sizes.last - sizes.first)).toBeLessThan(1);
    // Shrunk just enough to fit, not past it: the line still spans most of the slide.
    expect(sizes.lastRight).toBeGreaterThan(sizes.slideRight - 200);
  });

  it("hoạ tiết trang trí đặt tuyệt đối lấn ra mép không làm mất mức sàn cỡ chữ", async () => {
    await load(deck(22, [`<div style="position:absolute;width:280px;height:280px;bottom:-60px;right:-40px;border-radius:50%;background:#fde"></div><p style="font-size:14px">${LONG}</p>`]));
    expect(await fontSizeOf(0, "Tia số là")).toBeGreaterThanOrEqual(22);
  });

  it("slide chưa hiện (display:none) cũng được chỉnh trước khi chuyển tới", async () => {
    await load(deck(22, ["<h1>Bìa</h1>", `<p style="font-size:13px">${LONG}</p>`]));
    expect(await fontSizeOf(1, "Tia số là")).toBeGreaterThanOrEqual(22);
  });
});
