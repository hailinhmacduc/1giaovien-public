import React from "react";
import { TIMETABLE_SESSION_LABELS, type TimetableSession } from "@soanday/domain";
import { MoonStars, Sun, SunHorizon, type LucideIcon } from "../ui/icons.js";

/**
 * Hình + tên buổi, dùng cho dải phân cách buổi trên lưới.
 *
 * Buổi chiều mang mặt trời xế (`SunHorizon`) chứ không mang mặt trăng như bản
 * vẽ: "chiều" vẫn là ban ngày, còn mặt trăng là dấu hiệu của buổi tối — mà
 * buổi tối là một buổi có thật trong bảng tiết, nên hai buổi không được dùng
 * chung một hình.
 *
 * Màu viết đủ dạng literal và đặt dưới `apps/web` vì cùng lý do với
 * `kind-styles.ts`: Tailwind chỉ quét văn bản nguồn ở đây.
 */
const SESSION_ICONS: Record<TimetableSession, { Icon: LucideIcon; className: string }> = {
  morning: { Icon: Sun, className: "text-amber-500" },
  afternoon: { Icon: SunHorizon, className: "text-orange-500" },
  evening: { Icon: MoonStars, className: "text-indigo-500" },
};

export function SessionMark({ session }: { session: TimetableSession }) {
  const { Icon, className } = SESSION_ICONS[session];
  return (
    <span className="flex items-center gap-1.5">
      <Icon className={`h-4 w-4 shrink-0 ${className}`} aria-hidden="true" />
      {TIMETABLE_SESSION_LABELS[session]}
    </span>
  );
}
