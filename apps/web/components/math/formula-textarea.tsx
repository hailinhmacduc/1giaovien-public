"use client";

import React, { useEffect, useId, useRef, useState, type ReactNode, type TextareaHTMLAttributes } from "react";
import { MathText, hasRichContent } from "../editor/math-text.js";
import { FormulaDialog } from "./formula-dialog.js";
import { formulaAt, insertFormula, replaceFormulaAt } from "./formula-utils.js";

type Dialog = { mode: "insert"; start: number; end: number } | { mode: "edit"; index: number; latex: string };

export interface FormulaTextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> {
  value: string;
  onValueChange: (value: string) => void;
  /** Nhãn hiển thị phía trên ô (gắn với ô bằng `htmlFor`). Bỏ trống khi ô đã có `aria-label`/`aria-labelledby`. */
  label?: ReactNode;
  /** Lớp của khối bao ngoài (nhãn + ô + thanh công thức). */
  wrapperClassName?: string;
  /**
   * `true` (trình soạn dạng văn bản): ô có công thức hiện công thức đã dựng,
   * bấm vào chữ mới hiện ô gõ. `false` (mặc định): luôn là ô gõ, công thức dựng
   * sẵn nằm ngay dưới để xem và bấm sửa.
   */
  renderWhenIdle?: boolean;
  /** Ô tự giãn theo nội dung thay vì có thanh cuộn. */
  autoGrow?: boolean;
  /** Lớp chữ cho phần công thức đã dựng khi `renderWhenIdle`. */
  renderedClassName?: string;
  /** Nút "∑ Công thức": luôn hiện, chỉ hiện khi rê chuột/đang gõ (ô bảng chật), hoặc tắt. */
  toolbar?: "always" | "hover" | "none";
}

/**
 * Ô soạn nội dung giáo án có hỗ trợ công thức Toán — Lý — Hoá.
 *
 * Công thức lưu ngay trong chữ dưới dạng `\(…\)`, nên mọi thứ khác (tự lưu,
 * AI, xuất Word) không phải đổi. Giáo viên không cần biết LaTeX: nút
 * "∑ Công thức" mở khung soạn trực quan, bấm vào công thức đã có để sửa.
 */
export function FormulaTextarea({
  value,
  onValueChange,
  label,
  wrapperClassName = "",
  renderWhenIdle = false,
  autoGrow = false,
  renderedClassName = "",
  toolbar = "always",
  className = "",
  id,
  ...rest
}: FormulaTextareaProps) {
  const generatedId = useId();
  const fieldId = id ?? `formula-${generatedId}`;
  const ref = useRef<HTMLTextAreaElement>(null);
  // -1 = giáo viên chưa đặt con trỏ trong ô: chèn vào cuối.
  const selection = useRef({ start: -1, end: -1 });
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const rich = hasRichContent(value);
  const showRendered = renderWhenIdle && rich && !editing;

  useEffect(() => {
    if (!autoGrow) return;
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    if (element.scrollHeight > 0) element.style.height = `${element.scrollHeight}px`;
  }, [autoGrow, value, showRendered]);

  /** Nhớ con trỏ khi giáo viên đang gõ trong ô; ô chưa từng được bấm vào thì chèn vào cuối. */
  function rememberSelection() {
    const element = ref.current;
    if (element && document.activeElement === element) selection.current = { start: element.selectionStart, end: element.selectionEnd };
  }

  function openInsert() {
    const { start, end } = selection.current;
    // Nội dung có thể đã đổi từ nơi khác (AI gợi ý) sau lần nhớ con trỏ.
    const at = start < 0 ? value.length : Math.min(start, value.length);
    setDialog({ mode: "insert", start: at, end: start < 0 ? at : Math.min(Math.max(end, at), value.length) });
  }

  function openEdit(index: number) {
    const latex = formulaAt(value, index);
    if (latex !== null) setDialog({ mode: "edit", index, latex });
  }

  function submit(latex: string) {
    if (!dialog) return;
    if (dialog.mode === "edit") {
      onValueChange(replaceFormulaAt(value, dialog.index, latex));
    } else {
      const next = insertFormula(value, dialog.start, dialog.end, latex);
      onValueChange(next.value);
      selection.current = { start: next.caret, end: next.caret };
    }
    setDialog(null);
  }

  const formulaButton = toolbar === "none" ? null : (
    <button
      type="button"
      onMouseDown={(event) => { rememberSelection(); event.preventDefault(); }}
      onClick={openInsert}
      title="Chèn công thức Toán, Lý, Hoá"
      className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold text-brand-700 transition hover:bg-brand-50 ${
        toolbar === "hover"
          ? "absolute bottom-0 right-0 z-10 bg-white opacity-0 shadow-sm ring-1 ring-canvas-200 focus-visible:opacity-100 group-hover/formula:opacity-100 group-focus-within/formula:opacity-100"
          : ""
      }`}
    >
      <span aria-hidden="true" className="font-serif text-[13px] leading-none">∑</span>
      Công thức
    </button>
  );

  return (
    <div className={`group/formula relative flex flex-col gap-1 ${wrapperClassName}`}>
      {label ? (
        <div className="flex items-end justify-between gap-2">
          <label htmlFor={fieldId}>{label}</label>
          {formulaButton}
        </div>
      ) : null}

      {showRendered ? (
        <div
          role="group"
          aria-label={typeof rest["aria-label"] === "string" ? `${rest["aria-label"]} (bấm vào chữ để sửa)` : "Nội dung có công thức"}
          tabIndex={0}
          onClick={() => setEditing(true)}
          onKeyDown={(event) => { if (event.key === "Enter" && event.target === event.currentTarget) { event.preventDefault(); setEditing(true); } }}
          className={`cursor-text whitespace-pre-wrap rounded-lg border border-transparent text-left text-ink-900 transition hover:border-canvas-300 hover:bg-white focus-visible:border-brand-400 focus-visible:outline-none ${renderedClassName}`}
        >
          <MathText value={value} onFormulaClick={openEdit} />
        </div>
      ) : (
        <textarea
          {...rest}
          ref={ref}
          id={fieldId}
          value={value}
          autoFocus={renderWhenIdle && editing}
          rows={autoGrow ? Math.max(1, value.split("\n").length) : rest.rows}
          onChange={(event) => onValueChange(event.target.value)}
          onSelect={rememberSelection}
          onBlur={(event) => {
            selection.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd };
            rest.onBlur?.(event);
            if (renderWhenIdle) setEditing(false);
          }}
          className={className}
        />
      )}

      {toolbar === "hover" && !label ? formulaButton : null}
      {(!label && toolbar === "always") || (!renderWhenIdle && rich) ? (
        <div className="flex flex-wrap items-start justify-between gap-2">
          {!renderWhenIdle && rich ? (
            <div className="min-w-0 flex-1 whitespace-pre-wrap rounded-md border border-canvas-200 bg-white px-2.5 py-1.5 text-[13.5px] leading-6 text-ink-900">
              <span className="mb-0.5 block text-[10.5px] font-semibold uppercase tracking-wide text-ink-400">Xem công thức — bấm để sửa</span>
              <MathText value={value} onFormulaClick={openEdit} />
            </div>
          ) : <span />}
          {label || toolbar !== "always" ? null : formulaButton}
        </div>
      ) : null}

      {dialog ? (
        <FormulaDialog
          mode={dialog.mode}
          initialLatex={dialog.mode === "edit" ? dialog.latex : ""}
          onClose={() => setDialog(null)}
          onSubmit={submit}
          onRemove={dialog.mode === "edit" ? () => { onValueChange(replaceFormulaAt(value, dialog.index, "")); setDialog(null); } : undefined}
        />
      ) : null}
    </div>
  );
}
