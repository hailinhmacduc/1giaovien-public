"use client";

import { useState } from "react";
import { Menu, Search } from "./ui/icons.js";
import { NotificationBell } from "./notification-bell.js";
import { UserMenu } from "./user-menu.js";
import { RefreshDataButton } from "./refresh-data-button.js";

/**
 * Top app header: mobile nav toggle + large search field + notification bell +
 * user cluster. Sticky, white, subtle bottom border.
 */
export function Header({
  userName,
  userEmail,
  userAvatarUrl = null,
  onToggleNav,
  notificationsEnabled = true,
  preschoolSearch = false,
}: {
  userName: string;
  userEmail: string;
  userAvatarUrl?: string | null;
  onToggleNav: () => void;
  /** Tắt ở bản demo: không có phiên đăng nhập nên chuông không có gì để đọc. */
  notificationsEnabled?: boolean;
  preschoolSearch?: boolean;
}) {
  // Search is visual-only for now; keep it controlled so it behaves like a field.
  const [query, setQuery] = useState("");

  return (
    <header className="app-shell-header sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-canvas-300 bg-canvas-50 px-4 md:px-6">
      <button
        type="button"
        onClick={onToggleNav}
        aria-label="Mở điều hướng"
        className="flex h-10 w-10 items-center justify-center rounded-lg text-ink-500 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 lg:hidden"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>

      <div className="relative flex-1 md:max-w-xl">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-500"
          aria-hidden="true"
        />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (preschoolSearch && event.key === "Enter") window.location.assign(`/preschool/plans?q=${encodeURIComponent(query.trim().slice(0, 100))}`); }}
          placeholder={preschoolSearch ? "Tìm kế hoạch Mầm non…" : "Tìm kiếm giáo án, bài dạy, học liệu…"}
          aria-label="Tìm kiếm"
          className="h-11 w-full rounded-full border border-canvas-300 bg-canvas-100 pl-11 pr-4 text-sm text-ink-900 placeholder:text-ink-500 outline-none transition focus:border-brand-500 focus:bg-canvas-50 focus-visible:ring-2 focus-visible:ring-brand-100"
        />
      </div>

      <div className="ml-auto flex items-center gap-2 md:gap-4">
        <RefreshDataButton />
        <NotificationBell enabled={notificationsEnabled} />

        <UserMenu name={userName} email={userEmail} avatarUrl={userAvatarUrl} />
      </div>
    </header>
  );
}
