import React from "react";
import { RefreshCw } from "../ui/icons.js";
import { GoogleMark, ZaloMark } from "../ui/brand-icons.js";

/**
 * Hai hàng, cả hai đều sống: Google Calendar (đường dẫn đăng ký) và Zalo (bản
 * tin lịch dạy hằng ngày). Mỗi hàng là một nút mở hộp thoại riêng và mang
 * trạng thái kết nối riêng.
 *
 * Mockup gốc còn hàng thứ ba "Thông báo tiết học" (nhắc trước từng tiết) đứng ở
 * trạng thái "Sắp có". Chủ dự án đã quyết BỎ HẲN chức năng đó, nên hàng ấy biến
 * mất luôn thay vì nằm chờ: một mục "Sắp có" không bao giờ tới chỉ làm người
 * dùng chờ một thứ sẽ không đến.
 */
export function SyncCard({
  connected, zaloConnected, onOpenCalendarSync, onOpenZalo,
}: {
  /**
   * Whether the teacher has an active feed token — a plain boolean, not the
   * token or URL itself (see queries.ts's `hasActiveFeedToken`): this card
   * only needs to know, never the secret, and seeding it from the server
   * means the pill is right on first paint, before the dialog ever fetches.
   */
  connected: boolean;
  /** Same shape, same reasoning, for Zalo: a boolean, never the `chat_id`. */
  zaloConnected: boolean;
  onOpenCalendarSync: () => void;
  onOpenZalo: () => void;
}) {
  return (
    <section className="rounded-2xl border border-soft bg-white p-4 shadow-card">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
        <RefreshCw className="h-4 w-4 text-brand-600" aria-hidden="true" /> Đồng bộ &amp; Thông báo
      </h2>
      <ul className="mt-3 space-y-3">
        <li>
          <button
            type="button"
            onClick={onOpenCalendarSync}
            className="flex w-full items-center gap-3 rounded-lg text-left transition hover:bg-canvas-100"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white ring-1 ring-inset ring-soft">
              <GoogleMark className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-ink-900">Đồng bộ với Google Calendar</span>
              <span className="block truncate text-xs text-ink-500">Đường dẫn đăng ký, dán vào Lịch của bạn</span>
            </span>
            {/* "Đã bật", KHÔNG phải "Đã kết nối". Ở đây không có tài khoản
                Google nào được nối: đây là một đường dẫn đăng ký (ICS) mà giáo
                viên tự dán vào ứng dụng Lịch. Chữ "Đã kết nối" khiến người dùng
                tưởng đã cấp quyền cho Google rồi đi tìm chỗ huỷ quyền — đã xảy
                ra thật với chủ dự án. */}
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                connected ? "bg-jade-50 text-jade-700" : "bg-brand-50 text-brand-700"
              }`}
            >
              {connected ? "Đã bật" : "Bật"}
            </span>
          </button>
        </li>
        <li>
          <button
            type="button"
            onClick={onOpenZalo}
            className="flex w-full items-center gap-3 rounded-lg text-left transition hover:bg-canvas-100"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white ring-1 ring-inset ring-soft">
              <ZaloMark className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-ink-900">Nhận thông báo qua Zalo</span>
              <span className="block truncate text-xs text-ink-500">Nhận lịch dạy hằng ngày qua Zalo</span>
            </span>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                zaloConnected ? "bg-jade-50 text-jade-700" : "bg-brand-50 text-brand-700"
              }`}
            >
              {zaloConnected ? "Đã kết nối" : "Kết nối"}
            </span>
          </button>
        </li>
      </ul>
    </section>
  );
}
