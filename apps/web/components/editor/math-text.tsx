import React, { createContext, useContext } from "react";
import katex from "katex";
// Thiếu tệp CSS này thì công thức ra đúng cấu trúc nhưng sai phông, dấu căn và
// gạch phân số lệch hẳn khỏi chữ số. Nạp ở đây để màn nào hiện công thức cũng có.
import "katex/dist/katex.min.css";
import { DISPLAYABLE_IMAGE, hasImageToken, splitImageTokens, type ImageToken } from "@soanday/domain/src/lesson-media/image-token.js";

/**
 * Hiện một đoạn chữ có lẫn công thức toán.
 *
 * Giáo án Toán tải lên từ .docx mang công thức dưới dạng `\(…\)` ngay trong
 * câu — bộ trích xuất dựng chúng từ OMML của Word. Không dựng lại thì giáo
 * viên đọc phải "Cho tỉ lệ thức: \(\frac{1}{2}=\frac{2}{4}\)", tức là còn khó
 * đọc hơn cả lúc mất công thức.
 *
 * Công thức hỏng thì hiện nguyên chuỗi LaTeX trong khung đỏ nhạt chứ không
 * ném lỗi: một dấu ngoặc thiếu không được phép làm trắng cả màn soạn bài.
 */

const SEGMENT = /\\\(([\s\S]*?)\\\)/g;

interface Segment {
  kind: "text" | "math";
  value: string;
}

/** Tách chuỗi thành các mẩu chữ và công thức, giữ nguyên thứ tự. */
export function splitMath(value: string): Segment[] {
  const segments: Segment[] = [];
  let last = 0;
  const pattern = new RegExp(SEGMENT.source, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    if (match.index > last) segments.push({ kind: "text", value: value.slice(last, match.index) });
    segments.push({ kind: "math", value: match[1] ?? "" });
    last = match.index + match[0].length;
  }
  if (last < value.length) segments.push({ kind: "text", value: value.slice(last) });
  return segments;
}

/** `true` khi chuỗi có ít nhất một công thức — để chỗ gọi khỏi dựng vô ích. */
export function hasMath(value: string): boolean {
  return /\\\([\s\S]*?\\\)/.test(value);
}

function MathPiece({ latex }: { latex: string }) {
  try {
    const html = katex.renderToString(latex, { throwOnError: true, displayMode: false, output: "html" });
    return <span className="lesson-math" dangerouslySetInnerHTML={{ __html: html }} />;
  } catch {
    return (
      <code className="rounded bg-rose-50 px-1 text-[13px] text-rose-700" title="Công thức chưa hợp lệ">
        {latex}
      </code>
    );
  }
}

/**
 * Form gốc của giáo án đang mở. Ảnh trong giáo án được đọc thẳng từ file .docx
 * của form này, nên chỗ nào hiện chữ giáo án cũng cần biết nó.
 */
export const LessonMediaContext = createContext<{ formId: string | null }>({ formId: null });

/** `true` khi chuỗi có công thức hoặc hình — phải dựng lại chứ không hiện chữ thô được. */
export function hasRichContent(value: string): boolean {
  return hasMath(value) || hasImageToken(value);
}

function ImagePiece({ token }: { token: ImageToken }) {
  const { formId } = useContext(LessonMediaContext);
  if (!formId || !token.name || !DISPLAYABLE_IMAGE.test(token.name)) {
    return (
      <span className="mx-0.5 inline-flex items-center rounded-md border border-dashed border-canvas-300 bg-canvas-100 px-1.5 text-[12px] text-ink-500" title="Hình trong file gốc chưa hiện được">
        hình
      </span>
    );
  }
  const width = token.width ?? undefined;
  const height = token.height ?? undefined;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- ảnh riêng tư qua API có kiểm quyền, không đi qua bộ tối ưu ảnh.
    <img
      src={`/api/lesson-forms/${formId}/media/${encodeURIComponent(token.name)}`}
      alt="Hình trong giáo án"
      loading="lazy"
      width={width}
      height={height}
      className="my-1 inline-block h-auto max-w-full rounded-md align-middle"
      style={width ? { width } : undefined}
    />
  );
}

export function MathText({
  value,
  onFormulaClick,
}: {
  value: string;
  /** Có thì mỗi công thức thành nút bấm; `index` đếm theo thứ tự công thức trong `value`. */
  onFormulaClick?: (index: number) => void;
}) {
  let formulaIndex = 0;
  return (
    <>
      {splitImageTokens(value).map((part, partIndex) =>
        part.kind === "image"
          ? <ImagePiece key={`i${partIndex}`} token={part.token} />
          : splitMath(part.text).map((segment, index) => {
            const key = `${partIndex}-${index}`;
            if (segment.kind !== "math") return <span key={key}>{segment.value}</span>;
            const current = formulaIndex++;
            if (!onFormulaClick) return <MathPiece key={key} latex={segment.value} />;
            return (
              <button
                key={key}
                type="button"
                title="Bấm để sửa công thức"
                aria-label={`Sửa công thức ${current + 1}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onFormulaClick(current);
                }}
                className="mx-0.5 inline rounded px-0.5 align-baseline transition hover:bg-brand-50 hover:ring-1 hover:ring-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
              >
                <MathPiece latex={segment.value} />
              </button>
            );
          }),
      )}
    </>
  );
}
