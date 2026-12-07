"use client";

import type { LucideIcon } from "../ui/icons.js";
import { Copy, MoreVertical, Pencil, Sparkles } from "../ui/icons.js";

/**
 * The small icon toolbar shown in the top-right of each canvas block card
 * (objectives / preparation / assessment / every activity). Every action here
 * is a visual placeholder for a later slice, so each button is disabled and
 * says so via `title` + the native `disabled` attribute (never color alone).
 * The Sparkles ("AI") button is explicitly the lát-2 assistant entry point.
 */
function ToolbarButton({
  icon: Icon,
  label,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  hint: string;
}) {
  return (
    <button
      type="button"
      disabled
      aria-label={label}
      title={hint}
      className="flex h-8 w-8 shrink-0 cursor-not-allowed items-center justify-center rounded-lg text-ink-300"
    >
      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
    </button>
  );
}

export function BlockToolbar({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-0.5 ${className}`}>
      <ToolbarButton icon={Pencil} label="Chỉnh sửa" hint="Sắp có" />
      <ToolbarButton icon={Sparkles} label="Trợ lý AI" hint="Sắp có (lát 2)" />
      <ToolbarButton icon={Copy} label="Nhân bản" hint="Sắp có" />
      <ToolbarButton icon={MoreVertical} label="Thêm" hint="Sắp có" />
    </div>
  );
}
