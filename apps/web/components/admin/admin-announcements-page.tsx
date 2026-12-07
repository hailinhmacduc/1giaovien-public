"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Check, Eye, Loader2, Pencil, Plus, Trash2, X } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { AdminSurfaceFrame } from "./admin-surface-frame.js";
import type {
  AdminAnnouncement,
  AdminAnnouncementList,
  AnnouncementLevel,
  AnnouncementStatus,
} from "../../lib/announcements/announcement-service.js";

const LEVEL_LABEL: Record<AnnouncementLevel, string> = {
  info: "Thông tin",
  success: "Tin vui",
  warning: "Lưu ý",
  critical: "Khẩn",
};

const LEVEL_CLASS: Record<AnnouncementLevel, string> = {
  info: "bg-brand-50 text-brand-700",
  success: "bg-emerald-50 text-jade-700",
  warning: "bg-gold-50 text-gold-800",
  critical: "bg-red-50 text-red-700",
};

const STATUS_LABEL: Record<AnnouncementStatus, string> = {
  draft: "Bản nháp",
  published: "Đã đăng",
  archived: "Đã gỡ",
};

const DATE_TIME = new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Ho_Chi_Minh",
});

type FormState = {
  title: string;
  body: string;
  level: AnnouncementLevel;
  linkUrl: string;
  linkLabel: string;
  pinned: boolean;
  publishAt: string;
  expiresAt: string;
};

const EMPTY_FORM: FormState = {
  title: "",
  body: "",
  level: "info",
  linkUrl: "",
  linkLabel: "",
  pinned: false,
  publishAt: "",
  expiresAt: "",
};

/** ISO (UTC) -> giá trị cho <input type="datetime-local">, theo giờ máy admin. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return "";
  const local = new Date(timestamp - new Date(timestamp).getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** Giá trị <input type="datetime-local"> (giờ máy) -> ISO UTC gửi lên API. */
export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? null : new Date(timestamp).toISOString();
}

export function announcementStateLabel(item: AdminAnnouncement, nowMs: number = Date.now()): string {
  if (item.status === "draft") return "Chưa đăng";
  if (item.status === "archived") return "Đã gỡ khỏi chuông";
  if (item.publishAt && Date.parse(item.publishAt) > nowMs) return `Chờ tới ${DATE_TIME.format(new Date(item.publishAt))}`;
  if (item.expiresAt && Date.parse(item.expiresAt) <= nowMs) return "Đã hết hạn";
  if (item.expiresAt) return `Đang hiển thị · hết hạn ${DATE_TIME.format(new Date(item.expiresAt))}`;
  return "Đang hiển thị";
}

export function errorLabel(code: unknown, status?: number): string {
  if (code === "invalid_input") return "Thông tin chưa hợp lệ. Kiểm tra tiêu đề, nội dung, liên kết và mốc thời gian.";
  if (code === "not_found") return "Thông báo không còn tồn tại.";
  if (code === "forbidden") return "Tài khoản không có quyền quản lý thông báo.";
  if (code === "unauthorized") return "Phiên đăng nhập đã hết hạn.";
  // 404 mà không kèm mã lỗi JSON nghĩa là route không tồn tại trên máy chủ —
  // gần như luôn là bản triển khai đang chạy cũ hơn trang đang mở.
  if (status === 404) return "Máy chủ chưa có API thông báo — bản triển khai đang chạy cũ hơn trang này. Tải lại trang sau khi deploy xong.";
  if (status !== undefined && status >= 500) return "Máy chủ đang lỗi. Thử lại sau ít phút.";
  return "Không thực hiện được. Vui lòng thử lại.";
}

/**
 * Bề mặt soạn thông báo toàn hệ thống. Mỗi thông báo đăng ở đây xuất hiện ngay
 * trên chuông của mọi giáo viên đang đăng nhập.
 */
export function AdminAnnouncementsPage({ initial }: { initial: AdminAnnouncementList }): JSX.Element {
  const [items, setItems] = useState(initial.items);
  const [statusFilter, setStatusFilter] = useState<AnnouncementStatus | "all">("all");
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const reload = useCallback(async (status: AnnouncementStatus | "all") => {
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/announcements?status=${status}&pageSize=50`, { cache: "no-store" });
      if (!response.ok) throw new Error("read_failed");
      const payload = (await response.json()) as AdminAnnouncementList;
      setItems(payload.items ?? []);
      setError(null);
    } catch {
      setError("Không tải được danh sách thông báo.");
    } finally {
      setBusy(false);
    }
  }, []);

  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    void reload(statusFilter);
  }, [statusFilter, reload]);

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setError(null);
  }

  function startEditing(item: AdminAnnouncement) {
    setEditingId(item.id);
    setForm({
      title: item.title,
      body: item.body,
      level: item.level,
      linkUrl: item.linkUrl ?? "",
      linkLabel: item.linkLabel ?? "",
      pinned: item.pinned,
      publishAt: toLocalInput(item.publishAt),
      expiresAt: toLocalInput(item.expiresAt),
    });
    setNotice(null);
    setError(null);
    titleRef.current?.focus();
    titleRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function payloadFrom(form: FormState, status: AnnouncementStatus) {
    return {
      title: form.title,
      body: form.body,
      level: form.level,
      linkUrl: form.linkUrl.trim() === "" ? null : form.linkUrl.trim(),
      linkLabel: form.linkLabel.trim() === "" ? null : form.linkLabel.trim(),
      pinned: form.pinned,
      status,
      publishAt: fromLocalInput(form.publishAt),
      expiresAt: fromLocalInput(form.expiresAt),
    };
  }

  async function submit(status: AnnouncementStatus) {
    if (form.title.trim() === "" || form.body.trim() === "") {
      setError("Tiêu đề và nội dung không được để trống.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const editing = editingId !== null;
      const response = await fetch(editing ? `/api/admin/announcements/${editingId}` : "/api/admin/announcements", {
        method: editing ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payloadFrom(form, status)),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
        setError(errorLabel(payload.error, response.status));
        return;
      }
      resetForm();
      setNotice(
        status === "published"
          ? "Đã đăng. Giáo viên sẽ thấy thông báo trên chuông."
          : status === "archived"
            ? "Đã gỡ khỏi chuông."
            : "Đã lưu bản nháp.",
      );
      await reload(statusFilter);
    } catch {
      setError("Không kết nối được máy chủ.");
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(item: AdminAnnouncement, status: AnnouncementStatus) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/announcements/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
        setError(errorLabel(payload.error, response.status));
        return;
      }
      setNotice(status === "published" ? "Đã đăng thông báo." : "Đã gỡ thông báo khỏi chuông.");
      await reload(statusFilter);
    } catch {
      setError("Không kết nối được máy chủ.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: AdminAnnouncement) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/announcements/${item.id}`, { method: "DELETE" });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
        setError(errorLabel(payload.error, response.status));
        return;
      }
      setConfirmingDelete(null);
      if (editingId === item.id) resetForm();
      setNotice("Đã xoá thông báo.");
      await reload(statusFilter);
    } catch {
      setError("Không kết nối được máy chủ.");
    } finally {
      setBusy(false);
    }
  }

  const liveCount = items.filter((item) => item.live).length;

  return (
    <AdminSurfaceFrame
      activeItem="announcements"
      title="Thông báo"
      description="Soạn thông báo cho toàn hệ thống. Bản đã đăng xuất hiện ngay trên chuông thông báo của mọi giáo viên."
      actions={(
        <label className="text-sm font-medium text-ink-700">
          <span className="sr-only">Lọc theo trạng thái</span>
          <select
            aria-label="Lọc theo trạng thái"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as AnnouncementStatus | "all")}
            className="w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500 sm:w-auto"
          >
            <option value="all">Mọi trạng thái</option>
            <option value="published">Đã đăng</option>
            <option value="draft">Bản nháp</option>
            <option value="archived">Đã gỡ</option>
          </select>
        </label>
      )}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <p className="text-sm text-ink-500">Đang hiển thị</p>
          <p className="mt-1 text-2xl font-semibold text-ink-900">{liveCount.toLocaleString("vi-VN")}</p>
          <p className="mt-1 text-xs font-semibold text-ink-500">Giáo viên thấy trên chuông ngay lúc này</p>
        </Card>
        <Card>
          <p className="text-sm text-ink-500">Bản nháp</p>
          <p className="mt-1 text-2xl font-semibold text-ink-900">{items.filter((item) => item.status === "draft").length.toLocaleString("vi-VN")}</p>
          <p className="mt-1 text-xs font-semibold text-ink-500">Chưa gửi tới ai</p>
        </Card>
        <Card>
          <p className="text-sm text-ink-500">Tổng thông báo</p>
          <p className="mt-1 text-2xl font-semibold text-ink-900">{items.length.toLocaleString("vi-VN")}</p>
          <p className="mt-1 text-xs font-semibold text-ink-500">Trong bộ lọc hiện tại</p>
        </Card>
      </div>

      <Card className="mt-6" aria-labelledby="announcement-composer-title">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Soạn thông báo</p>
            <h2 id="announcement-composer-title" className="mt-1 text-lg font-semibold text-ink-900">
              {editingId ? "Sửa thông báo" : "Thông báo mới"}
            </h2>
          </div>
          {editingId ? (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-semibold text-ink-600 transition hover:bg-canvas-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              Huỷ sửa
            </button>
          ) : null}
        </div>

        <div className="mt-5 grid gap-4">
          <label className="grid gap-1.5 text-sm font-medium text-ink-700">
            Tiêu đề
            <input
              ref={titleRef}
              type="text"
              value={form.title}
              maxLength={160}
              onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
              placeholder="Ví dụ: Bảo trì hệ thống tối thứ Bảy"
              className="rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500"
            />
          </label>

          <label className="grid gap-1.5 text-sm font-medium text-ink-700">
            Nội dung
            <textarea
              value={form.body}
              rows={5}
              maxLength={4000}
              onChange={(event) => setForm((current) => ({ ...current, body: event.target.value }))}
              placeholder="Viết ngắn gọn điều giáo viên cần biết và cần làm."
              className="rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm leading-6 text-ink-900 outline-none focus:border-brand-500"
            />
            <span className="text-xs font-normal text-ink-500">{form.body.length}/4000 ký tự</span>
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm font-medium text-ink-700">
              Mức độ
              <select
                value={form.level}
                onChange={(event) => setForm((current) => ({ ...current, level: event.target.value as AnnouncementLevel }))}
                className="rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
              >
                <option value="info">Thông tin</option>
                <option value="success">Tin vui</option>
                <option value="warning">Lưu ý</option>
                <option value="critical">Khẩn</option>
              </select>
            </label>
            <label className="flex items-center gap-2.5 self-end rounded-xl border border-soft bg-canvas-50 px-3 py-3 text-sm font-medium text-ink-700">
              <input
                type="checkbox"
                checked={form.pinned}
                onChange={(event) => setForm((current) => ({ ...current, pinned: event.target.checked }))}
                className="h-4 w-4 rounded border-canvas-300 text-brand-600 focus:ring-brand-500"
              />
              Ghim lên đầu chuông
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm font-medium text-ink-700">
              Liên kết đính kèm (không bắt buộc)
              <input
                type="text"
                value={form.linkUrl}
                maxLength={500}
                onChange={(event) => setForm((current) => ({ ...current, linkUrl: event.target.value }))}
                placeholder="/lessons hoặc https://…"
                className="rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500"
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium text-ink-700">
              Chữ trên liên kết
              <input
                type="text"
                value={form.linkLabel}
                maxLength={80}
                onChange={(event) => setForm((current) => ({ ...current, linkLabel: event.target.value }))}
                placeholder="Xem chi tiết"
                className="rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500"
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm font-medium text-ink-700">
              Hẹn giờ đăng (để trống = đăng ngay)
              <input
                type="datetime-local"
                value={form.publishAt}
                onChange={(event) => setForm((current) => ({ ...current, publishAt: event.target.value }))}
                className="rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500"
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium text-ink-700">
              Tự ẩn sau (để trống = hiển thị mãi)
              <input
                type="datetime-local"
                value={form.expiresAt}
                onChange={(event) => setForm((current) => ({ ...current, expiresAt: event.target.value }))}
                className="rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500"
              />
            </label>
          </div>

          {error ? <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p> : null}
          {notice ? <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-medium text-jade-700">{notice}</p> : null}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit("published")}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-300 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Bell className="h-4 w-4" aria-hidden="true" />}
              {form.publishAt ? "Đăng theo lịch" : "Đăng ngay cho mọi người"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit("draft")}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-soft bg-canvas-50 px-4 py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Lưu bản nháp
            </button>
          </div>
        </div>
      </Card>

      <Card className="mt-6 min-w-0" aria-labelledby="announcement-list-title">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Đã soạn</p>
            <h2 id="announcement-list-title" className="mt-1 text-lg font-semibold text-ink-900">Danh sách thông báo</h2>
          </div>
          <span className="text-sm text-ink-500" aria-busy={busy}>{busy ? "Đang tải…" : `${items.length} mục`}</span>
        </div>

        {items.length === 0 ? (
          <div className="mt-5 rounded-xl border border-dashed border-soft px-5 py-10 text-center">
            <p className="font-semibold text-ink-900">Chưa có thông báo nào</p>
            <p className="mt-1 text-sm text-ink-500">Soạn thông báo đầu tiên ở khung phía trên.</p>
          </div>
        ) : (
          <ul className="mt-5 space-y-3">
            {items.map((item) => (
              <li key={item.id} className="rounded-xl border border-canvas-200 bg-canvas-50 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${LEVEL_CLASS[item.level]}`}>
                    {LEVEL_LABEL[item.level]}
                  </span>
                  <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${item.live ? "bg-emerald-50 text-jade-700" : "bg-canvas-200 text-ink-700"}`}>
                    {STATUS_LABEL[item.status]}
                  </span>
                  {item.pinned ? (
                    <span className="inline-flex items-center rounded-full bg-canvas-100 px-2.5 py-1 text-xs font-semibold text-ink-600">Ghim</span>
                  ) : null}
                  <span className="ml-auto text-xs text-ink-500">{announcementStateLabel(item)}</span>
                </div>

                <h3 className="mt-2 text-sm font-semibold text-ink-900">{item.title}</h3>
                <p className="mt-1 whitespace-pre-line text-sm leading-5 text-ink-600">{item.body}</p>
                {item.linkUrl ? (
                  <p className="mt-1.5 text-xs text-ink-500">Liên kết: {item.linkLabel ? `${item.linkLabel} → ` : ""}{item.linkUrl}</p>
                ) : null}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => startEditing(item)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-soft px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-canvas-100 disabled:opacity-60"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Sửa
                  </button>
                  {item.status === "published" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void changeStatus(item, "archived")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-soft px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-canvas-100 disabled:opacity-60"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      Gỡ khỏi chuông
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void changeStatus(item, "published")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-60"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Đăng cho mọi người
                    </button>
                  )}

                  {confirmingDelete === item.id ? (
                    <span className="inline-flex items-center gap-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700">
                      Xoá vĩnh viễn?
                      <button type="button" disabled={busy} onClick={() => void remove(item)} className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2 py-1 text-white disabled:opacity-60">
                        <Check className="h-3 w-3" aria-hidden="true" />
                        Xoá
                      </button>
                      <button type="button" onClick={() => setConfirmingDelete(null)} className="rounded-md px-2 py-1 text-red-700">Huỷ</button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmingDelete(item.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-soft px-2.5 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Xoá
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </AdminSurfaceFrame>
  );
}
