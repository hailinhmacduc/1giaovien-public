"use client";

import { IntentNavigationLink } from "../intent-navigation-link.js";
import React, { useEffect, useRef } from "react";
import { createAdminIntentWarmup } from "../../lib/client-data/admin-intent-warmup.js";
import {
  Activity,
  Bell,
  Gift,
  LayoutDashboard,
  Library,
  MessageSquare,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  Users,
  type LucideIcon,
} from "../ui/icons.js";

const ADMIN_NAV_ITEMS: Array<{
  label: string;
  icon: LucideIcon;
  href: string;
  id: "overview" | "users" | "announcements" | "zalo" | "activity" | "tracking" | "promotion" | "security" | "store" | "settings";
}> = [
  { id: "overview", label: "Tổng quan", icon: LayoutDashboard, href: "/admin" },
  { id: "users", label: "Tài khoản", icon: Users, href: "/admin/accounts" },
  { id: "announcements", label: "Thông báo", icon: Bell, href: "/admin/announcements" },
  { id: "zalo", label: "Kết nối Zalo", icon: MessageSquare, href: "/admin/zalo" },
  { id: "activity", label: "Traffic & hiệu suất", icon: Activity, href: "/admin/traffic" },
  { id: "tracking", label: "Mã theo dõi", icon: TrendingUp, href: "/admin/acquisition/settings" },
  { id: "promotion", label: "Khuyến mãi & mã kích hoạt", icon: Gift, href: "/admin/promotion-preview" },
  { id: "security", label: "Nội dung & SGK", icon: ShieldCheck, href: "/admin/content" },
  { id: "store", label: "Kho tiện ích & dịch vụ", icon: Library, href: "/admin/store" },
  { id: "settings", label: "Nhật ký hệ thống", icon: SlidersHorizontal, href: "/admin/activity" },
];

export type AdminRailItem = "overview" | "users" | "announcements" | "zalo" | "activity" | "tracking" | "promotion" | "security" | "store" | "settings";

export function activeAdminRailItem(pathname: string | null | undefined): AdminRailItem {
  if (!pathname) return "overview";
  const match = ADMIN_NAV_ITEMS
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .sort((left, right) => right.href.length - left.href.length)[0];
  return match?.id ?? "overview";
}

export function AdminRail({ activeItem = "overview" }: { activeItem?: AdminRailItem }): JSX.Element {
  const warmup = useRef<ReturnType<typeof createAdminIntentWarmup> | null>(null);
  useEffect(() => {
    const controller = createAdminIntentWarmup();
    warmup.current = controller;
    return () => { controller.dispose(); warmup.current = null; };
  }, []);
  return (
    <aside className="w-full min-w-0 rounded-2xl border border-gold-200 bg-canvas-50 p-3 shadow-card sm:p-4 lg:w-60" aria-label="Điều hướng Admin Console">
      <div className="border-b border-gold-100 px-2 pb-3 sm:pb-4">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-gold-700">1giaovien</p>
        <p className="mt-1 text-base font-semibold text-ink-900 sm:text-lg">Admin Console</p>
      </div>
      <nav className="mt-3 overflow-x-auto pb-1 sm:mt-4 lg:overflow-visible lg:pb-0" aria-label="Admin Console">
        <ul className="flex min-w-max gap-2 lg:block lg:min-w-0 lg:space-y-1">
          {ADMIN_NAV_ITEMS.map(({ href, icon: Icon, id, label }) => {
            const active = id === activeItem;

            return (
              <li key={id}>
                <IntentNavigationLink
                  href={href}
                  active={active}
                  prefetch={false}
                  onPointerEnter={(event) => { if (event.pointerType !== "touch") warmup.current?.request(href); }}
                  onPointerLeave={() => warmup.current?.cancel(href)}
                  onFocus={() => warmup.current?.request(href)}
                  onBlur={() => warmup.current?.cancel(href)}
                  onTouchStart={() => warmup.current?.request(href, true)}
                  data-prefetch-disabled="true"
                  aria-current={active ? "page" : undefined}
                  className={`relative flex whitespace-nowrap items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-brand-500 motion-reduce:transition-none sm:gap-3 lg:w-full ${active ? "bg-brand-50 text-brand-700 hover:bg-brand-100" : "text-ink-600 hover:bg-canvas-100 hover:text-ink-900"}`}
                >
                  <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </IntentNavigationLink>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
