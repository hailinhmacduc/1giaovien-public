/**
 * Semantic status chips. Each pairs a color with an explicit text label so the
 * meaning never depends on color alone (docs/10 accessibility).
 */
import type { ReactNode } from "react";

const TONES: Record<string, string> = {
  success: "bg-emerald-50 text-emerald-700 border-emerald-200",
  warning: "bg-amber-50 text-amber-700 border-amber-200",
  danger: "bg-rose-50 text-rose-700 border-rose-200",
  info: "bg-brand-50 text-brand-700 border-brand-200",
  neutral: "bg-canvas-100 text-ink-600 border-canvas-300",
  violet: "bg-violet-50 text-violet-700 border-violet-200",
};

export function Chip({ tone = "neutral", children }: { tone?: string; children: ReactNode }) {
  const cls = TONES[tone] ?? TONES.neutral;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${cls}`}>
      {children}
    </span>
  );
}

const ATTENDANCE_TONE: Record<string, { tone: string; label: string }> = {
  present: { tone: "success", label: "Có mặt" },
  excused_absent: { tone: "warning", label: "Nghỉ có phép" },
  unexcused_absent: { tone: "danger", label: "Nghỉ không phép" },
  late: { tone: "warning", label: "Đi muộn" },
  early_leave: { tone: "info", label: "Về sớm" },
};

export function AttendanceChip({ status }: { status: string }) {
  const s = ATTENDANCE_TONE[status] ?? { tone: "neutral", label: status };
  return <Chip tone={s.tone}>{s.label}</Chip>;
}

const RISK_TONE: Record<string, { tone: string; label: string }> = {
  low: { tone: "success", label: "Thấp" },
  watch: { tone: "info", label: "Theo dõi" },
  medium: { tone: "warning", label: "Cảnh báo" },
  high: { tone: "danger", label: "Cao" },
  critical: { tone: "danger", label: "Rất cao" },
};

export function RiskChip({ level }: { level: string }) {
  const s = RISK_TONE[level] ?? { tone: "neutral", label: level };
  return <Chip tone={s.tone}>{s.label}</Chip>;
}
