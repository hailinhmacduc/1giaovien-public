"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { HOMEROOM_ACCENTS, normalizeHomeroomAccent, type HomeroomAccent } from "@soanday/domain";

/**
 * Chọn tông màu chủ đạo cho lớp.
 *
 * Giáo viên chủ nhiệm nhiều lớp thì mọi màn đều giống hệt nhau; một tông riêng
 * cho mỗi lớp là dấu hiệu nhanh nhất để biết mình đang đứng ở lớp nào trước khi
 * điểm danh hay cộng điểm nhầm lớp.
 *
 * Đổi màu là thấy ngay: đặt luôn `data-hr-accent` trên khung `.hr` gần nhất
 * trước khi máy chủ trả lời, rồi `router.refresh()` để lần tải sau lấy đúng giá
 * trị đã lưu. Nếu lưu hỏng thì trả về màu cũ và nói rõ lý do.
 */
const LABELS: Record<HomeroomAccent, string> = {
  rose: "Hồng",
  green: "Xanh lá",
  amber: "Vàng",
  orange: "Cam",
  red: "Đỏ",
  blue: "Xanh biển",
};

const SWATCH: Record<HomeroomAccent, string> = {
  rose: "#d96a8b",
  green: "#4f9a6a",
  amber: "#c8940f",
  orange: "#dd7a3e",
  red: "#cc5647",
  blue: "#3569f6",
};

export function ClassThemePicker({ classId, initialAccent }: { classId: string; initialAccent: string }) {
  const router = useRouter();
  const [accent, setAccent] = useState<HomeroomAccent>(normalizeHomeroomAccent(initialAccent));
  const [saving, setSaving] = useState<HomeroomAccent | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(next: HomeroomAccent) {
    if (next === accent || saving) return;
    const previous = accent;
    setAccent(next);
    setSaving(next);
    setError(null);
    // Sơn ngay khung đang mở để cú bấm có phản hồi tức thì.
    const shell = document.querySelector<HTMLElement>(".hr");
    shell?.setAttribute("data-hr-accent", next);

    try {
      const response = await fetch(`/api/homeroom/classes/${classId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ theme_accent: next }),
      });
      if (!response.ok) throw new Error(String(response.status));
      router.refresh();
    } catch {
      setAccent(previous);
      shell?.setAttribute("data-hr-accent", previous);
      setError("Chưa lưu được màu. Kiểm tra kết nối rồi chọn lại giúp cô.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <div>
      <div className="hr-swatches" role="group" aria-label="Màu chủ đạo của lớp">
        {HOMEROOM_ACCENTS.map((key) => (
          <button
            key={key}
            type="button"
            id={`hr-accent-${key}`}
            className="hr-swatch"
            style={{ background: SWATCH[key] }}
            aria-label={LABELS[key]}
            aria-pressed={accent === key}
            disabled={saving !== null}
            onClick={() => void choose(key)}
          />
        ))}
      </div>
      <p className="mt-2 text-sm text-ink-500" role="status">
        {error ?? `Đang dùng tông ${LABELS[accent].toLowerCase()}.`}
      </p>
    </div>
  );
}
