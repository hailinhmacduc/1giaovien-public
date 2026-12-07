import React, { useState } from "react";
import { Card } from "../ui/card.js";
import type { AdminRange, AdminTrafficPoint } from "../../lib/admin/mock-data.js";

const RANGE_LABELS: Record<AdminRange, string> = {
  today: "Hôm nay · GMT+7",
  "7d": "7 ngày qua",
  "30d": "30 ngày qua",
  quarter: "Quý này",
};

// Kept short on purpose: the card reads as a summary, not a wall of chart.
const CHART = { width: 640, height: 180, left: 24, right: 16, top: 14, bottom: 14 };

function series(points: AdminTrafficPoint[], field: "users" | "sessions", maximum: number) {
  const innerWidth = CHART.width - CHART.left - CHART.right;
  const innerHeight = CHART.height - CHART.top - CHART.bottom;
  return points.map((point, index) => {
    const x = CHART.left + (points.length <= 1 ? innerWidth / 2 : (index / (points.length - 1)) * innerWidth);
    const y = CHART.top + innerHeight - (point[field] / maximum) * innerHeight;
    return { x, y, point };
  });
}

function linePath(values: Array<{ x: number; y: number }>) {
  return values.map(({ x, y }, index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
}

export function AdminTrafficChart({ range, points }: { range: AdminRange; points: AdminTrafficPoint[] }): JSX.Element {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const maximum = Math.max(1, ...points.flatMap((point) => [point.users, point.sessions]));
  const userSeries = series(points, "users", maximum);
  const sessionSeries = series(points, "sessions", maximum);
  const peak = points.reduce<AdminTrafficPoint | undefined>((highest, point) => (!highest || point.sessions > highest.sessions ? point : highest), undefined);
  const areaPath = sessionSeries.length
    ? `${linePath(sessionSeries)} L${sessionSeries.at(-1)?.x.toFixed(1)},${(CHART.height - CHART.bottom).toFixed(1)} L${sessionSeries[0]?.x.toFixed(1)},${(CHART.height - CHART.bottom).toFixed(1)} Z`
    : "";

  return (
    <Card className="min-w-0" aria-labelledby="traffic-chart-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Lưu lượng</p>
          <h2 id="traffic-chart-title" className="mt-1 text-lg font-semibold text-ink-900">Lưu lượng truy cập</h2>
          <p className="mt-1 text-sm text-ink-500">{RANGE_LABELS[range]}</p>
        </div>
        <p role="status" aria-live="polite" className="inline-flex items-center gap-2 rounded-full bg-jade-50 px-3 py-1 text-xs font-semibold text-jade-700">
          <span className="h-2 w-2 rounded-full bg-jade-500" aria-hidden="true" />
          Đã ghi nhận · {points.reduce((sum, point) => sum + point.sessions, 0).toLocaleString("vi-VN")}
        </p>
      </div>

      <p className="mt-3 text-sm text-ink-600">
        <span className="font-semibold text-ink-900">Cao nhất:</span> {peak ? `${peak.label} · ${peak.sessions.toLocaleString("vi-VN")} phiên` : "Chưa có dữ liệu"}
      </p>

      <div className="relative mt-3">
        <svg role="img" aria-label={`Lưu lượng truy cập ${RANGE_LABELS[range]}`} viewBox={`0 0 ${CHART.width} ${CHART.height}`} className="h-40 w-full overflow-visible sm:h-44 lg:h-48" preserveAspectRatio="none">
          <defs>
            <linearGradient id="admin-traffic-area" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, 1, 2, 3, 4].map((tick) => {
            const y = CHART.top + ((CHART.height - CHART.top - CHART.bottom) / 4) * tick;
            return <line key={tick} x1={CHART.left} x2={CHART.width - CHART.right} y1={y} y2={y} className="stroke-canvas-200" strokeDasharray="4 5" />;
          })}
          <path d={areaPath} className="text-brand-500" fill="url(#admin-traffic-area)" />
          <path d={linePath(sessionSeries)} fill="none" className="stroke-brand-500" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <path d={linePath(userSeries)} fill="none" className="stroke-jade-500" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          {sessionSeries.map(({ x, y, point }) => <circle key={`session-${point.label}`} cx={x} cy={y} r="3.5" className="fill-brand-500 stroke-canvas-50" strokeWidth="2" />)}
        </svg>

        {sessionSeries.map(({ x, y, point }, index) => {
          const left = (x / CHART.width) * 100;
          const top = (y / CHART.height) * 100;
          const tooltipId = `traffic-tooltip-${index}`;
          const isActive = activeIndex === index;
          return (
            <button
              key={`traffic-point-${point.label}`}
              type="button"
              aria-label={`${point.label}: ${point.sessions.toLocaleString("vi-VN")} phiên, ${point.users.toLocaleString("vi-VN")} người dùng`}
              aria-describedby={isActive ? tooltipId : undefined}
              className="group absolute z-10 h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
              style={{ left: `${left}%`, top: `${top}%` }}
              onMouseEnter={() => setActiveIndex(index)}
              onMouseLeave={() => setActiveIndex(null)}
              onFocus={() => setActiveIndex(index)}
              onBlur={() => setActiveIndex(null)}
            >
              <span className="mx-auto block h-3 w-3 rounded-full border-2 border-canvas-50 bg-brand-500 shadow-sm transition-transform group-hover:scale-125 group-focus-visible:scale-125 motion-reduce:transition-none" aria-hidden="true" />
            </button>
          );
        })}

        {activeIndex !== null && sessionSeries[activeIndex] ? (() => {
          const active = sessionSeries[activeIndex];
          const left = Math.min(84, Math.max(16, (active.x / CHART.width) * 100));
          const top = Math.max(8, (active.y / CHART.height) * 100 - 5);
          return (
            <div
              id={`traffic-tooltip-${activeIndex}`}
              role="tooltip"
              className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-xl border border-brand-100 bg-ink-900 px-3 py-2 text-xs text-canvas-50 shadow-lg"
              style={{ left: `${left}%`, top: `${top}%` }}
            >
              <p className="font-semibold">{active.point.label} · GMT+7</p>
              <p className="mt-1 whitespace-nowrap"><span className="text-brand-200">{active.point.sessions.toLocaleString("vi-VN")}</span> phiên · <span className="text-jade-200">{active.point.users.toLocaleString("vi-VN")}</span> người dùng</p>
            </div>
          );
        })() : null}
      </div>

      <div className="relative mt-1 h-4" aria-hidden="true">
        {points.map((point, index) => {
          const showLabel = range !== "today" || index % 4 === 0 || index === points.length - 1;
          if (!showLabel) return null;
          const left = Math.min(97, Math.max(3, ((sessionSeries[index]?.x ?? 0) / CHART.width) * 100));
          return <span key={point.label} className="absolute -translate-x-1/2 whitespace-nowrap text-[11px] text-ink-500" style={{ left: `${left}%` }}>{point.label}</span>;
        })}
      </div>

      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-xs font-medium text-ink-600" aria-label="Chú giải biểu đồ">
        <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-brand-500" aria-hidden="true" />Phiên</span>
        <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-jade-500" aria-hidden="true" />Người dùng</span>
      </div>
    </Card>
  );
}
