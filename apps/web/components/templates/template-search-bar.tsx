import React from "react";
import { Search } from "../ui/icons.js";

export function TemplateSearchBar({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="relative block flex-1">
      <span className="sr-only">Tìm trong thư viện</span>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-400" />
      <input type="search" role="searchbox" aria-label="Tìm trong thư viện" value={value} onChange={(event) => onChange(event.target.value)} placeholder="Tìm theo tên bài dạy, chủ đề, từ khóa…" className="h-11 w-full rounded-lg border border-canvas-300 bg-canvas-50 pl-11 pr-4 text-sm text-ink-900 outline-none transition placeholder:text-ink-400 focus:border-brand-400 focus:ring-2 focus:ring-brand-100" />
    </label>
  );
}
