import { Activity, ShieldCheck, TrendingUp, Users, type LucideIcon } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import type { AdminKpi } from "../../lib/admin/mock-data.js";
import React from "react";

const KPI_ICONS: LucideIcon[] = [Users, Activity, TrendingUp, ShieldCheck];

export function AdminKpiRow({ kpis }: { kpis: readonly AdminKpi[] }): JSX.Element {
  return (
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Chỉ số tổng quan">
      {kpis.map((kpi, index) => {
        const Icon = KPI_ICONS[index] ?? TrendingUp;
        return (
          <article key={kpi.label} aria-label={kpi.label}>
            <Card className="flex min-w-0 items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-jade-50 text-jade-700">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink-500">{kpi.label}</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight text-ink-900">{kpi.value}</p>
                <p className="mt-1 flex items-center gap-1 text-xs font-medium text-jade-700">
                  <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                  {kpi.comparison}
                </p>
                <div className="mt-3 flex h-8 items-end gap-1" data-testid="admin-kpi-mini-chart" aria-hidden="true">
                  {kpi.trend.map((point, pointIndex) => {
                    const minimum = Math.min(...kpi.trend);
                    const maximum = Math.max(...kpi.trend);
                    const height = maximum === minimum ? 60 : 28 + ((point - minimum) / (maximum - minimum)) * 72;
                    return <span key={`${kpi.label}-${pointIndex}`} className="min-w-1 flex-1 rounded-full bg-brand-200" style={{ height: `${height}%` }} />;
                  })}
                </div>
              </div>
            </Card>
          </article>
        );
      })}
    </section>
  );
}
