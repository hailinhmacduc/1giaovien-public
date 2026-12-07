import { parse, type HTMLElement, type Node } from "node-html-parser";

/**
 * AI Slide Canvas: the model writes each slide's HTML itself, so every slide
 * is untrusted markup. This module is the allowlist it passes through before
 * it is stored, and the only place that decides what a "text box" is.
 *
 * Defence in depth: the served deck also runs in an opaque-origin
 * `sandbox allow-scripts` iframe with a CSP that blocks every network
 * request except Google Fonts — this filter is what keeps the stored markup
 * itself inert and predictable.
 */

const REMOVE_WITH_CONTENT = new Set([
  "script", "style", "iframe", "frame", "frameset", "object", "embed", "link", "meta", "base", "title", "head",
  "form", "input", "button", "textarea", "select", "option", "video", "audio", "source", "track", "canvas",
  "noscript", "template", "foreignobject", "math", "portal", "applet",
]);

const ALLOWED_TAGS = new Set([
  "div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "b", "strong", "i", "em", "u", "s",
  "small", "sup", "sub", "br", "hr", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "img",
  "figure", "figcaption", "blockquote", "header", "footer", "section", "article", "aside", "main", "mark",
  "code", "pre", "label", "dl", "dt", "dd",
  "svg", "g", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "text", "tspan", "defs",
  "lineargradient", "radialgradient", "stop",
]);

const ALLOWED_ATTRIBUTES = new Set([
  "class", "style", "data-img", "colspan", "rowspan", "alt",
  // SVG geometry / paint.
  "viewbox", "d", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray",
  "cx", "cy", "r", "x", "y", "width", "height", "points", "x1", "y1", "x2", "y2", "rx", "ry", "transform",
  "opacity", "fill-opacity", "stroke-opacity", "offset", "stop-color", "stop-opacity", "gradientunits",
  "gradienttransform", "font-size", "font-weight", "text-anchor", "dominant-baseline", "xmlns",
  "preserveaspectratio", "id",
]);

/** Elements that never become a text box themselves. */
const NON_SLOT_TAGS = new Set(["img", "br", "hr", "svg"]);

const WRAPPER_TAGS = new Set(["html", "body"]);

const UNSAFE_CSS = /url\s*\(|expression\s*\(|@import|javascript:|behaviou?r\s*:|-moz-binding/iu;

function tagOf(node: HTMLElement): string {
  return (node.rawTagName ?? "").toLowerCase();
}

function elementChildren(node: HTMLElement): HTMLElement[] {
  return node.childNodes.filter((child): child is HTMLElement => child.nodeType === 1);
}

function isBlankText(node: Node): boolean {
  return node.nodeType === 3 && node.text.trim() === "";
}

function cleanInlineStyle(style: string): string {
  return style
    .split(";")
    .map((declaration) => declaration.trim())
    .filter((declaration) => declaration.length > 0 && !UNSAFE_CSS.test(declaration) && !declaration.includes("<"))
    .join(";");
}

/** Model output sometimes arrives wrapped in its own slide/document shell — strip that so our `<section class="slide">` is the only one. */
function unwrapShell(root: HTMLElement): HTMLElement {
  let current = root;
  for (let depth = 0; depth < 4; depth += 1) {
    const meaningful = current.childNodes.filter((child) => !isBlankText(child) && child.nodeType !== 8);
    const only = meaningful.length === 1 && meaningful[0]!.nodeType === 1 ? (meaningful[0] as HTMLElement) : null;
    if (!only) break;
    const tag = tagOf(only);
    const classes = (only.getAttribute("class") ?? "").split(/\s+/u);
    const isSlideShell = (tag === "section" || tag === "div" || tag === "article" || tag === "main") && classes.includes("slide");
    if (!WRAPPER_TAGS.has(tag) && !isSlideShell) break;
    current = only;
  }
  return current;
}

function cleanElement(el: HTMLElement): void {
  for (const child of [...el.childNodes]) {
    if (child.nodeType === 8) {
      el.removeChild(child);
      continue;
    }
    if (child.nodeType !== 1) continue;
    const element = child as HTMLElement;
    const tag = tagOf(element);
    if (REMOVE_WITH_CONTENT.has(tag)) {
      el.removeChild(element);
      continue;
    }
    if (tag === "img" && !element.hasAttribute("data-img")) {
      el.removeChild(element);
      continue;
    }
    if (!ALLOWED_TAGS.has(tag)) {
      // Unknown tag (e.g. <a>, <font>, a custom element): keep its content, drop the tag.
      cleanElement(element);
      const replacement = parse(element.innerHTML);
      el.exchangeChild(element, replacement);
      continue;
    }
    for (const name of Object.keys(element.rawAttributes)) {
      const lower = name.toLowerCase();
      if (!ALLOWED_ATTRIBUTES.has(lower)) {
        element.removeAttribute(name);
        continue;
      }
      if (lower === "style") {
        const cleaned = cleanInlineStyle(element.getAttribute(name) ?? "");
        if (cleaned) element.setAttribute(name, cleaned);
        else element.removeAttribute(name);
      }
    }
    if (tag !== "img") cleanElement(element);
  }
}

/**
 * node-html-parser keeps some markup a browser WOULD parse as a tag (e.g.
 * `<img/src=x/onerror=…>`, `<div/onclick=…>`, `<scr<script>…`) as a text
 * node and writes that text back out verbatim. Re-escaping every text node
 * from its decoded value makes serialization safe regardless of what the
 * parser recognised: whatever it thought was text stays text in the browser.
 */
export function escapeTextNodes(root: HTMLElement): void {
  const walk = (node: Node): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        (child as Node & { rawText: string }).rawText = escapeHtml(child.text);
      } else if (child.nodeType === 1) {
        walk(child);
      }
    }
  };
  walk(root);
}

function hasDirectText(el: HTMLElement): boolean {
  return el.childNodes.some((child) => child.nodeType === 3 && child.text.trim() !== "");
}

function assignSlots(root: HTMLElement): void {
  for (const marked of root.querySelectorAll("[data-slot]")) marked.removeAttribute("data-slot");
  let counter = 0;
  const visit = (el: HTMLElement): void => {
    for (const child of elementChildren(el)) {
      const tag = tagOf(child);
      if (NON_SLOT_TAGS.has(tag)) continue;
      if (hasDirectText(child)) {
        counter += 1;
        child.setAttribute("data-slot", `t${counter}`);
        continue;
      }
      visit(child);
    }
  };
  visit(root);
}

/** Allowlist-filters one slide's model-written HTML and marks its text boxes. Idempotent. */
export function sanitizeAiSlideHtml(raw: string): string {
  const parsed = parse(raw, { comment: false });
  const root = unwrapShell(parsed);
  cleanElement(root);
  escapeTextNodes(root);
  assignSlots(root);
  return root.innerHTML.trim();
}

/** Plain text of a slot: decoded entities, `<br>` → newline, runs of whitespace collapsed. Formulas stay as `\(...\)`. */
function slotText(el: HTMLElement): string {
  const parts: string[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      parts.push(node.text.replace(/\s+/gu, " "));
      return;
    }
    if (node.nodeType !== 1) return;
    if (tagOf(node as HTMLElement) === "br") {
      parts.push("\n");
      return;
    }
    for (const child of node.childNodes) walk(child);
  };
  for (const child of el.childNodes) walk(child);
  return parts.join("").split("\n").map((line) => line.trim()).join("\n").trim();
}

export function readSlotTexts(html: string): Array<{ slot: string; text: string }> {
  return parse(html).querySelectorAll("[data-slot]").map((el) => ({ slot: el.getAttribute("data-slot")!, text: slotText(el) }));
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Replaces one text box's content with plain text (inline formatting is not preserved). `null` when the slot does not exist. */
export function replaceSlotText(html: string, slot: string, text: string): string | null {
  const root = parse(html);
  escapeTextNodes(root);
  const target = root.querySelectorAll("[data-slot]").find((el) => el.getAttribute("data-slot") === slot);
  if (!target) return null;
  const escaped = text.replace(/\r\n?/gu, "\n").split("\n").map(escapeHtml).join("<br>");
  target.set_content(escaped);
  return root.toString();
}

const MAX_THEME_CSS = 30_000;
/**
 * `@import url('…')`, `@import url(…)` or `@import "…"`, then any media
 * query, up to the terminating `;`. The URL itself may contain `;` — Google
 * Fonts writes `wght@400;600;700` — so the URL is matched by its quotes (or
 * by the closing paren when unquoted), never by stopping at the first `;`.
 */
const IMPORT_RULE = /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)|"([^"]*)"|'([^']*)')[^;]*;?/giu;
const URL_FN = /url\(\s*(["']?)([^"')]*)\1\s*\)/giu;

/** Theme CSS: Google Fonts imports only (hoisted to the top, as CSS requires), no remote url(), no way out of `<style>`. */
export function sanitizeThemeCss(raw: string): string {
  const imports: string[] = [];
  let css = raw.replace(/</g, "").replace(IMPORT_RULE, (...groups: unknown[]) => {
    const url = (groups.slice(1, 6).find((value) => typeof value === "string") as string | undefined)?.trim() ?? "";
    if (url.startsWith("https://fonts.googleapis.com/") && !/['"()\s]/u.test(url)) imports.push(`@import url('${url}');`);
    return "";
  });
  css = css.replace(URL_FN, (match, _quote: string, url: string) => {
    const target = url.trim();
    if (target.startsWith("data:image/") || target.startsWith("https://fonts.gstatic.com/")) return match;
    return "none";
  });
  css = css.replace(/expression\s*\(/giu, "(").replace(/behaviou?r\s*:/giu, "x-removed:").replace(/-moz-binding/giu, "x-removed");
  const unique = [...new Set(imports)];
  return `${unique.join("\n")}${unique.length ? "\n" : ""}${css.trim()}`.slice(0, MAX_THEME_CSS);
}
