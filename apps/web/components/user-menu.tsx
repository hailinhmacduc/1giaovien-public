"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, LogOut, Settings } from "./ui/icons.js";
import { createBrowserSupabase } from "../lib/supabase/client.js";

/** Two-letter initials from a display name, falling back to the email local part. */
function initialsFrom(name: string, email: string): string {
  const source = name.trim() || email.split("@")[0] || "";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return (parts[0] ?? "").slice(0, 2).toUpperCase() || "?";
  const first = parts[parts.length - 2] ?? "";
  const last = parts[parts.length - 1] ?? "";
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase() || "?";
}

/** The teacher's photo when they have uploaded one, their initials otherwise. */
function Avatar({ avatarUrl, initials, className }: { avatarUrl: string | null; initials: string; className: string }) {
  if (avatarUrl) return <img src={avatarUrl} alt="" aria-hidden="true" className={`${className} object-cover`} />;
  return <span className={`${className} flex items-center justify-center bg-brand-100 text-sm font-semibold text-brand-600`}>{initials}</span>;
}

/**
 * Header user cluster: round avatar (uploaded photo, else initials) + display
 * name + role, opening a small menu that keeps the existing sign-out
 * affordance available.
 */
export function UserMenu({ name, email, avatarUrl = null }: { name: string; email: string; avatarUrl?: string | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const displayName = name.trim() || email || "Người dùng";
  const initials = initialsFrom(name, email);


  useEffect(() => {
    if (!open) return;
    function onClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  async function handleSignOut() {
    setLoading(true);
    queryClient.clear();
    const supabase = createBrowserSupabase();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 transition hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <Avatar avatarUrl={avatarUrl} initials={initials} className="h-9 w-9 shrink-0 rounded-full" />
        <span className="hidden text-left sm:block">
          <span className="block text-sm font-semibold leading-tight text-ink-900">{displayName}</span>
          <span className="block text-xs leading-tight text-ink-500">Giáo viên</span>
        </span>
        <ChevronDown className="hidden h-4 w-4 text-ink-500 sm:block" aria-hidden="true" />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-2 w-52 overflow-hidden rounded-xl border border-canvas-300 bg-canvas-50 py-1 shadow-lg"
        >
          <Link
            href="/settings"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 border-b border-canvas-200 px-3 py-2 transition hover:bg-canvas-100 focus-visible:outline-none focus-visible:bg-canvas-100"
            title="Vào cài đặt tài khoản"
          >
            <Avatar avatarUrl={avatarUrl} initials={initials} className="h-9 w-9 shrink-0 rounded-full" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-ink-900">{displayName}</span>
              <span className="block truncate text-xs text-ink-500">{email}</span>
            </span>
          </Link>
          <Link
            href="/settings"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-700 transition hover:bg-canvas-100"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
            Cài đặt tài khoản
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={handleSignOut}
            disabled={loading}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-700 transition hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Đăng xuất
          </button>
        </div>
      ) : null}
    </div>
  );
}
