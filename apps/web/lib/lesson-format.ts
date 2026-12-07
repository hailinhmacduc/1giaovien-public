import type { LessonStatus } from "@soanday/db";

/** Vietnamese labels for lesson_plans.status, used across dashboard + library views. */
export const LESSON_STATUS_LABEL_VI: Record<LessonStatus, string> = {
  draft: "Bản nháp",
  generating: "Đang tạo",
  ready: "Sẵn sàng",
  failed: "Lỗi",
};

export function formatLessonStatus(status: string): string {
  return (LESSON_STATUS_LABEL_VI as Record<string, string>)[status] ?? status;
}

export function formatUpdatedAt(iso: string): string {
  // updated_at is a UTC timestamptz and this renders in a Server Component, so
  // pin Vietnam time (UTC+7) — otherwise a UTC production host shows times 7
  // hours behind Vietnam instead of the intended Vietnam-local time.
  return new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" });
}
