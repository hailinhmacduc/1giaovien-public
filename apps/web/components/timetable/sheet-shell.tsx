"use client";

import React from "react";
import { createPortal } from "react-dom";
import { X } from "../ui/icons.js";

/**
 * Khung chung cho mọi hộp thoại của thời khoá biểu.
 *
 * TRÊN ĐIỆN THOẠI nó là *bottom sheet*: dán đáy màn hình, bo góc trên, có thanh
 * kéo, thân cuộn được và **chân dính đáy**. Bản trước chỉ là
 * `w-full max-w-lg rounded-2xl p-5` đặt trong lớp phủ `items-center`, tức là
 * KHÔNG có `max-h` và KHÔNG có `overflow`. Đo thật trên viewport 535×666: hộp
 * "Thêm tiết" cao hơn màn hình nên tràn ra cả hai đầu, hàng nút bị đẩy xuống
 * dưới mép dưới và **không bấm tới được** — trên điện thoại giáo viên không lưu
 * nổi một tiết dạy nào. Không có lỗi console, không có lỗi mạng: cú chạm chỉ
 * rơi ra ngoài vùng nhìn, nên lỗi này im lặng tuyệt đối.
 *
 * Từ `sm` trở lên vẫn là thẻ căn giữa như cũ, chỉ thêm trần chiều cao.
 *
 * Không dùng `components/ui/modal.tsx`: khung đó căn giữa và cuộn ở lớp phủ,
 * không có chân dính đáy lẫn safe-area, mà sửa nó thì đụng mọi hộp thoại khác
 * của toàn ứng dụng.
 *
 * Lớp phủ vẫn phải portal ra `body`: mọi trang trong `(app)` nằm trong
 * `.page-transition`, mà class đó chạy `animation: page-enter … both` nên giữ
 * `transform: translateY(0)` vĩnh viễn — chỉ cần có `transform` là phần tử đó
 * thành khối chứa cho mọi con cháu `position: fixed`, và `fixed inset-0` sẽ neo
 * theo nó chứ không theo màn hình.
 */

/** Thanh cuộn của mọi trình duyệt máy tính bàn rộng 12–17px; 40 là trần rộng rãi. */
const MAX_SCROLLBAR_WIDTH = 40;

const WIDTH = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  lg: "sm:max-w-lg",
  xl: "sm:max-w-xl",
} as const;

export function TimetableSheet({
  rootRef, ariaLabel, inert, onClose, title, subtitle, footer, width = "lg", children,
}: {
  rootRef?: React.RefObject<HTMLDivElement>;
  ariaLabel: string;
  /** True khi có hộp thoại khác chồng lên — giữ nguyên hành vi `aria-hidden` cũ. */
  inert?: boolean;
  onClose: () => void;
  title: string;
  subtitle?: React.ReactNode;
  /** Hàng nút. Luôn dính đáy sheet, nên nội dung dài mấy cũng vẫn chạm tới được. */
  footer?: React.ReactNode;
  width?: keyof typeof WIDTH;
  children: React.ReactNode;
}) {
  /**
   * Khoá cuộn trang nền khi sheet mở.
   *
   * Đặt `overflow: hidden` lên body làm thanh cuộn biến mất, và cả trang nhảy
   * ngang đúng bằng bề rộng thanh cuộn — chính là cú giật thấy được ngay
   * khoảnh khắc mở hộp thoại. Bù lại bằng `padding-right` đúng bề rộng đó thì
   * hết nhảy. Trên điện thoại thanh cuộn không chiếm chỗ nên `gap` = 0 và
   * không thêm padding nào.
   *
   * Hai sheet chồng nhau (Thêm tiết → Chọn phạm vi) vẫn đúng: cái bên trong
   * ghi nhớ trạng thái "đã khoá" của cái ngoài rồi trả lại y nguyên khi đóng.
   */
  React.useEffect(() => {
    const { body, documentElement } = document;
    const gap = window.innerWidth - documentElement.clientWidth;
    const previousOverflow = body.style.overflow;
    const previousPadding = body.style.paddingRight;

    body.style.overflow = "hidden";
    // Chặn biên `gap < MAX_SCROLLBAR_WIDTH`: thanh cuộn của mọi trình duyệt máy
    // tính bàn rộng 12–17px. Nếu môi trường nào trả `clientWidth` = 0 — jsdom
    // làm đúng như vậy — thì hiệu số thành cả bề rộng màn hình, và chèn ngần ấy
    // padding sẽ ép nát bố cục. Thà không bù còn hơn bù sai.
    if (gap > 0 && gap < MAX_SCROLLBAR_WIDTH) body.style.paddingRight = `${gap}px`;

    return () => {
      body.style.overflow = previousOverflow;
      body.style.paddingRight = previousPadding;
    };
  }, []);

  const overlay = (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-hidden={inert ? "true" : undefined}
      className="timetable-overlay fixed inset-0 z-50 flex items-end justify-center bg-black/40 outline-none sm:items-center sm:p-4"
    >
      <div
        data-testid="timetable-sheet"
        className={`timetable-sheet flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-white shadow-card sm:max-h-[85vh] sm:rounded-2xl ${WIDTH[width]}`}
      >
        {/* Thanh kéo: chỉ báo hiệu "đây là sheet", nên ẩn khỏi trình đọc màn hình. */}
        <div className="flex justify-center pt-2.5 sm:hidden" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-canvas-300" />
        </div>

        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-3 sm:pt-5">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink-900">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-sm text-ink-500">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="-mr-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-500 transition hover:bg-canvas-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* `overscroll-contain`: cuộn hết thân sheet thì dừng, không kéo trôi trang nền phía sau. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4">{children}</div>

        {footer ? (
          <div className="border-t border-soft px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );

  return typeof document === "undefined" ? overlay : createPortal(overlay, document.body);
}
