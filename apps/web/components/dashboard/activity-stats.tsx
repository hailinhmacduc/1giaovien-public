"use client";

import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, TrendingDown, TrendingUp } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { ACTIVITY_RANGE_DAYS, type ActivityPoint, type ActivityRangeDays, type ActivityStats, type ActivityTrend } from "../../lib/dashboard/activity-stats.js";

const WIDTH = 320;
const HEIGHT = 120;
const TOP = 14;
const BASE = 108;
const MAX_AXIS_LABELS = 7;

async function fetchActivityStats(days: ActivityRangeDays): Promise<ActivityStats> {
  const response = await fetch(`/api/dashboard/activity?days=${days}`, { cache: "no-store" });
  if (!response.ok) throw new Error("activity_stats_load_failed");
  return response.json() as Promise<ActivityStats>;
}

/** Chart geometry. The y-axis starts at 0 so a quiet day really sits on the floor. */
function buildPath(values: number[]): { line: string; area: string; coords: Array<readonly [number, number]> } {
  const max = Math.max(...values, 1);
  const step = WIDTH / Math.max(values.length - 1, 1);
  const coords = values.map((value, index) => [index * step, BASE - (value / max) * (BASE - TOP)] as const);
  const line = coords.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return { line, area: `${line} L${WIDTH},${HEIGHT} L0,${HEIGHT} Z`, coords };
}

/** Thin the axis out for the 30- and 90-day ranges; both ends always stay. */
function axisLabels(series: ActivityPoint[]): string[] {
  const wanted = Math.min(series.length, MAX_AXIS_LABELS);
  if (wanted < 2) return series.map((point) => point.label);
  const step = (series.length - 1) / (wanted - 1);
  return Array.from({ length: wanted }, (_, index) => series[Math.round(index * step)]!.label);
}

function DeltaChip({ changePercent }: { changePercent: number | null }) {
  if (changePercent === null) return <span className="text-xs font-medium text-ink-500">kỳ trước chưa có dữ liệu</span>;
  if (changePercent === 0) return <span className="text-xs font-medium text-ink-500">không đổi so với kỳ trước</span>;
  const up = changePercent > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={`flex items-center gap-0.5 text-xs font-medium ${up ? "text-[#16a668]" : "text-[#de4c4c]"}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {up ? "↑" : "↓"} {Math.abs(changePercent)}% so với kỳ trước
    </span>
  );
}

function TrendBar({ label, trend, barClass }: { label: string; trend: ActivityTrend | null; barClass: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-ink-500">{label}</p>
      <p className="mt-1 truncate text-sm font-semibold text-ink-900">
        {trend ? `${trend.name} · ${trend.percent}%` : "Chưa có dữ liệu"}
      </p>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-canvas-200">
        <div className={`h-full rounded-full ${barClass}`} style={{ width: `${trend?.percent ?? 0}%` }} />
      </div>
    </div>
  );
}

function StatsBody({ stats }: { stats: ActivityStats }) {
  const values = stats.series.map((point) => point.count);
  const { line, area, coords } = buildPath(values);
  const markers = stats.series.length <= 7;

  return (
    <>
      <p className="text-xs text-ink-500">Giáo án đã tạo</p>
      <p className="flex flex-wrap items-baseline gap-2 text-2xl font-bold text-ink-900">
        {stats.total}
        <DeltaChip changePercent={stats.changePercent} />
      </p>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="mt-3 h-32 w-full"
        role="img"
        aria-label={`Biểu đồ giáo án bạn đã tạo trong ${stats.days} ngày qua: tổng ${stats.total} giáo án`}
      >
        <defs>
          <linearGradient id="activity-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3569f6" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#3569f6" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#activity-fill)" />
        <path d={line} fill="none" stroke="#3569f6" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {markers
          ? coords.map(([x, y], index) => (
              <circle key={stats.series[index]!.date} cx={x} cy={y} r="3.5" fill="#fff" stroke="#3569f6" strokeWidth="2">
                <title>{`${stats.series[index]!.label}: ${values[index]} giáo án`}</title>
              </circle>
            ))
          : null}
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-ink-500">
        {axisLabels(stats.series).map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>

      {stats.total === 0 ? (
        <p className="mt-3 rounded-xl bg-canvas-100 px-3 py-2 text-xs text-ink-500">
          Bạn chưa tạo giáo án nào trong {stats.days} ngày qua — tổng cộng đã tạo {stats.lifetimeTotal} giáo án.
        </p>
      ) : null}

      <div className="mt-5 grid grid-cols-2 gap-4">
        <TrendBar label="Xu hướng môn học" trend={stats.subject} barClass="bg-[#16a668]" />
        <TrendBar label="Xu hướng lớp" trend={stats.grade} barClass="bg-brand-500" />
      </div>
    </>
  );
}

/**
 * "Thống kê hoạt động" — this teacher's own lesson-plan activity, never a
 * house average: how many plans they created per day over the chosen range,
 * how that compares with the range before it, and which subject and grade they
 * have been planning for.
 */
export function ActivityStats() {
  const [days, setDays] = React.useState<ActivityRangeDays>(ACTIVITY_RANGE_DAYS[0]);
  const { data, error, isPending } = useQuery({
    queryKey: queryKeys.dashboardActivity(days),
    queryFn: () => fetchActivityStats(days),
    placeholderData: (previous) => previous,
  });

  return (
    <Card decor>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="font-display text-base font-bold text-ink-900">Thống kê hoạt động</h2>
        <label className="relative inline-flex items-center">
          <span className="sr-only">Khoảng thời gian thống kê</span>
          <select
            value={days}
            onChange={(event) => setDays(Number(event.target.value) as ActivityRangeDays)}
            className="appearance-none rounded-lg border border-canvas-300 bg-canvas-50 py-1 pl-2.5 pr-7 text-xs text-ink-600 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          >
            {ACTIVITY_RANGE_DAYS.map((range) => (
              <option key={range} value={range}>
                {range} ngày qua
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-ink-500" aria-hidden="true" />
        </label>
      </div>

      {isPending ? (
        <div className="animate-pulse" aria-hidden="true">
          <div className="h-3 w-24 rounded bg-canvas-200" />
          <div className="mt-2 h-7 w-20 rounded bg-canvas-200" />
          <div className="mt-3 h-32 w-full rounded-xl bg-canvas-200" />
          <div className="mt-5 h-10 w-full rounded bg-canvas-200" />
        </div>
      ) : error || !data ? (
        <p role="alert" className="py-8 text-center text-sm text-red-600">
          Không tải được thống kê hoạt động. Vui lòng tải lại trang.
        </p>
      ) : data.lifetimeTotal === 0 ? (
        <div className="py-8 text-center">
          <p className="text-sm font-semibold text-ink-900">Chưa có hoạt động nào</p>
          <p className="mx-auto mt-1 max-w-xs text-xs text-ink-500">
            Sau khi bạn soạn giáo án, mục này vẽ lại xu hướng làm việc của riêng bạn: số giáo án mỗi ngày, môn và lớp bạn soạn nhiều nhất.
          </p>
          <Link href="/lessons/new" prefetch={false} className="mt-3 inline-block text-sm font-semibold text-brand-600 hover:text-brand-700">
            Soạn giáo án đầu tiên →
          </Link>
        </div>
      ) : (
        <StatsBody stats={data} />
      )}
    </Card>
  );
}
