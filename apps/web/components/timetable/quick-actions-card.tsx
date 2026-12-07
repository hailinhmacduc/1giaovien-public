"use client";

import React from "react";
import { CalendarBlank, Printer, RefreshCw, Settings } from "../ui/icons.js";
import { ExcelMark, PdfMark } from "../ui/brand-icons.js";

/**
 * Một hàng ngang sáu thao tác (hai cái mỗi dòng trên màn hẹp nhất), nằm trên
 * lưới chứ không nằm ở rail bên phải. Cả sáu đều dùng được thật.
 *
 * "Tải TKB (PDF)" là thẻ `<a>` trỏ thẳng route tải về do máy chủ dựng (xem
 * apps/web/app/api/timetable/pdf/route.ts) chứ không phải nút: một GET cùng
 * gốc trả về `Content-Disposition: attachment` đúng là việc của `<a href>`, đi
 * kèm cookie phiên sẵn có, không cần fetch/blob gì ở phía trình duyệt.
 *
 * Hình của PDF và Excel là **dấu hiệu thương hiệu** (đỏ Acrobat, xanh Excel)
 * chứ không phải icon giao diện đơn sắc: hai nút này nói về hai định dạng tệp
 * cụ thể, và giáo viên nhận ra định dạng qua màu nhanh hơn qua chữ. Bốn nút
 * còn lại là thao tác trong ứng dụng nên giữ icon Phosphor như toàn app.
 */
const ACTION =
  "flex flex-row items-center gap-2 rounded-xl border border-brand-100 bg-white px-3 py-2.5 text-left text-ink-900 shadow-sm transition hover:border-brand-300 hover:bg-brand-50";

export function QuickActionsCard({
  onPrint, onOpenCalendarSync, onOpenMonthView, onOpenImport, onOpenPeriodSettings, pdfHref,
}: {
  onPrint: () => void;
  onOpenCalendarSync: () => void;
  onOpenMonthView: () => void;
  onOpenImport: () => void;
  /** Mở hộp cài đặt bảng tiết: độ dài tiết, giờ vào từng buổi, số tiết mỗi buổi. */
  onOpenPeriodSettings: () => void;
  /** `/api/timetable/pdf?...` carrying the screen's current term/week/filters — see TimetableScreen. */
  pdfHref: string;
}) {
  return (
    <section aria-label="Thao tác nhanh" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <a href={pdfHref} className={ACTION}>
        <PdfMark className="h-5 w-5 shrink-0" />
        <span className="truncate text-xs font-medium">Tải TKB (PDF)</span>
      </a>

      <button type="button" onClick={onOpenCalendarSync} className={ACTION}>
        <RefreshCw className="h-5 w-5 shrink-0 text-brand-600" aria-hidden="true" />
        <span className="truncate text-xs font-medium">Đồng bộ Lịch cá nhân</span>
      </button>

      <button type="button" onClick={onPrint} className={ACTION}>
        <Printer className="h-5 w-5 shrink-0 text-slate-600" aria-hidden="true" />
        <span className="truncate text-xs font-medium">In thời khoá biểu</span>
      </button>

      <button type="button" onClick={onOpenMonthView} className={ACTION}>
        <CalendarBlank className="h-5 w-5 shrink-0 text-brand-600" aria-hidden="true" />
        <span className="truncate text-xs font-medium">Xem lịch tháng</span>
      </button>

      <button type="button" onClick={onOpenImport} className={ACTION}>
        <ExcelMark className="h-5 w-5 shrink-0" />
        <span className="truncate text-xs font-medium">Nhập lịch (Excel)</span>
      </button>

      <button type="button" onClick={onOpenPeriodSettings} className={ACTION}>
        <Settings className="h-5 w-5 shrink-0 text-brand-600" aria-hidden="true" />
        <span className="truncate text-xs font-medium">Cài đặt tiết học</span>
      </button>
    </section>
  );
}
