"use client";

import React from "react";

/**
 * Page buttons around the current page, with the first and last page always
 * reachable. `gap` marks the pages collapsed into an ellipsis so a long
 * inventory never renders a hundred buttons.
 */
export function paginationItems(page: number, totalPages: number): Array<number | "gap"> {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1);
  const middle = [page - 1, page, page + 1].filter((value) => value > 1 && value < totalPages);
  const items: Array<number | "gap"> = [1];
  if ((middle[0] ?? totalPages) > 2) items.push("gap");
  items.push(...middle);
  if ((middle[middle.length - 1] ?? 1) < totalPages - 1) items.push("gap");
  items.push(totalPages);
  return items;
}

const BUTTON = "inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-canvas-300 bg-canvas-50 px-2.5 py-1.5 text-sm font-semibold text-ink-700 transition hover:bg-canvas-100 focus:outline-none focus:ring-2 focus:ring-brand-300 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none";
const CURRENT = "inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-brand-600 bg-brand-600 px-2.5 py-1.5 text-sm font-semibold text-white";

export function AdminPagination({
  page,
  totalPages,
  busy = false,
  label,
  onChange,
}: {
  page: number;
  totalPages: number;
  busy?: boolean;
  label: string;
  onChange: (page: number) => void;
}): JSX.Element | null {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <button type="button" className={BUTTON} disabled={busy || page <= 1} onClick={() => onChange(page - 1)}>
        Trang trước
      </button>
      {paginationItems(page, totalPages).map((item, index) => (
        item === "gap" ? (
          <span key={`gap-${index}`} aria-hidden="true" className="px-1 text-sm text-ink-400">…</span>
        ) : (
          <button
            key={item}
            type="button"
            aria-label={`Trang ${item}`}
            aria-current={item === page ? "page" : undefined}
            disabled={busy}
            onClick={() => onChange(item)}
            className={item === page ? CURRENT : BUTTON}
          >
            {item}
          </button>
        )
      ))}
      <button type="button" className={BUTTON} disabled={busy || page >= totalPages} onClick={() => onChange(page + 1)}>
        Trang sau
      </button>
    </nav>
  );
}
