import React from "react";
import { Card } from "../ui/card.js";
import type { AdminFeatureUsage as AdminFeatureUsageItem } from "../../lib/admin/mock-data.js";

function displayFeatureName(name: string) {
  return name === "Soạn giáo án" ? "Tạo giáo án" : name;
}

export function AdminFeatureUsage({ features }: { features: AdminFeatureUsageItem[] }): JSX.Element {
  return (
    <Card aria-labelledby="feature-usage-title">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Sản phẩm</p>
        <h2 id="feature-usage-title" className="mt-1 text-lg font-semibold text-ink-900">Tính năng được dùng nhiều</h2>
      </div>
      <ol className="mt-5 space-y-4" aria-label="Xếp hạng mức sử dụng tính năng">
        {[...features].sort((a, b) => b.share - a.share).map((feature, index) => {
          const label = displayFeatureName(feature.name);
          return (
            <li key={feature.name}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <p className="min-w-0 font-medium text-ink-900"><span className="mr-2 text-xs font-semibold text-ink-400">{index + 1}</span>{label}</p>
                <p className="shrink-0 font-semibold text-ink-700">{feature.share.toLocaleString("vi-VN")}%</p>
              </div>
              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-canvas-200" role="progressbar" aria-label={`${label}: ${feature.share.toLocaleString("vi-VN")}%`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={feature.share}>
                <div className="h-full rounded-full bg-jade-500" style={{ width: `${Math.min(100, Math.max(0, feature.share))}%` }} />
              </div>
              <p className="mt-1 text-xs text-ink-500">{feature.sessions.toLocaleString("vi-VN")} phiên</p>
            </li>
          );
        })}
        {!features.length ? <li className="rounded-xl border border-dashed border-soft px-4 py-6 text-sm text-ink-500">Chưa có page view được ghi nhận trong kỳ.</li> : null}
      </ol>
    </Card>
  );
}
