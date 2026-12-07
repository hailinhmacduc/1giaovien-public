import React from "react";
import { Activity, BarChart3, Bot, Users } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import type { AdminAiQuotaSnapshot } from "../../lib/admin/mock-data.js";

const formatNumber = (value: number) => value.toLocaleString("vi-VN");

const EMPTY_QUOTA: AdminAiQuotaSnapshot = { totalTokens: 0, totalRequests: 0, providers: [], users: [] };

export function AdminAiQuota({ snapshot = EMPTY_QUOTA, rangeLabel = "hôm nay", freshnessLabel }: { snapshot?: AdminAiQuotaSnapshot; rangeLabel?: string; freshnessLabel?: string }): JSX.Element {
  const averageTokens = snapshot.totalRequests ? Math.round(snapshot.totalTokens / snapshot.totalRequests) : 0;
  const userCount = snapshot.totalUsers ?? snapshot.users.length;

  return (
    <Card decor aria-labelledby="ai-quota-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Quota AI</p>
          <h2 id="ai-quota-title" className="mt-1 text-lg font-semibold text-ink-900">Quota AI {rangeLabel}</h2>
          <p className="mt-1 max-w-xl text-sm text-ink-500">Đo lượng token AI mà người dùng đã sử dụng trong kỳ, theo giờ Việt Nam (GMT+7).</p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full bg-jade-50 px-3 py-1 text-xs font-semibold text-jade-700">
          <span className="h-2 w-2 rounded-full bg-jade-500" aria-hidden="true" />
          {freshnessLabel ?? "Cập nhật hôm nay"}
        </span>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-brand-100 bg-brand-50/60 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-brand-700"><Bot className="h-4 w-4" aria-hidden="true" />Token đã dùng</div>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-ink-900">{formatNumber(snapshot.totalTokens)}</p>
          <p className="mt-1 text-xs text-ink-500">tổng trong ngày</p>
        </div>
        <div className="rounded-xl border border-jade-100 bg-jade-50/60 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-jade-700"><Activity className="h-4 w-4" aria-hidden="true" />Lượt gọi AI</div>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-ink-900">{formatNumber(snapshot.totalRequests)}</p>
          <p className="mt-1 text-xs text-ink-500">lượt gọi đã ghi nhận</p>
        </div>
        <div className="rounded-xl border border-gold-100 bg-gold-50/60 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gold-700"><BarChart3 className="h-4 w-4" aria-hidden="true" />Trung bình / lượt</div>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-ink-900">{formatNumber(averageTokens)}</p>
          <p className="mt-1 text-xs text-ink-500">token mỗi request</p>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <section aria-labelledby="ai-provider-title">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Nhà cung cấp</p>
              <h3 id="ai-provider-title" className="mt-1 text-base font-semibold text-ink-900">Phân bổ token theo model</h3>
            </div>
          </div>
          <ul className="mt-4 space-y-4" aria-label="Phân bổ token theo nhà cung cấp AI">
            {snapshot.providers.length ? snapshot.providers.map((provider) => (
              <li key={provider.id}>
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-semibold text-ink-900">{provider.name}</span>
                  <span className="font-semibold text-ink-700">{provider.share.toLocaleString("vi-VN")}%</span>
                </div>
                <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-canvas-200" role="progressbar" aria-label={`${provider.name}: ${provider.share.toLocaleString("vi-VN")}%`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={provider.share}>
                  <div className={`h-full rounded-full ${provider.id === "9router" ? "bg-brand-500" : "bg-jade-500"}`} style={{ width: `${provider.share}%` }} />
                </div>
                <div className="mt-1 flex justify-between gap-3 text-xs text-ink-500"><span>{formatNumber(provider.tokens)} token</span><span>{formatNumber(provider.requests)} lượt gọi</span></div>
              </li>
            )) : <li className="rounded-xl border border-dashed border-soft px-4 py-6 text-sm text-ink-500">Chưa có lượt gọi AI trong kỳ.</li>}
          </ul>
        </section>

        <section aria-labelledby="ai-users-title">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Người dùng</p>
              <h3 id="ai-users-title" className="mt-1 text-base font-semibold text-ink-900">Người dùng theo token</h3>
              <p className="mt-1 text-xs text-ink-500">{userCount ? `${formatNumber(userCount)} tài khoản đã gọi AI trong kỳ` : "Chưa có tài khoản nào gọi AI trong kỳ"}</p>
            </div>
            <Users className="h-5 w-5 text-brand-600" aria-hidden="true" />
          </div>
          <div className="mt-3 max-h-80 overflow-y-auto overflow-x-visible pr-1">
            <table className="w-full text-left text-sm" aria-label="Mức dùng token của người dùng">
              <thead className="hidden border-b border-canvas-200 text-xs uppercase tracking-wide text-ink-500 sm:table-header-group">
                <tr><th className="px-2 py-2.5 font-semibold">Người dùng</th><th className="px-2 py-2.5 text-right font-semibold">Token</th><th className="px-2 py-2.5 text-right font-semibold">Lượt gọi</th></tr>
              </thead>
              <tbody className="block space-y-2 sm:table-row-group sm:divide-y sm:divide-canvas-200">
                {snapshot.users.map((user, index) => (
                  <tr key={user.id} className="block rounded-xl border border-canvas-200 bg-canvas-50 p-2.5 sm:table-row sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0">
                    <td className="block px-0 py-1 sm:table-cell sm:px-2 sm:py-2.5"><div className="flex items-center gap-2"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-[10px] font-bold text-brand-700">{user.initials}</span><div className="min-w-0"><p className="truncate font-semibold text-ink-900"><span className="mr-1.5 text-xs text-ink-400">{index + 1}</span>{user.name}</p><p className="text-xs text-ink-500">{user.provider}</p></div></div></td>
                    <td className="block px-0 py-1 text-right font-semibold text-ink-700 sm:table-cell sm:px-2 sm:py-2.5"><span className="float-left text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Token</span>{formatNumber(user.tokens)}</td>
                    <td className="block px-0 py-1 text-right text-ink-600 sm:table-cell sm:px-2 sm:py-2.5"><span className="float-left text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Lượt gọi</span>{formatNumber(user.requests)}</td>
                  </tr>
                ))}
                {!snapshot.users.length ? <tr><td colSpan={3} className="px-2 py-6 text-center text-sm text-ink-500">Chưa có dữ liệu token theo người dùng.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Card>
  );
}
