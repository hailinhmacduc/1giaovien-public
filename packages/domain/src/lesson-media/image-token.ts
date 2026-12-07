/**
 * Hình trong giáo án tải lên từ .docx.
 *
 * Ảnh không bị tách ra kho riêng: nó vẫn nằm nguyên trong file .docx giáo viên
 * đã tải lên (`word/media/…`). Trong nội dung giáo án ta chỉ để một dấu
 * `[hình:image1.jpeg:157x152]` — tên tệp trong `word/media` và kích thước hiển
 * thị (px) — rồi trình soạn và bản xuất Word đọc ảnh từ chính file gốc.
 *
 * `[hình]` trần là dấu cũ (trước khi có tên tệp) hoặc hình vẽ không có ảnh.
 */

const NAME = "[A-Za-z0-9][A-Za-z0-9._-]{0,79}";

/** Khớp cả dấu có tên tệp lẫn `[hình]` trần. Nhóm 1 = tên tệp, 2–3 = rộng×cao. */
export const IMAGE_TOKEN_SOURCE = String.raw`\[hình(?::(${NAME})(?::(\d{1,5})x(\d{1,5}))?)?\]`;

export const BARE_IMAGE_TOKEN = "[hình]";

/** Đuôi ảnh trình duyệt và Word đều hiện được. EMF/WMF của Word cũ thì không. */
export const DISPLAYABLE_IMAGE = /\.(png|jpe?g|gif|bmp|webp)$/iu;

export interface ImageToken {
  name: string | null;
  width: number | null;
  height: number | null;
}

export type ImageTextPart = { kind: "text"; text: string } | { kind: "image"; token: ImageToken; raw: string };

export function formatImageToken(name: string, width: number, height: number): string {
  return `[hình:${name}:${Math.max(1, Math.round(width))}x${Math.max(1, Math.round(height))}]`;
}

export function hasImageToken(text: string): boolean {
  return new RegExp(IMAGE_TOKEN_SOURCE, "u").test(text);
}

/** Cắt một chuỗi thành các phần chữ và hình, giữ đúng thứ tự. */
export function splitImageTokens(text: string): ImageTextPart[] {
  const parts: ImageTextPart[] = [];
  const pattern = new RegExp(IMAGE_TOKEN_SOURCE, "gu");
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) parts.push({ kind: "text", text: text.slice(last, match.index) });
    parts.push({
      kind: "image",
      raw: match[0],
      token: {
        name: match[1] ?? null,
        width: match[2] ? Number(match[2]) : null,
        height: match[3] ? Number(match[3]) : null,
      },
    });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

/** `rId` → tên tệp trong `word/media`, chỉ lấy quan hệ loại ảnh. */
export function parseDocxImageRels(relsXml: string): Map<string, string> {
  const rels = new Map<string, string>();
  for (const match of relsXml.matchAll(/<Relationship\b([^>]*)\/?>/gu)) {
    const attrs = match[1] ?? "";
    const id = /\bId="([^"]+)"/u.exec(attrs)?.[1];
    const type = /\bType="([^"]+)"/u.exec(attrs)?.[1] ?? "";
    const target = /\bTarget="([^"]+)"/u.exec(attrs)?.[1] ?? "";
    if (!id || !type.endsWith("/image")) continue;
    const name = /^(?:\.\/)?media\/([^/]+)$/u.exec(target)?.[1];
    if (name && new RegExp(`^${NAME}$`, "u").test(name)) rels.set(id, name);
  }
  return rels;
}

/** 1 px = 9525 EMU ở 96 dpi. */
const EMU_PER_PX = 9525;
/** Hình nhỏ hơn cỡ này là nét trang trí (gạch chân, đường kẻ), không phải tranh. */
const DECORATION_PX = 12;

/**
 * Dấu thay cho một `<w:drawing>`: có ảnh thì ghi tên tệp + kích thước; nét vẽ
 * trang trí không có ảnh thì bỏ hẳn (chuỗi rỗng), khỏi để lại `[hình]` vô nghĩa.
 */
export function drawingImageToken(drawingXml: string, rels: Map<string, string>): string {
  const extent = /<wp:extent\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/u.exec(drawingXml);
  const width = extent ? Number(extent[1]) / EMU_PER_PX : 0;
  const height = extent ? Number(extent[2]) / EMU_PER_PX : 0;
  const embed = /<a:blip\b[^>]*\br:embed="([^"]+)"/u.exec(drawingXml)?.[1];
  const name = embed ? rels.get(embed) : undefined;
  if (!name) return extent && width < DECORATION_PX && height < DECORATION_PX ? "" : BARE_IMAGE_TOKEN;
  return formatImageToken(name, width || 200, height || 150);
}

/**
 * Dấu của mọi hình vẽ trong `document.xml`, theo đúng thứ tự bộ đọc giáo án
 * đi qua: bỏ nhánh `mc:Fallback` (bản sao cũ của cùng hình trong nhánh Choice).
 */
export function listDocxDrawingTokens(documentXml: string, relsXml: string): string[] {
  const rels = parseDocxImageRels(relsXml);
  const tokens: string[] = [];
  const pattern = /<(\/?)(mc:Fallback|w:drawing)(?=[\s/>])[^>]*?(\/?)>/gu;
  let skipDepth = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(documentXml)) !== null) {
    const [, closing, name, selfClosing] = match;
    if (name === "mc:Fallback") {
      if (!closing && !selfClosing) skipDepth += 1;
      else if (closing) skipDepth = Math.max(0, skipDepth - 1);
      continue;
    }
    if (skipDepth > 0 || closing || selfClosing) continue;
    const close = documentXml.indexOf("</w:drawing>", pattern.lastIndex);
    if (close < 0) break;
    tokens.push(drawingImageToken(documentXml.slice(match.index, close), rels));
    pattern.lastIndex = close + "</w:drawing>".length;
  }
  return tokens;
}

/** Content-Type cho tệp ảnh trong `word/media`; `null` khi không hiện được. */
export function imageContentType(name: string): string | null {
  const ext = /\.([a-z0-9]+)$/iu.exec(name)?.[1]?.toLowerCase();
  switch (ext) {
    case "png": return "image/png";
    case "jpg":
    case "jpeg": return "image/jpeg";
    case "gif": return "image/gif";
    case "bmp": return "image/bmp";
    case "webp": return "image/webp";
    default: return null;
  }
}
