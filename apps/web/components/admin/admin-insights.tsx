import React from "react";
import { Activity, Sparkles, TriangleAlert, type LucideIcon } from "../ui/icons.js";
import { Card } from "../ui/card.js";

export type AdminInsight = { title: string; detail: string; value?: string; targetId?: string };

const INSIGHT_ICONS: LucideIcon[] = [Activity, Sparkles, TriangleAlert];

export function AdminInsights({ insights, onDetail }: { insights: AdminInsight[]; onDetail?: (insight: AdminInsight) => void }): JSX.Element {
  return (
    <Card aria-labelledby="admin-insights-title">
      <div className="flex items-center gap-2">
        <Sparkles className="h-5 w-5 text-gold-600" aria-hidden="true" />
        <h2 id="admin-insights-title" className="text-lg font-semibold text-ink-900">Đáng chú ý</h2>
      </div>
      <ul className="mt-4 divide-y divide-canvas-200" aria-label="Ba điểm nhấn phân tích">
        {insights.slice(0, 3).map((insight, index) => {
          const InsightIcon = INSIGHT_ICONS[index] ?? Sparkles;
          return (
          <li key={insight.title} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
            <div className="flex min-w-0 gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-canvas-100 text-brand-600">
                <InsightIcon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-ink-900">{insight.title}</h3>
                <p className="mt-1 text-sm leading-5 text-ink-500">{insight.detail}</p>
                {insight.value ? <span className="mt-2 block text-sm font-semibold text-brand-700">{insight.value}</span> : null}
                <button type="button" onClick={() => onDetail?.(insight)} className="mt-2 rounded-md text-xs font-semibold text-brand-700 underline decoration-brand-200 underline-offset-2 hover:text-brand-900 focus:outline-none focus:ring-2 focus:ring-brand-300">
                  Xem chi tiết
                </button>
            </div>
            </div>
          </li>
          );
        })}
      </ul>
    </Card>
  );
}
