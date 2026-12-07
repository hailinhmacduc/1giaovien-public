"use client";

import React, { useState } from "react";
import { Ban, Check, Copy, Gift, Plus, RefreshCw } from "../ui/icons.js";
import type { AdminPromotionCode, AdminPromotionPlan } from "../../lib/admin/admin-promotion-code-service.js";

const PLAN_LABEL: Record<AdminPromotionPlan, string> = { lite: "Lite", medium: "Standard", pro: "Pro", max: "Team" };

function dateLabel(value: string | null): string { return value ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(value)) : "Không đặt hạn"; }

const ERROR_LABEL: Record<string, string> = {
  code_taken: "Mã này đã có người dùng — hãy đặt mã khác.",
  invalid_input: "Mã chỉ gồm chữ, số, dấu - và _ (từ 4 đến 64 ký tự).",
};
/** [used, remaining] — an older row without the column reads as unlimited. */
function usageLabels(code: AdminPromotionCode): [string, string] {
  const limit = code.maxRedemptions ?? null;
  const used = code.redeemedCount.toLocaleString("vi-VN");
  if (limit === null) return [`${used} tài khoản`, "Không giới hạn"];
  return [`${used} / ${limit.toLocaleString("vi-VN")} tài khoản`, code.redeemedCount >= limit ? "Đã hết lượt" : `Còn ${(limit - code.redeemedCount).toLocaleString("vi-VN")} lượt`];
}

function errorLabel(code: string, fallback: string): string { return ERROR_LABEL[code] ?? fallback; }

export function AdminReusablePromotionCodes({ initialCodes = [], canManage = false }: { initialCodes?: AdminPromotionCode[]; canManage?: boolean }): JSX.Element {
  const [codes, setCodes] = useState(initialCodes);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [plan, setPlan] = useState<AdminPromotionPlan>("pro");
  const [durationDays, setDurationDays] = useState("30");
  const [expiresAt, setExpiresAt] = useState("");
  const [customCode, setCustomCode] = useState("");
  const [maxRedemptions, setMaxRedemptions] = useState("");
  const [regenerateFor, setRegenerateFor] = useState<AdminPromotionCode | null>(null);
  const [regenerateCodeInput, setRegenerateCodeInput] = useState("");
  const [createdCode, setCreatedCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  async function createCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/admin/promotion-codes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), plan, durationDays: Number(durationDays), expiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59.999+07:00`).toISOString() : null, code: customCode.trim() ? customCode.trim() : null, maxRedemptions: maxRedemptions.trim() ? Number(maxRedemptions) : null }) });
      const payload = await response.json().catch(() => null) as { promotionCode?: AdminPromotionCode; code?: string; error?: string } | null;
      if (!response.ok || !payload?.promotionCode || !payload.code) throw new Error(payload?.error ?? "promotion_code_create_failed");
      setCodes((current) => [payload.promotionCode as AdminPromotionCode, ...current]);
      setCreatedCode(payload.code);
      setCopiedKey(null);
      setName("");
      setCustomCode("");
      setMaxRedemptions("");
      setOpen(false);
    } catch (caught) { setError(caught instanceof Error ? errorLabel(caught.message, "Không thể tạo mã khuyến mại.") : "Không thể tạo mã khuyến mại."); }
    finally { setBusy(false); }
  }

  async function disableCode(code: AdminPromotionCode) {
    if (busy || code.status === "disabled") return;
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/admin/promotion-codes", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: code.id, status: "disabled" }) });
      const payload = await response.json().catch(() => null) as { promotionCode?: AdminPromotionCode; error?: string } | null;
      if (!response.ok || !payload?.promotionCode) throw new Error(payload?.error ?? "promotion_code_update_failed");
      setCodes((current) => current.map((item) => item.id === code.id ? payload.promotionCode as AdminPromotionCode : item));
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Không thể thu hồi mã khuyến mại."); }
    finally { setBusy(false); }
  }

  async function copyCode(value: string | null, key: string) {
    if (!value) return;
    try { await navigator.clipboard?.writeText(value); setCopiedKey(key); } catch { setCopiedKey(null); setError("Trình duyệt không cho sao chép — hãy bôi đen mã để copy."); }
  }

  async function regenerateCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = regenerateFor;
    if (busy || !target) return;
    setBusy(true); setError(null);
    try {
      const desired = regenerateCodeInput.trim();
      const response = await fetch("/api/admin/promotion-codes", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(desired ? { id: target.id, regenerate: true, code: desired } : { id: target.id, regenerate: true }) });
      const payload = await response.json().catch(() => null) as { promotionCode?: AdminPromotionCode; error?: string } | null;
      if (!response.ok || !payload?.promotionCode) throw new Error(payload?.error ?? "promotion_code_update_failed");
      setCodes((current) => current.map((item) => item.id === target.id ? payload.promotionCode as AdminPromotionCode : item));
      setCopiedKey(null);
      setRegenerateFor(null);
      setRegenerateCodeInput("");
    } catch (caught) { setError(caught instanceof Error ? errorLabel(caught.message, "Không thể tạo lại mã khuyến mại.") : "Không thể tạo lại mã khuyến mại."); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="reusable-promotion-codes-title" className="mt-6 overflow-hidden rounded-2xl border border-canvas-200 bg-canvas-50 shadow-sm">
    <div className="flex flex-col gap-4 border-b border-canvas-200 px-4 py-4 sm:flex-row sm:items-end sm:justify-between sm:px-5">
      <div><div className="flex items-center gap-2"><Gift className="h-5 w-5 text-brand-600" aria-hidden="true" /><h2 id="reusable-promotion-codes-title" className="text-base font-semibold text-ink-900">Mã khuyến mại dùng nhiều tài khoản</h2></div><p className="mt-1 max-w-2xl text-sm leading-6 text-ink-500">Một mã dùng được cho nhiều giáo viên đã kích hoạt; mỗi tài khoản chỉ dùng một lần.</p></div>
      {canManage ? <button type="button" onClick={() => { setOpen(true); setCreatedCode(null); setError(null); }} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700"><Plus className="h-4 w-4" aria-hidden="true" />Tạo mã khuyến mại</button> : null}
    </div>
    {error ? <p role="alert" className="mx-4 mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:mx-5">{error}</p> : null}
    {createdCode ? <div className="mx-4 mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 sm:mx-5"><p className="text-xs font-semibold uppercase tracking-[0.12em] text-emerald-700">Mã mới</p><code className="mt-2 block break-all rounded-lg bg-white px-3 py-3 text-center text-lg font-bold tracking-[0.08em] text-ink-900">{createdCode}</code><button type="button" onClick={() => void copyCode(createdCode, "created")} className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white"><Copy className="h-4 w-4" aria-hidden="true" />{copiedKey === "created" ? "Đã sao chép" : "Sao chép mã"}</button></div> : null}
    {codes.length === 0 ? <div className="px-5 py-8 text-center text-sm text-ink-500">Chưa có mã khuyến mại.</div> : <div className="overflow-x-auto"><table className="min-w-[760px] w-full text-left text-sm"><thead className="bg-canvas-100/70 text-xs uppercase tracking-[0.08em] text-ink-500"><tr><th className="px-5 py-3 font-semibold">Chương trình</th><th className="px-5 py-3 font-semibold">Gói / thời hạn</th><th className="px-5 py-3 font-semibold">Lượt dùng</th><th className="px-5 py-3 font-semibold">Trạng thái</th><th className="px-5 py-3 text-right font-semibold">Thao tác</th></tr></thead><tbody className="divide-y divide-canvas-200">{codes.map((code) => <tr key={code.id}><td className="px-5 py-4"><p className="font-semibold text-ink-900">{code.name}</p><p className="mt-1 text-xs text-ink-500">{code.code ? "Hạn nhập" : `${code.codeLabel} · hạn nhập`} {dateLabel(code.expiresAt)}</p>{code.code ? <div className="mt-2 flex flex-wrap items-center gap-2"><code className="select-all break-all rounded-md bg-white px-2 py-1 font-mono text-xs font-semibold tracking-[0.04em] text-ink-900 ring-1 ring-canvas-200">{code.code}</code><button type="button" onClick={() => void copyCode(code.code, code.id)} aria-label={`Sao chép mã ${code.name}`} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-brand-50 px-2.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100"><Copy className="h-3.5 w-3.5" aria-hidden="true" />{copiedKey === code.id ? "Đã sao chép" : "Sao chép"}</button></div> : canManage ? <div className="mt-2 flex flex-wrap items-center gap-2"><span className="text-xs text-amber-700">Mã tạo trước khi hệ thống lưu bản sao — không xem lại được.</span><button type="button" disabled={busy} onClick={() => { setRegenerateFor(code); setRegenerateCodeInput(""); setError(null); }} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-canvas-300 px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-canvas-100 disabled:opacity-60"><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />Tạo lại mã để copy</button></div> : null}</td><td className="px-5 py-4"><p className="font-semibold text-ink-900">{PLAN_LABEL[code.plan]}</p><p className="mt-1 text-xs text-ink-500">{code.durationDays} ngày</p></td><td className="px-5 py-4">{usageLabels(code).map((label, index) => index === 0 ? <p key={label} className="font-semibold text-ink-900">{label}</p> : <p key={label} className="mt-1 text-xs text-ink-500">{label}</p>)}</td><td className="px-5 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${code.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-canvas-100 text-ink-500"}`}>{code.status === "active" ? "Đang hoạt động" : "Đã tắt"}</span></td><td className="px-5 py-4 text-right">{canManage && code.status === "active" ? <button type="button" onClick={() => void disableCode(code)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"><Ban className="h-4 w-4" aria-hidden="true" />Tắt mã</button> : <Check className="ml-auto h-4 w-4 text-emerald-600" aria-label="Không có thao tác" />}</td></tr>)}</tbody></table></div>}
    {open ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/30 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}><div role="dialog" aria-modal="true" aria-labelledby="reusable-promotion-dialog-title" className="w-full max-w-md rounded-2xl border border-canvas-200 bg-canvas-50 p-6 shadow-2xl"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Khuyến mại</p><h3 id="reusable-promotion-dialog-title" className="mt-1 text-xl font-semibold text-ink-900">Tạo mã khuyến mại</h3></div><button type="button" onClick={() => setOpen(false)} className="rounded-lg px-2 py-1 text-sm text-ink-500 hover:bg-canvas-100">Đóng</button></div><form className="mt-5 space-y-4" onSubmit={(event) => void createCode(event)}><label className="block text-sm font-medium text-ink-700">Tên chương trình<input aria-label="Tên chương trình" value={name} onChange={(event) => setName(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-canvas-300 bg-white px-3 text-sm" placeholder="VD: Tặng Pro 1 tháng" required /></label><label className="block text-sm font-medium text-ink-700">Gói được tặng<select aria-label="Gói khuyến mại" value={plan} onChange={(event) => setPlan(event.target.value as AdminPromotionPlan)} className="mt-2 h-11 w-full rounded-xl border border-canvas-300 bg-white px-3 text-sm">{Object.entries(PLAN_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="block text-sm font-medium text-ink-700">Thời lượng (ngày)<input aria-label="Thời lượng khuyến mại" type="number" min="1" max="3650" value={durationDays} onChange={(event) => setDurationDays(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-canvas-300 bg-white px-3 text-sm" required /></label><label className="block text-sm font-medium text-ink-700">Giới hạn số lượt dùng (không bắt buộc)<input aria-label="Giới hạn số lượt dùng" type="number" min="1" max="1000000" value={maxRedemptions} onChange={(event) => setMaxRedemptions(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-canvas-300 bg-white px-3 text-sm" placeholder="Bỏ trống = không giới hạn" /><span className="mt-1 block text-xs font-normal text-ink-500">Đủ số tài khoản này thì mã ngừng áp dụng.</span></label><label className="block text-sm font-medium text-ink-700">Mã tự đặt (không bắt buộc)<input aria-label="Mã tự đặt" value={customCode} onChange={(event) => setCustomCode(event.target.value.toUpperCase())} className="mt-2 h-11 w-full rounded-xl border border-canvas-300 bg-white px-3 font-mono text-sm uppercase tracking-[0.06em]" placeholder="VD: 1GVZALO2026" maxLength={64} /><span className="mt-1 block text-xs font-normal text-ink-500">4–64 ký tự, chỉ chữ, số, dấu - và _. Bỏ trống thì hệ thống tự sinh mã.</span></label><label className="block text-sm font-medium text-ink-700">Hạn nhập mã (không bắt buộc)<input aria-label="Hạn nhập mã khuyến mại" type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-canvas-300 bg-white px-3 text-sm" /></label><div className="flex justify-end gap-3"><button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700">Hủy</button><button type="submit" disabled={busy} className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Đang tạo…" : "Tạo mã"}</button></div></form></div></div> : null}
    {regenerateFor ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/30 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setRegenerateFor(null); }}><div role="dialog" aria-modal="true" aria-labelledby="regenerate-promotion-dialog-title" className="w-full max-w-md rounded-2xl border border-canvas-200 bg-canvas-50 p-6 shadow-2xl"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Khuyến mại</p><h3 id="regenerate-promotion-dialog-title" className="mt-1 text-xl font-semibold text-ink-900">Tạo lại mã cho “{regenerateFor.name}”</h3></div><button type="button" onClick={() => setRegenerateFor(null)} className="rounded-lg px-2 py-1 text-sm text-ink-500 hover:bg-canvas-100">Đóng</button></div><p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-800">Mã cũ sẽ ngừng dùng được. Tài khoản đã dùng mã cũ vẫn không dùng lại mã mới được.</p><form className="mt-4 space-y-4" onSubmit={(event) => void regenerateCode(event)}><label className="block text-sm font-medium text-ink-700">Mã muốn đặt (không bắt buộc)<input aria-label="Mã muốn đặt" value={regenerateCodeInput} onChange={(event) => setRegenerateCodeInput(event.target.value.toUpperCase())} className="mt-2 h-11 w-full rounded-xl border border-canvas-300 bg-white px-3 font-mono text-sm uppercase tracking-[0.06em]" placeholder="VD: 1GVZALO2026" maxLength={64} /><span className="mt-1 block text-xs font-normal text-ink-500">4–64 ký tự, chỉ chữ, số, dấu - và _. Bỏ trống thì hệ thống tự sinh mã.</span></label><div className="flex justify-end gap-3"><button type="button" onClick={() => setRegenerateFor(null)} className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700">Hủy</button><button type="submit" disabled={busy} className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Đang tạo…" : "Tạo mã mới"}</button></div></form></div></div> : null}
  </section>;
}
