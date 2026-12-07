import type { ReactNode } from "react";
import { Card } from "../ui/card.js";

/**
 * KPI tile matching the overview mockup (01_overview): an icon chip, a big
 * value, a label, and an optional delta hint. Trend direction is conveyed by
 * the hint text + an arrow glyph, never by color alone (docs/10 accessibility).
 */
export function KpiCard({
  icon,
  label,
  value,
  hint,
  trend,
}: {
  icon: ReactNode;
  label: string;
  value: string | number;
  hint?: string;
  trend?: "up" | "down" | "flat";
}) {
  const arrow = trend === "up" ? "▲" : trend === "down" ? "▼" : "";
  const trendClass = trend === "up" ? "text-emerald-600" : trend === "down" ? "text-rose-600" : "text-ink-500";
  return (
    <Card className="flex items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm text-ink-500">{label}</p>
        <p className="text-2xl font-semibold text-ink-900">{value}</p>
        {hint ? (
          <p className={`text-xs ${trendClass}`}>
            {arrow ? <span aria-hidden="true">{arrow} </span> : null}
            {hint}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
