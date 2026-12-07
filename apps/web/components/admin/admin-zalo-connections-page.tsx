"use client";

import React, { useState } from "react";
import { Check, Loader2, Trash2 } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { AdminSurfaceFrame } from "./admin-surface-frame.js";
import type { AdminZaloConnection } from "../../lib/admin/zalo-connections-service.js";

const DATE_TIME = new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Ho_Chi_Minh",
});

const DATE_ONLY = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Asia/Ho_Chi_Minh",
});

export function formatLinkedAt(iso: string): string {
  const timestamp = Date.parse(iso);
  return Number.isNaN(timestamp) ? "—" : DATE_TIME.format(new Date(timestamp));
}

/**
 * `last_digest_sent_on` là một `date` thuần ("2026-09-10"), không mang múi giờ.
 * Ghép thêm "T00:00:00Z" để `Date` không diễn giải nó theo giờ máy admin và
 * lùi mất một ngày.
 */
export function formatLastDigest(day: string | null): string {
  if (!day) return "Chưa gửi lần nào";
  const timestamp = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(timestamp) ? "—" : DATE_ONLY.format(new Date(timestamp));
}

export function unlinkErrorLabel(code: unknown, status?: number): string {
  if (code === "not_found") return "Tài khoản này không còn kết nối nào — có thể vừa được ngắt ở nơi khác.";
  if (code === "invalid_input") return "Mã tài khoản không hợp lệ.";
  if (code === "forbidden") return "Tài khoản không có quyền quản lý kết nối Zalo.";
  if (code === "unauthorized") return "Phiên đăng nhập đã hết hạn.";
  if (status === 404) return "Máy chủ chưa có API kết nối Zalo — bản triển khai đang chạy cũ hơn trang này. Tải lại trang sau khi deploy xong.";
  if (status !== undefined && status >= 500) return "Máy chủ đang lỗi. Thử lại sau ít phút.";
  return "Không ngắt được kết nối. Vui lòng thử lại.";
}

/**
 * Danh sách tài khoản đang nhận lịch dạy qua bot Zalo, và nút ngắt từng kết
 * nối. Dùng để dọn các tài khoản đã thử bot.
 *
 * Ngắt kết nối KHÔNG xoá tài khoản người dùng và KHÔNG xoá giờ nhận tin đã
 * chọn — chỉ gỡ đúng kênh gửi.
 */
export function AdminZaloConnectionsPage({ initial }: { initial: AdminZaloConnection[] }): JSX.Element {
  const [connections, setConnections] = useState(initial);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function unlink(connection: AdminZaloConnection) {
    setBusyId(connection.ownerUserId);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/zalo-connections/${connection.ownerUserId}`, { method: "DELETE" });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
        setError(unlinkErrorLabel(payload.error, response.status));
        return;
      }
      // Chỉ bỏ hàng SAU khi máy chủ đã xác nhận. Bỏ trước rồi khôi phục khi lỗi
      // là cách chắc chắn để bảng nói một đằng còn cơ sở dữ liệu một nẻo.
      setConnections((current) => current.filter((item) => item.ownerUserId !== connection.ownerUserId));
      setConfirmingId(null);
      setNotice(`Đã ngắt kết nối Zalo của ${connection.email || "tài khoản này"}.`);
    } catch {
      setError("Không kết nối được máy chủ.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <AdminSurfaceFrame
      activeItem="zalo"
      title="Kết nối Zalo"
      description="Những tài khoản đang nhận lịch dạy hằng ngày qua bot Zalo. Ngắt kết nối chỉ gỡ kênh gửi tin, không xoá tài khoản."
    >
      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-ink-900">Đang kết nối</h2>
          <p className="text-sm text-ink-500">{connections.length.toLocaleString("vi-VN")} tài khoản</p>
        </div>

        {error ? (
          <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>
        ) : null}
        {notice ? (
          <p role="status" className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-jade-700">{notice}</p>
        ) : null}

        {connections.length === 0 ? (
          <div className="mt-5 rounded-xl border border-dashed border-soft px-5 py-10 text-center">
            <p className="font-semibold text-ink-900">Chưa có tài khoản nào kết nối Zalo.</p>
            <p className="mt-1 text-sm text-ink-500">Giáo viên lấy mã trong màn Thời khoá biểu rồi nhắn mã đó cho bot để kết nối.</p>
          </div>
        ) : (
          <div className="mt-5 overflow-x-auto">
            <table className="min-w-[860px] w-full text-left text-sm">
              <thead className="border-b border-canvas-200 text-xs uppercase tracking-wide text-ink-500">
                <tr>
                  <th className="px-3 py-3 font-semibold">Tài khoản</th>
                  <th className="px-3 py-3 font-semibold">Cuộc trò chuyện</th>
                  <th className="px-3 py-3 font-semibold">Kết nối lúc</th>
                  <th className="px-3 py-3 font-semibold">Bản tin</th>
                  <th className="px-3 py-3 font-semibold">Gửi lần cuối</th>
                  <th className="px-3 py-3 text-right font-semibold">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-canvas-200">
                {connections.map((connection) => (
                  <tr key={connection.ownerUserId}>
                    <td className="px-3 py-3 font-semibold text-ink-900">{connection.email || "(không có email)"}</td>
                    <td className="px-3 py-3 font-mono text-xs text-ink-500">{connection.chatIdMasked}</td>
                    <td className="px-3 py-3 text-ink-700">{formatLinkedAt(connection.linkedAt)}</td>
                    <td className="px-3 py-3">
                      <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${connection.digestEnabled ? "bg-emerald-50 text-jade-700" : "bg-canvas-200 text-ink-700"}`}>
                        {connection.digestEnabled ? `Bật · ${connection.digestSendAt}` : "Tắt"}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-ink-500">{formatLastDigest(connection.lastDigestSentOn)}</td>
                    <td className="px-3 py-3 text-right">
                      {confirmingId === connection.ownerUserId ? (
                        <span className="inline-flex items-center gap-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700">
                          Ngắt kết nối? Giáo viên phải lấy mã mới để nối lại.
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void unlink(connection)}
                            className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2 py-1 text-white disabled:opacity-60"
                          >
                            {busyId === connection.ownerUserId ? (
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            ) : (
                              <Check className="h-3 w-3" aria-hidden="true" />
                            )}
                            Ngắt
                          </button>
                          <button type="button" disabled={busyId !== null} onClick={() => setConfirmingId(null)} className="rounded-md px-2 py-1 text-red-700 disabled:opacity-60">Huỷ</button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => { setConfirmingId(connection.ownerUserId); setError(null); setNotice(null); }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-soft px-2.5 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Ngắt kết nối
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </AdminSurfaceFrame>
  );
}
