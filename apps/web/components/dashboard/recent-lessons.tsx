import Link from "next/link";
import { FileText, MoreVertical } from "../ui/icons.js";
import { formatLessonStatus, formatUpdatedAt } from "../../lib/lesson-format.js";
import { Card } from "../ui/card.js";

export interface RecentLesson {
  id: string;
  title: string;
  status: string;
  updated_at: string;
}

// Rotating soft chip tints so each row reads distinctly (matches the mockup).
const CHIP_TINTS = [
  "bg-brand-50 text-brand-600",
  "bg-[#e7f6ee] text-[#16a668]",
  "bg-[#fdf3e0] text-[#e8a020]",
  "bg-[#f1ecfe] text-[#7c5cfc]",
  "bg-[#fdecec] text-[#de4c4c]",
];

/**
 * "Giáo án gần đây" — real recent lesson list. Preserves the surfaced query
 * error state and the empty state; never swallows the error.
 */
export function RecentLessons({ lessons, error }: { lessons: RecentLesson[]; error: boolean }) {
  return (
    <Card decor>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-display text-base font-bold text-ink-900">Giáo án gần đây</h2>
        <Link href="/lessons" className="text-sm font-medium text-brand-600 hover:underline">
          Xem tất cả
        </Link>
      </div>

      {error ? (
        <p className="py-6 text-center text-sm text-[#de4c4c]" role="alert">
          Không tải được danh sách giáo án. Vui lòng tải lại trang.
        </p>
      ) : lessons.length > 0 ? (
        <ul className="flex flex-col divide-y divide-canvas-200">
          {lessons.map((lesson, index) => (
            <li key={lesson.id} className="flex items-center gap-3 py-3">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  CHIP_TINTS[index % CHIP_TINTS.length]
                }`}
              >
                <FileText className="h-5 w-5" aria-hidden="true" />
              </span>

              <div className="min-w-0 flex-1">
                <Link
                  href={`/lessons/${lesson.id}`}
                  className="block truncate text-sm font-medium text-ink-900 hover:text-brand-600"
                >
                  {lesson.title}
                </Link>
                <p className="mt-0.5 truncate text-xs text-ink-500">
                  {formatLessonStatus(lesson.status)}
                </p>
              </div>

              <span className="hidden shrink-0 text-xs text-ink-500 sm:block">
                {formatUpdatedAt(lesson.updated_at)}
              </span>

              <button
                type="button"
                aria-label="Tùy chọn"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-500 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <MoreVertical className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-ink-500">
          Chưa có giáo án nào. Hãy tạo giáo án đầu tiên của bạn ở trên.
        </p>
      )}
    </Card>
  );
}
