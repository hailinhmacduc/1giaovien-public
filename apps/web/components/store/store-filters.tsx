"use client";

import React from "react";
import { Gamepad2, Gift, LayoutGrid, Library, MessageSquare } from "../ui/icons.js";
import { useStorefrontAuth } from "./storefront-context.js";
import { storeLoginHref } from "../../lib/store/urls.js";
import type { StorePublicAccessType } from "../../lib/store/types.js";

type Filter = { key: string; label: string; types: string[]; icon: typeof Gamepad2 };

const filters: Filter[] = [
  { key: "all", label: "Tất cả", types: [], icon: LayoutGrid },
  { key: "mini-app", label: "Mini Game", types: ["MINI_APP"], icon: Gamepad2 },
  { key: "resource", label: "Tài nguyên", types: ["TEMPLATE", "RESOURCE"], icon: Library },
  { key: "service", label: "Dịch vụ", types: ["SERVICE"], icon: MessageSquare },
];

function isFilterSelected(filter: Filter, types: string[], accessType: StorePublicAccessType | null): boolean {
  if (filter.key === "all") return types.length === 0 && accessType === null;
  return filter.types.length === types.length && filter.types.every((type) => types.includes(type));
}

export type StoreFilterHandlers = {
  types: string[];
  accessType: StorePublicAccessType | null;
  onTypesChange: (types: string[]) => void;
  onAccessChange: (access: StorePublicAccessType | null) => void;
};

/** The vertical category menu inside the hero on wide screens. */
export function StoreCategoryMenu({ types, accessType, onTypesChange, onAccessChange }: StoreFilterHandlers) {
  const { signedIn } = useStorefrontAuth();
  return (
    <nav aria-label="Danh mục tiện ích" className="hidden flex-col rounded-xl border border-soft bg-canvas-50 p-1.5 shadow-card lg:flex">
      {filters.map((filter) => {
        const selected = isFilterSelected(filter, types, accessType);
        const Icon = filter.icon;
        return (
          <button
            key={filter.key}
            type="button"
            aria-pressed={selected}
            onClick={() => onTypesChange(filter.types)}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${selected ? "bg-brand-50 text-brand-700" : "text-ink-700 hover:bg-brand-50 hover:text-brand-700"}`}
          >
            <Icon className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />{filter.label}
          </button>
        );
      })}
      <button
        type="button"
        aria-pressed={accessType === "PRO_INCLUDED"}
        onClick={() => onAccessChange(accessType === "PRO_INCLUDED" ? null : "PRO_INCLUDED")}
        className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${accessType === "PRO_INCLUDED" ? "bg-gold-100 text-gold-800" : "text-ink-700 hover:bg-gold-100 hover:text-gold-800"}`}
      >
        <Gift className="h-4 w-4 shrink-0 text-gold-600" aria-hidden="true" />Miễn phí cho Pro
      </button>
      {!signedIn ? (
        <a href={storeLoginHref("/store?access=PRO_INCLUDED")} className="mt-1 rounded-lg px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">Đăng nhập để dùng quyền lợi Pro</a>
      ) : null}
    </nav>
  );
}

/** The horizontal icon row of real catalogue filters. */
export function StoreCategoryRow({ types, accessType, onTypesChange, onAccessChange }: StoreFilterHandlers) {
  return (
    <div id="store-categories" role="group" aria-label="Bộ lọc tiện ích" className="grid grid-cols-5 gap-1 rounded-xl border border-soft bg-canvas-50 p-2 shadow-card sm:gap-2">
      {filters.map((filter) => {
        const selected = isFilterSelected(filter, types, accessType);
        const Icon = filter.icon;
        return (
          <button
            key={filter.key}
            type="button"
            aria-pressed={selected}
            onClick={() => onTypesChange(filter.types)}
            className={`flex flex-col items-center gap-1.5 rounded-lg px-1 py-2.5 text-center text-xs sm:px-2 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${selected ? "bg-brand-50 text-brand-700" : "text-ink-700 hover:bg-canvas-100"}`}
          >
            <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${selected ? "bg-brand-600 text-white" : "bg-brand-50 text-brand-600"}`}><Icon className="h-5 w-5" aria-hidden="true" /></span>
            {filter.label}
          </button>
        );
      })}
      <button
        type="button"
        aria-pressed={accessType === "PRO_INCLUDED"}
        onClick={() => onAccessChange(accessType === "PRO_INCLUDED" ? null : "PRO_INCLUDED")}
        className={`flex flex-col items-center gap-1.5 rounded-lg px-1 py-2.5 text-center text-xs sm:px-2 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${accessType === "PRO_INCLUDED" ? "bg-gold-100 text-gold-800" : "text-ink-700 hover:bg-canvas-100"}`}
      >
        <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${accessType === "PRO_INCLUDED" ? "bg-gold-500 text-white" : "bg-gold-100 text-gold-700"}`}><Gift className="h-5 w-5" aria-hidden="true" /></span>
        Miễn phí Pro
      </button>
    </div>
  );
}
