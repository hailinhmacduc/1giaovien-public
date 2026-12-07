import React from "react";
import { BookOpen, GraduationCap, Sparkles, Users } from "../ui/icons.js";
import type { LessonTemplateTab } from "@soanday/domain";

const tabs: Array<{ value: LessonTemplateTab; label: string; icon: typeof BookOpen }> = [
  { value: "POPULAR", label: "Phổ biến", icon: Sparkles },
  { value: "BY_LEVEL", label: "Theo cấp học", icon: GraduationCap },
  { value: "BY_SUBJECT", label: "Theo môn học", icon: BookOpen },
  { value: "COMMUNITY", label: "Cộng đồng chia sẻ", icon: Users },
];

export function LibraryTabs({ value, onChange }: { value: LessonTemplateTab; onChange: (value: LessonTemplateTab) => void }) {
  return (
    <div role="tablist" aria-label="Nhóm thư viện chia sẻ" className="lesson-library-tabs flex gap-1 overflow-x-auto border-b border-canvas-300 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {tabs.map(({ value: tabValue, label, icon: Icon }) => {
        const active = value === tabValue;
        return (
          <button key={tabValue} role="tab" aria-selected={active} type="button" onClick={() => onChange(tabValue)} className={`relative inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-semibold transition sm:px-4 ${active ? "border-brand-500 text-brand-700" : "border-transparent text-ink-500 hover:border-brand-200 hover:text-ink-900"}`}>
            <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
