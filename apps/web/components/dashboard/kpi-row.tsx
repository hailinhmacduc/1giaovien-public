import type { LucideIcon } from "../ui/icons.js";
import { Clock, FileText, FolderOpen, MonitorPlay, TrendingUp } from "../ui/icons.js";

interface KpiCardProps {
  icon: LucideIcon;
  iconClass: string;
  label: string;
  value: string | number;
  trend?: string;
  hint?: string;
}

function KpiCard({ icon: Icon, iconClass, label, value, trend, hint }: KpiCardProps) {
  return (
    <div className="rounded-2xl border border-canvas-300 bg-canvas-50 p-5 shadow-sm">
      <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${iconClass}`}>
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className="mt-4 text-sm text-ink-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-ink-900">{value}</p>
      {trend ? (
        <p className="mt-1 flex items-center gap-1 text-xs font-medium text-[#16a668]">
          <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
          {trend}
        </p>
      ) : (
        <p className="mt-1 text-xs text-ink-500">{hint ?? " "}</p>
      )}
    </div>
  );
}

/**
 * KPI row. Card 1 shows the real total; cards 2–4 are placeholder metrics.
 */
export function KpiRow({ totalLessons, hasError }: { totalLessons: number; hasError: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <KpiCard
        icon={FileText}
        iconClass="bg-brand-50 text-brand-600"
        label="Giáo án đã tạo"
        value={hasError ? "—" : totalLessons}
        trend={!hasError && totalLessons > 0 ? "↑ 24% so với tháng trước" : undefined}
        hint={hasError ? "Không tải được số liệu" : "Bắt đầu tạo giáo án đầu tiên"}
      />
      <KpiCard
        icon={MonitorPlay}
        iconClass="bg-[#e7f6ee] text-[#16a668]"
        label="Bài giảng đã xuất"
        value={96}
        trend="↑ 18% so với tháng trước"
      />
      <KpiCard
        icon={Clock}
        iconClass="bg-[#fdf3e0] text-[#e8a020]"
        label="Thời gian tiết kiệm"
        value="32 giờ"
        trend="↑ 35% so với tháng trước"
      />
      <KpiCard
        icon={FolderOpen}
        iconClass="bg-[#f1ecfe] text-[#7c5cfc]"
        label="Tài liệu tham khảo"
        value={356}
        trend="↑ 16% so với tháng trước"
      />
    </div>
  );
}
