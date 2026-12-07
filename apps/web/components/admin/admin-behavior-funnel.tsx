import React from "react";
import { Card } from "../ui/card.js";
import type { AdminFunnelStep } from "../../lib/admin/mock-data.js";

export function AdminBehaviorFunnel({ steps }: { steps: AdminFunnelStep[] }): JSX.Element {
  const largest = Math.max(1, ...steps.map((step) => step.value));
  return (
    <Card aria-labelledby="behavior-funnel-title">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Hành vi</p>
        <h2 id="behavior-funnel-title" className="mt-1 text-lg font-semibold text-ink-900">Phễu chuyển đổi</h2>
      </div>
      <ol className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-2" aria-label="Bốn bước chuyển đổi">
        {steps.slice(0, 4).map((step, index) => {
          const width = Math.max(20, (step.value / largest) * 100);
          return (
            <li key={step.label} className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-3 text-xs text-ink-500 sm:block">
                <span className="font-semibold text-ink-900"><span className="mr-1 text-ink-400">{index + 1}.</span>{step.label}</span>
                <span className="sm:mt-1 sm:block">{step.value.toLocaleString("vi-VN")}</span>
              </div>
              <div className="mt-2 h-10 overflow-hidden rounded-xl bg-canvas-100 sm:h-32 sm:flex sm:items-end">
                <div
                  className="h-full w-[var(--funnel-size)] rounded-xl bg-brand-500 transition-[width] motion-reduce:transition-none sm:h-[var(--funnel-size)] sm:w-full"
                  style={{ "--funnel-size": `${width}%` } as React.CSSProperties}
                />
              </div>
              <p className="mt-2 text-xs font-semibold text-brand-700">{step.conversion.toLocaleString("vi-VN")}% chuyển đổi</p>
              <p className="mt-1 text-xs text-ink-500">{step.dropOff === 0 ? "Mốc đầu tiên" : `-${step.dropOff.toLocaleString("vi-VN")}% so với bước trước`}</p>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
