import { ArrowRight } from "../ui/icons.js";
import { Card } from "../ui/card.js";

const UPDATES: { title: string; subtitle: string }[] = [
  { title: "SGK Toán 11 – Cánh diều", subtitle: "Cập nhật nội dung chương 4" },
  { title: "SGK Hóa 10 – Kết nối tri thức", subtitle: "Điều chỉnh nội dung bài 12" },
  { title: "SGK Ngữ văn 12 – Chân trời sáng tạo", subtitle: "Bổ sung hướng dẫn đánh giá" },
];

/** "Cập nhật chương trình" — static placeholder update list (visual only). */
export function CurriculumUpdatesCard() {
  return (
    <Card decor>
      <h2 className="font-display text-base font-bold text-ink-900">Cập nhật chương trình</h2>

      <ul className="mt-3 flex flex-col divide-y divide-canvas-200">
        {UPDATES.map((item) => (
          <li key={item.title} className="flex items-start gap-3 py-3">
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink-900">{item.title}</p>
              <p className="mt-0.5 text-xs text-ink-500">{item.subtitle}</p>
            </div>
            <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-600">
              Mới
            </span>
          </li>
        ))}
      </ul>

      <span className="mt-2 inline-flex cursor-not-allowed items-center gap-1 text-sm font-medium text-brand-600">
        Xem tất cả cập nhật
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </span>
    </Card>
  );
}
