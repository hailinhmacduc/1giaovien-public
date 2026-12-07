"use client";

import React from "react";
import { TimetableSheet } from "./sheet-shell.js";
import type { TimetableEditScope } from "@soanday/domain";

const CHOICES: ReadonlyArray<{ scope: TimetableEditScope; label: string; hint: string }> = [
  { scope: "one", label: "Chỉ buổi này", hint: "Các tuần khác giữ nguyên." },
  { scope: "future", label: "Từ buổi này trở đi", hint: "Các tuần trước đó giữ nguyên." },
  { scope: "all", label: "Tất cả các buổi", hint: "Áp dụng cho cả học kỳ." },
] as const;

/**
 * Shown only for an entry that recurs beyond the week on screen. A one-off
 * session has nothing to disambiguate, so asking would be noise.
 *
 * This is always the topmost dialog whenever it is mounted (it only ever
 * appears stacked over `EntryModal`, never under anything else), so unlike
 * `EntryModal` it grabs focus and listens for Escape unconditionally.
 */
export function ScopeDialog({
  mode, saving, error, onChoose, onCancel,
}: {
  mode: "edit" | "delete";
  /** Disables every choice + Huỷ while a chosen scope's write is in flight, so a second click cannot fire a second, differently-scoped request. */
  saving: boolean;
  /** Inline text for a write that failed after a scope was chosen. The dialog stays open (see timetable-screen.tsx) so the teacher can retry without re-entering anything. */
  error?: string | null;
  onChoose: (scope: TimetableEditScope) => void;
  onCancel: () => void;
}) {
  const rootRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    rootRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onCancel(); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <TimetableSheet rootRef={rootRef} onClose={onCancel} width="sm"
                    ariaLabel={mode === "edit" ? "Sửa tiết học lặp lại" : "Xoá tiết học lặp lại"}
                    title={mode === "edit" ? "Sửa tiết học lặp lại" : "Xoá tiết học lặp lại"}
                    subtitle="Tiết này lặp lại hằng tuần. Bạn muốn áp dụng cho những buổi nào?"
                    footer={(
                      <button type="button" disabled={saving} onClick={onCancel}
                              className="min-h-[2.75rem] w-full rounded-xl px-4 text-sm font-medium text-ink-500 transition hover:bg-canvas-100 disabled:opacity-50 sm:min-h-0 sm:py-2">
                        Huỷ
                      </button>
                    )}>
      <>
        {error ? (
          <div role="alert" className="mt-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        ) : null}
        <div className="mt-2 space-y-2">
          {CHOICES.map((choice) => (
            <button
              key={choice.scope}
              type="button"
              disabled={saving}
              onClick={() => onChoose(choice.scope)}
              className="w-full rounded-xl border border-soft px-4 py-3 text-left transition hover:border-brand-300 hover:bg-brand-50 disabled:opacity-50"
            >
              <span className="block text-sm font-semibold text-ink-900">{choice.label}</span>
              <span className="block text-xs text-ink-500">{choice.hint}</span>
            </button>
          ))}
        </div>
      </>
    </TimetableSheet>
  );
}
