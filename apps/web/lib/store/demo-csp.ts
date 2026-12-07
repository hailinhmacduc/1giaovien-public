import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { StoreError } from "./errors.js";
import { validateConnectOrigins } from "./zip-validator.js";

type Element = DefaultTreeAdapterTypes.Element;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type SourceRange = { start: number; end: number };

export function injectDemoCsp(html: string, origins: string[]): string {
  if (typeof html !== "string" || html.length === 0) throw new StoreError("STORE_UPLOAD_INVALID");
  const normalizedOrigins = validateConnectOrigins(origins);
  const policy = [
    "default-src 'self' data: blob:",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    `connect-src ${normalizedOrigins.length === 0 ? "'none'" : normalizedOrigins.join(" ")}`,
  ].join("; ");
  const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttribute(policy)}">`;

  let document: DefaultTreeAdapterTypes.Document;
  try {
    document = parse(html, { sourceCodeLocationInfo: true, scriptingEnabled: true });
  } catch {
    throw new StoreError("STORE_UPLOAD_INVALID");
  }

  const htmlElement = findDirectElement(document.childNodes, "html");
  const head = htmlElement && findDirectElement(htmlElement.childNodes, "head");
  const openingTag = head?.sourceCodeLocation?.startTag;
  if (!head || !openingTag || /\/\s*>$/u.test(html.slice(openingTag.startOffset, openingTag.endOffset))) {
    throw new StoreError("STORE_UPLOAD_INVALID");
  }

  const activeCspRanges = head.childNodes
    .filter((node): node is Element => isElement(node) && node.tagName === "meta" && isCspMeta(node))
    .map(sourceRange);

  let result = html;
  for (const range of activeCspRanges.sort((left, right) => right.start - left.start)) {
    result = `${result.slice(0, range.start)}${result.slice(range.end)}`;
  }
  return `${result.slice(0, openingTag.endOffset)}${meta}${result.slice(openingTag.endOffset)}`;
}

function findDirectElement(nodes: ChildNode[], tagName: string): Element | null {
  return nodes.find((node): node is Element => isElement(node) && node.tagName === tagName) ?? null;
}

function isElement(node: ChildNode): node is Element {
  return "tagName" in node;
}

function isCspMeta(element: Element): boolean {
  const attribute = element.attrs.find((candidate) => candidate.name === "http-equiv");
  return attribute?.value.trim().toLowerCase() === "content-security-policy";
}

function sourceRange(element: Element): SourceRange {
  const location = element.sourceCodeLocation;
  if (!location) throw new StoreError("STORE_UPLOAD_INVALID");
  return { start: location.startOffset, end: location.endOffset };
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
