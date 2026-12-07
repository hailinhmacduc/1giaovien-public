"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import React, { Suspense, type ReactNode } from "react";
import { NavigationProgress } from "../navigation-progress.js";
import { ArrowLeft, RefreshCw, ShieldCheck } from "../ui/icons.js";
import { DongSonDrum, Lotus } from "../ui/culture.js";
import { activeAdminRailItem, AdminRail } from "./admin-rail.js";

/** Persistent protected chrome for Admin routes; login remains standalone. */
export function AdminStandaloneShell({ children }: { children: ReactNode }): JSX.Element {
  const pathname = usePathname();

  if (pathname === "/admin/login") return <>{children}</>;

  return (
    <div className="min-h-screen overflow-x-clip bg-canvas-100 text-ink-900">
      <Suspense fallback={null}><NavigationProgress /></Suspense>
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-canvas-300 bg-canvas-50/95 px-3 backdrop-blur sm:px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <Link
            href="/admin"
            prefetch={false}
            aria-label="Admin Console — Tổng quan"
            className="flex shrink-0 items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <Image src="/logo-1giaovien.png" alt="1giaovien" width={1122} height={325} priority className="h-7 w-auto sm:h-8" />
          </Link>
          <span aria-hidden="true" className="hidden h-7 w-px bg-canvas-300 sm:block" />
          <span className="hidden text-xs font-bold uppercase tracking-[0.16em] text-brand-700 sm:inline">Admin Console</span>
        </div>

        <div className="flex items-center gap-2 sm:gap-4">
          <button
            type="button"
            onClick={() => window.location.reload()}
            aria-label="Tải lại trang"
            title="Tải lại trang"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-semibold text-ink-600 transition hover:bg-canvas-100 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 motion-reduce:transition-none"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Tải lại</span>
          </button>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-jade-200 bg-jade-50 px-2 py-1 text-[11px] font-semibold text-jade-700 sm:px-2.5 sm:text-xs">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Khu vực quản trị
          </span>
          <Link
            href="/dashboard"
            prefetch={false}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-semibold text-ink-600 transition hover:bg-canvas-100 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 motion-reduce:transition-none"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Về phần mềm</span>
          </Link>
        </div>
      </header>

      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <DongSonDrum className="absolute -right-36 top-16 h-[30rem] w-[30rem] text-[rgba(201,133,39,0.08)]" />
        <Lotus className="absolute -left-32 bottom-[-5rem] h-[24rem] w-auto text-[rgba(201,133,39,0.07)]" />
      </div>

      <main className="relative z-10 mx-auto w-full max-w-[1680px] px-3 py-4 sm:px-4 sm:py-6 md:px-6 lg:py-8">
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6 lg:flex-row lg:items-start">
          <div className="shrink-0 lg:sticky lg:top-6">
            <AdminRail activeItem={activeAdminRailItem(pathname)} />
          </div>
          <div className="min-w-0 flex-1">{children}</div>
        </div>
      </main>
    </div>
  );
}
