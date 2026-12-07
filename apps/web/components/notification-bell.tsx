"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Check, Loader2 } from "./ui/icons.js";

export type NotificationLevel = "info" | "success" | "warning" | "critical";

export type NotificationItem = {
  id: string;
  title: string;
  body: string;
  level: NotificationLevel;
  linkUrl: string | null;
  linkLabel: string | null;
  pinned: boolean;
  publishedAt: string;
  read: boolean;
};

const LEVEL_LABEL: Record<NotificationLevel, string> = {
  info: "Thông tin",
  success: "Tin vui",
  warning: "Lưu ý",
  critical: "Khẩn",
};

const LEVEL_CLASS: Record<NotificationLevel, string> = {
  info: "bg-brand-50 text-brand-700",
  success: "bg-emerald-50 text-jade-700",
  warning: "bg-gold-50 text-gold-800",
  critical: "bg-red-50 text-red-700",
};

const RELATIVE = new Intl.RelativeTimeFormat("vi", { numeric: "auto" });
const ABSOLUTE = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeZone: "Asia/Ho_Chi_Minh" });

/** "3 giờ trước" khi còn gần, ngày tháng khi đã cũ hơn một tuần. */
export function announcementTimeLabel(iso: string, nowMs: number = Date.now()): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return "";
  const diffSeconds = Math.round((timestamp - nowMs) / 1000);
  const absolute = Math.abs(diffSeconds);
  if (absolute < 60) return "Vừa xong";
  if (absolute < 3600) return RELATIVE.format(Math.round(diffSeconds / 60), "minute");
  if (absolute < 86_400) return RELATIVE.format(Math.round(diffSeconds / 3600), "hour");
  if (absolute < 604_800) return RELATIVE.format(Math.round(diffSeconds / 86_400), "day");
  return ABSOLUTE.format(new Date(timestamp));
}

/** Badge chỉ đếm tới 9 rồi chuyển sang "9+" để không phá vỡ hình tròn. */
export function unreadBadgeLabel(count: number): string {
  if (count <= 0) return "";
  return count > 9 ? "9+" : String(count);
}

/**
 * Chuông thông báo trên header: tải danh sách thông báo do Admin đăng, hiện số
 * chưa đọc, và mở bảng danh sách khi bấm. Ở chế độ demo không có phiên đăng
 * nhập nên chuông tắt hẳn thay vì gọi API rồi nhận 401.
 */
export function NotificationBell({ enabled = true }: { enabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!enabled || inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const response = await fetch("/api/notifications", { cache: "no-store", signal });
      if (!response.ok) {
        // 401 chỉ nghĩa là chưa có phiên (demo/đăng xuất) — giữ chuông im lặng.
        setFailed(response.status !== 401);
        return;
      }
      const payload = (await response.json()) as { items?: NotificationItem[]; unreadCount?: number };
      setItems(payload.items ?? []);
      setUnreadCount(payload.unreadCount ?? 0);
      setFailed(false);
    } catch {
      if (!signal?.aborted) setFailed(true);
    } finally {
      inFlight.current = false;
      setLoading(false);
      setLoaded(true);
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void refresh(controller.signal);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    const interval = window.setInterval(() => void refresh(), 120_000);
    return () => {
      controller.abort();
      window.removeEventListener("focus", onFocus);
      window.clearInterval(interval);
    };
  }, [enabled, refresh]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const markRead = useCallback(async (ids?: string[]) => {
    const targets = ids ?? items.filter((item) => !item.read).map((item) => item.id);
    if (targets.length === 0) return;
    // Cập nhật lạc quan: badge phải tắt ngay, còn máy chủ ghi sau.
    setItems((current) => current.map((item) => (targets.includes(item.id) ? { ...item, read: true } : item)));
    setUnreadCount((current) => Math.max(0, current - targets.length));
    try {
      await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: targets }),
      });
    } catch {
      void refresh();
    }
  }, [items, refresh]);

  const markReadRef = useRef(markRead);
  markReadRef.current = markRead;

  // Mở bảng rồi dừng lại một nhịp thì coi như đã đọc — badge tắt như mọi ứng
  // dụng có chuông, nhưng vẫn kịp thấy vệt nền của mục chưa đọc.
  useEffect(() => {
    if (!open || unreadCount === 0) return;
    const timer = window.setTimeout(() => { void markReadRef.current(); }, 1_500);
    return () => window.clearTimeout(timer);
  }, [open, unreadCount]);

  const toggle = () => {
    setOpen((value) => {
      if (!value) void refresh();
      return !value;
    });
  };

  const badge = unreadBadgeLabel(unreadCount);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={toggle}
        aria-label={unreadCount > 0 ? `Thông báo (${unreadCount} chưa đọc)` : "Thông báo"}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="relative flex h-10 w-10 items-center justify-center rounded-full text-ink-500 transition hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {badge ? (
          <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#de4c4c] px-1 text-[10px] font-semibold leading-none text-white">
            {badge}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Thông báo"
          className="absolute right-0 z-40 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-canvas-300 bg-canvas-50 shadow-lg"
        >
          <div className="flex items-center justify-between gap-2 border-b border-canvas-200 px-4 py-3">
            <p className="text-sm font-semibold text-ink-900">Thông báo</p>
            {unreadCount > 0 ? (
              <button
                type="button"
                onClick={() => void markRead()}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-brand-700 transition hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                Đánh dấu đã đọc
              </button>
            ) : null}
          </div>

          <div className="max-h-[26rem] overflow-y-auto">
            {loading && !loaded ? (
              <p className="flex items-center justify-center gap-2 px-4 py-8 text-sm text-ink-500">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Đang tải thông báo…
              </p>
            ) : failed ? (
              <div className="px-4 py-8 text-center">
                <p className="text-sm text-ink-600">Chưa tải được thông báo.</p>
                <button
                  type="button"
                  onClick={() => void refresh()}
                  className="mt-2 text-sm font-semibold text-brand-700 underline-offset-2 hover:underline"
                >
                  Thử lại
                </button>
              </div>
            ) : items.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-ink-500">Chưa có thông báo nào.</p>
            ) : (
              <ul className="divide-y divide-canvas-200">
                {items.map((item) => (
                  <li key={item.id}>
                    <article
                      className={`px-4 py-3 transition ${item.read ? "" : "bg-brand-50"}`}
                    >
                      <div className="flex items-center gap-2">
                        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${LEVEL_CLASS[item.level]}`}>
                          {LEVEL_LABEL[item.level]}
                        </span>
                        {item.pinned ? (
                          <span className="inline-flex items-center rounded-full bg-canvas-100 px-2 py-0.5 text-[11px] font-semibold text-ink-600">
                            Ghim
                          </span>
                        ) : null}
                        <span className="ml-auto text-[11px] text-ink-500">{announcementTimeLabel(item.publishedAt)}</span>
                        {item.read ? null : <span aria-label="Chưa đọc" className="h-2 w-2 shrink-0 rounded-full bg-[#de4c4c]" />}
                      </div>
                      <h3 className="mt-1.5 text-sm font-semibold leading-5 text-ink-900">{item.title}</h3>
                      <p className="mt-1 whitespace-pre-line text-sm leading-5 text-ink-600">{item.body}</p>
                      {item.linkUrl ? (
                        <a
                          href={item.linkUrl}
                          {...(item.linkUrl.startsWith("/") ? {} : { target: "_blank", rel: "noopener noreferrer" })}
                          onClick={() => setOpen(false)}
                          className="mt-2 inline-block text-sm font-semibold text-brand-700 underline-offset-2 hover:underline"
                        >
                          {item.linkLabel ?? "Xem chi tiết"}
                        </a>
                      ) : null}
                    </article>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
