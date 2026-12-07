import { ImageRun, ImportedXmlComponent, Paragraph, TextRun, type XmlComponent } from "docx";
import { IMAGE_TOKEN_SOURCE, latexNodesToOmml, parseLatex } from "@soanday/domain";

/** Ảnh lấy từ file .docx gốc của form, theo tên tệp trong `word/media`. */
export interface DocxImage {
  data: Uint8Array;
  type: "jpg" | "png" | "gif" | "bmp";
}

/** Rộng tối đa của ảnh trong trang A4 lề mặc định (px ở 96 dpi). */
const MAX_IMAGE_WIDTH = 600;

/**
 * Dựng công thức Word thật từ chuỗi LaTeX nằm trong nội dung giáo án.
 *
 * Giáo án mang công thức dưới dạng `\(…\)` — đọc từ file Word gốc hoặc giáo
 * viên nhập bằng trình sửa công thức. Nếu lúc xuất Word cứ ghi thẳng chuỗi đó
 * ra thì giáo viên mở file lên thấy `\frac{a}{b}` chình ình giữa bài — bản in
 * nộp tổ chuyên môn coi như hỏng. Ở đây ta dựng lại thành công thức Word (OMML).
 */
function mathComponent(xml: string): XmlComponent {
  // `fromXmlString` bọc kết quả trong một nút gốc không tên; lấy đúng `<m:oMath>` bên trong.
  return (ImportedXmlComponent.fromXmlString(xml) as unknown as { root: XmlComponent[] }).root[0]!;
}

const SEGMENT = /\\\(([\s\S]*?)\\\)/g;

/**
 * Cắt một dòng chữ thành các phần chữ thường và công thức Word.
 *
 * Công thức nào không đọc nổi thì ghi lại nguyên chuỗi LaTeX dưới dạng chữ:
 * xấu, nhưng giáo viên vẫn thấy đủ nội dung và sửa tay được — hơn hẳn việc
 * nuốt mất hoặc dựng ra một file Word không mở lên được.
 */
export function lineRuns(line: string, bold = false, images: ReadonlyMap<string, DocxImage> = new Map()): (TextRun | XmlComponent | ImageRun)[] {
  const runs: (TextRun | XmlComponent | ImageRun)[] = [];
  // Công thức `\(…\)` hoặc dấu hình `[hình:tệp:rộngxcao]`, theo thứ tự xuất hiện.
  const pattern = new RegExp(`${SEGMENT.source}|${IMAGE_TOKEN_SOURCE}`, "gu");
  let last = 0;
  let match: RegExpExecArray | null;

  const pushText = (text: string) => {
    if (text) runs.push(new TextRun({ text, bold }));
  };

  while ((match = pattern.exec(line)) !== null) {
    pushText(line.slice(last, match.index));
    last = match.index + match[0].length;
    if (match[0].startsWith("[")) {
      const name = match[2];
      const image = name ? images.get(name) : undefined;
      // Không lấy được ảnh (file gốc đã mất, định dạng Word cũ) thì để chữ
      // "[hình]" cho giáo viên biết chỗ đó có tranh, chứ không bỏ trống.
      if (!image) {
        pushText("[hình]");
        continue;
      }
      const width = Number(match[3] ?? 0) || 200;
      const height = Number(match[4] ?? 0) || 150;
      const scale = Math.min(1, MAX_IMAGE_WIDTH / width);
      runs.push(new ImageRun({
        type: image.type,
        data: image.data,
        transformation: { width: Math.round(width * scale), height: Math.round(height * scale) },
      }));
      continue;
    }
    const latex = match[1] ?? "";
    const parsed = parseLatex(latex);
    if (parsed.ok) runs.push(mathComponent(latexNodesToOmml(parsed.nodes)));
    else pushText(latex);
  }
  pushText(line.slice(last));
  if (runs.length === 0) runs.push(new TextRun({ text: "", bold }));
  return runs;
}

/** Một đoạn văn có thể lẫn công thức. */
export function mathParagraph(line: string, options: { bold?: boolean; heading?: Paragraph["properties"] extends never ? never : undefined } = {}): Paragraph {
  return new Paragraph({ children: lineRuns(line, options.bold ?? false) });
}
