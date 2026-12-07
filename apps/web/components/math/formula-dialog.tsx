"use client";

import React, { useEffect, useRef, useState } from "react";
import katex from "katex";
import { Modal } from "../ui/modal.js";
import { Button } from "../ui/button.js";
import {
  FORMULA_PALETTES,
  normalizeFormulaLatex,
  templateAsLatex,
  templatePreview,
  type FormulaPalette,
} from "./formula-utils.js";

type MathfieldLike = HTMLElement & {
  value: string;
  getValue(format?: string): string;
  executeCommand(command: unknown): boolean;
  insert(text: string, options?: Record<string, unknown>): boolean;
  smartMode: boolean;
  mathVirtualKeyboardPolicy: string;
};

let mathliveReady: Promise<(new () => MathfieldLike) | null> | null = null;

/** Nạp MathLive một lần, chỉ khi giáo viên mở khung soạn công thức (thư viện nặng gần 1 MB). */
function loadMathLive() {
  mathliveReady ??= import("mathlive")
    .then((module) => {
      const Element = module.MathfieldElement as unknown as {
        fontsDirectory: string | null;
        keypressSound: null;
        plonkSound: null;
      } & (new () => MathfieldLike);
      Element.fontsDirectory = "/mathlive/fonts";
      Element.keypressSound = null;
      Element.plonkSound = null;
      return Element;
    })
    .catch((error: unknown) => {
      console.error("MathLive failed to load", error);
      mathliveReady = null;
      return null;
    });
  return mathliveReady;
}

function KatexPreview({ latex, className }: { latex: string; className?: string }) {
  try {
    const html = katex.renderToString(latex || "\\square", { throwOnError: true, displayMode: false, output: "html" });
    return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
  } catch {
    return <span className={`${className ?? ""} text-rose-700`}>Công thức chưa hợp lệ</span>;
  }
}

/**
 * Khung soạn công thức kiểu MathType: gõ trực quan (MathLive, có bàn phím ký
 * hiệu), bảng mẫu theo môn Toán — Vật lý — Hoá học, và ô mã LaTeX cho ai quen.
 * Trả về chuỗi LaTeX; chỗ gọi tự bọc `\(…\)` vào nội dung giáo án.
 */
export function FormulaDialog({
  initialLatex = "",
  mode,
  onSubmit,
  onRemove,
  onClose,
}: {
  initialLatex?: string;
  mode: "insert" | "edit";
  onSubmit: (latex: string) => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const [latex, setLatex] = useState(initialLatex);
  const [tab, setTab] = useState<FormulaPalette["key"]>("math");
  const [status, setStatus] = useState<"loading" | "ready" | "fallback">("loading");
  // Khung Modal chỉ gắn vào trang sau lần vẽ đầu, nên chờ có nút thật rồi mới dựng MathLive.
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const fieldRef = useRef<MathfieldLike | null>(null);
  const latexRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!host || fieldRef.current) return;
    let cancelled = false;
    void loadMathLive().then((Element) => {
      if (cancelled) return;
      if (!Element) {
        setStatus("fallback");
        return;
      }
      const field = new Element();
      field.smartMode = false;
      field.mathVirtualKeyboardPolicy = "manual";
      field.value = initialLatex;
      field.setAttribute("aria-label", "Khung soạn công thức");
      field.className = "block w-full rounded-lg border border-canvas-300 bg-white px-3 py-3 text-2xl outline-none focus-within:border-brand-400";
      field.addEventListener("input", () => setLatex(normalizeFormulaLatex(field.getValue("latex-without-placeholders"))));
      host.replaceChildren(field);
      fieldRef.current = field;
      setStatus("ready");
      requestAnimationFrame(() => field.focus());
    });
    return () => {
      cancelled = true;
      // Bàn phím ảo của MathLive gắn vào cả trang: đóng hộp thoại thì phải cất nó đi.
      (window as { mathVirtualKeyboard?: { hide: () => void } }).mathVirtualKeyboard?.hide();
    };
    // Chỉ dựng khung soạn một lần khi mở.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host]);

  function insertTemplate(template: string) {
    const field = fieldRef.current;
    if (field) {
      field.executeCommand(["insert", template, { format: "latex", selectionMode: "placeholder", focus: true }]);
      setLatex(normalizeFormulaLatex(field.getValue("latex-without-placeholders")));
      field.focus();
      return;
    }
    const area = latexRef.current;
    const plain = templateAsLatex(template);
    const start = area?.selectionStart ?? latex.length;
    const end = area?.selectionEnd ?? latex.length;
    setLatex(`${latex.slice(0, start)}${plain}${latex.slice(end)}`);
  }

  function changeLatex(next: string) {
    setLatex(next);
    if (fieldRef.current && fieldRef.current.getValue("latex-without-placeholders") !== next) fieldRef.current.value = next;
  }

  const palette = FORMULA_PALETTES.find((entry) => entry.key === tab) ?? FORMULA_PALETTES[0]!;
  const clean = normalizeFormulaLatex(latex);

  return (
    <Modal
      size="lg"
      title={mode === "edit" ? "Sửa công thức" : "Chèn công thức"}
      description="Gõ trực tiếp như trong MathType, hoặc bấm mẫu bên dưới. Bấm biểu tượng bàn phím trong khung để mở bàn phím ký hiệu."
      onClose={onClose}
      onSubmit={() => { if (clean) onSubmit(clean); }}
      footer={(
        <>
          {mode === "edit" && onRemove ? (
            <Button variant="secondary" className="mr-auto text-rose-700" onClick={onRemove}>Xoá công thức</Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>Huỷ</Button>
          <Button type="submit" disabled={!clean} data-autofocus>{mode === "edit" ? "Cập nhật" : "Chèn công thức"}</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-3">
        {/* MathLive tự quản nút bên trong khung này; React không được vẽ gì vào đây. */}
        <div ref={setHost} className={status === "ready" ? "min-h-[64px]" : "hidden"} />
        {status === "loading" ? <p className="px-1 py-4 text-sm text-ink-500">Đang mở khung soạn công thức…</p> : null}
        {status === "fallback" ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Chưa mở được khung soạn trực quan. Bạn vẫn dùng được các mẫu bên dưới hoặc sửa mã LaTeX.
          </p>
        ) : null}

        <div role="tablist" aria-label="Mẫu công thức theo môn" className="flex gap-1 border-b border-canvas-200">
          {FORMULA_PALETTES.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={tab === entry.key}
              onClick={() => setTab(entry.key)}
              className={`-mb-px border-b-2 px-3 py-1.5 text-sm font-semibold transition ${tab === entry.key ? "border-brand-600 text-brand-700" : "border-transparent text-ink-500 hover:text-ink-800"}`}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <div className="flex max-h-[38vh] flex-col gap-3 overflow-y-auto pr-1">
          {palette.groups.map((group) => (
            <div key={group.title}>
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-500">{group.title}</p>
              <div className="flex flex-wrap gap-1.5">
                {group.items.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    title={item.label}
                    aria-label={`Mẫu: ${item.label}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => insertTemplate(item.latex)}
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-canvas-300 bg-white px-2 py-1 text-[15px] text-ink-900 transition hover:border-brand-400 hover:bg-brand-50"
                  >
                    <KatexPreview latex={templatePreview(item.latex)} />
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <details className="rounded-lg border border-canvas-200 bg-canvas-100 px-3 py-2" open={status === "fallback"}>
          <summary className="cursor-pointer text-xs font-semibold text-ink-600">Mã LaTeX (dành cho ai quen)</summary>
          <label className="mt-2 flex flex-col gap-1 text-xs text-ink-600">
            Mã LaTeX của công thức
            <textarea
              ref={latexRef}
              value={latex}
              onChange={(event) => changeLatex(event.target.value)}
              rows={2}
              spellCheck={false}
              className="w-full rounded-md border border-canvas-300 bg-white px-2 py-1.5 font-mono text-[13px] text-ink-900 outline-none focus-visible:border-brand-400"
            />
          </label>
          <div className="mt-2 rounded-md bg-white px-3 py-2 text-lg">
            <KatexPreview latex={clean} />
          </div>
        </details>
      </div>
    </Modal>
  );
}
