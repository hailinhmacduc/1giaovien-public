import type { ReactNode } from "react";

export interface StatItem {
  /** Nhãn ngắn, ví dụ "Sĩ số". */
  label: string;
  value: ReactNode;
  /** Dòng nhỏ dưới con số: so sánh, tỉ lệ, hoặc lý do vì sao chưa có số. */
  hint?: ReactNode;
  icon?: ReactNode;
  /** Tô màu cho riêng con số khi bản thân con số là tin tốt hoặc tin xấu. */
  tone?: "good" | "warn" | "bad";
  /** Mũi tên đặt trước `hint`; hướng luôn đi kèm chữ, không bao giờ chỉ có màu. */
  trend?: "up" | "down";
}

const TONE_CLASS: Record<NonNullable<StatItem["tone"]>, string> = {
  good: "hr-num-good",
  warn: "hr-num-warn",
  bad: "hr-num-bad",
};

/**
 * Dải số liệu: bốn con số quan trọng nhất của màn, đứng chung một tấm có vách
 * ngăn thay vì bốn thẻ rời.
 *
 * Dùng `dl/dt/dd` chứ không phải `div`: đây đúng là danh sách nhãn – giá trị,
 * nên trình đọc màn hình đọc được "Sĩ số: 38" thay vì hai mẩu chữ rời nhau.
 */
export function StatStrip({ items }: { items: StatItem[] }) {
  return (
    <dl className="hr-strip">
      {items.map((item) => (
        <div key={item.label}>
          <dt>
            {item.icon}
            {item.label}
          </dt>
          <dd className={item.tone ? TONE_CLASS[item.tone] : undefined}>
            {item.value}
            {item.hint ? (
              <small className={item.trend === "up" ? "hr-up" : item.trend === "down" ? "hr-down" : undefined}>
                {item.trend ? <span aria-hidden="true">{item.trend === "up" ? "▲ " : "▼ "}</span> : null}
                {item.hint}
              </small>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
