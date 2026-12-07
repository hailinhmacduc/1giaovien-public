"use client";

import React from "react";

export type EditorViewMode = "read" | "edit";

export function EditorViewToggle({
  value,
  onChange,
  editDisabled = false,
  editDisabledReason,
}: {
  value: EditorViewMode;
  onChange: (value: EditorViewMode) => void;
  editDisabled?: boolean;
  editDisabledReason?: string;
}) {
  const modes: Array<{ value: EditorViewMode; label: string }> = [
    { value: "read", label: "Đọc giáo án" },
    { value: "edit", label: "Chỉnh sửa" },
  ];

  return (
    <div
      role="group"
      aria-label="Chế độ xem giáo án"
      className="inline-flex rounded-lg border border-canvas-300 bg-canvas-100 p-1"
    >
      {modes.map((mode) => {
        const active = mode.value === value;
        const disabled = mode.value === "edit" && editDisabled;
        return (
          <button
            key={mode.value}
            type="button"
            aria-pressed={active}
            aria-disabled={disabled}
            disabled={disabled}
            title={disabled ? editDisabledReason : undefined}
            onClick={() => onChange(mode.value)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-50 ${
              active
                  ? "bg-canvas-50 text-brand-700 shadow-sm"
                  : "text-ink-500 hover:text-ink-700"
            }`}
          >
            {mode.label}
          </button>
        );
      })}
    </div>
  );
}
