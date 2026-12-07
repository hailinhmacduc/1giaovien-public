import React, { type ReactNode } from "react";
import type { AdminRailItem } from "./admin-rail.js";

export function AdminSurfaceFrame({
  activeItem,
  eyebrow = "ADMIN CONSOLE",
  title,
  description,
  actions,
  children,
}: {
  activeItem: AdminRailItem;
  eyebrow?: string;
  title: string;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="min-w-0" data-admin-surface={activeItem}>
      <header className="flex min-w-0 flex-col gap-4 border-b border-canvas-200 pb-5 sm:gap-5 sm:pb-6 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold-700">{eyebrow}</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink-900 sm:text-4xl">{title}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-ink-600 sm:text-base">{description}</p>
        </div>
        {actions ? <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center xl:justify-end">{actions}</div> : null}
      </header>
      <div className="mt-5 sm:mt-6">{children}</div>
    </div>
  );
}
