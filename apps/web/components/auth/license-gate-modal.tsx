"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { CheckCircle2, Gift, Loader2, ShieldCheck, Ticket, TriangleAlert } from "../ui/icons.js";
import { FacebookMark, ZaloMark } from "../ui/brand-icons.js";
import {
  draftToPublicConfig,
  LEGACY_ACTIVATION_PROMOTION_DRAFT,
  type ActivationPromotionPublicConfig,
} from "../../lib/activation-promotion-config.js";

/**
 * The contact block is deliberately independent from campaign timing: admins
 * can keep these links visible after a promotion ends or is disabled.
 * Legacy-safe defaults keep the existing gate usable before the migration or
 * optional promotion endpoint is available.
 */
type RedeemResponse = { ok?: boolean; plan?: string; expiresAt?: string | null; error?: string };

function formatCampaignDate(value: string): string {
  if (!value) return "Chưa đặt";
  const date = new Date(`${value}T00:00:00+07:00`);
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" }).format(date);
}

function campaignStatusLabel(promotion: ActivationPromotionPublicConfig): string {
  if (promotion.stage === "live") return "Đang diễn ra";
  if (promotion.stage === "scheduled") return "Sắp diễn ra";
  if (promotion.stage === "ended") return "Đã kết thúc";
  return "Đang tắt";
}

function formatExpiry(value: string | null | undefined): string {
  if (!value) return "không thời hạn";
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(value));
}

function errorMessage(code: string | undefined): string {
  if (code === "activation_code_invalid" || code === "activation_code_used") return "Mã kích hoạt không hợp lệ hoặc đã được sử dụng.";
  if (code === "activation_code_expired") return "Mã kích hoạt đã hết hạn. Hãy kiểm tra lại mã hoặc chọn một gói cước.";
  return "Chưa thể kích hoạt mã lúc này. Vui lòng thử lại.";
}

function CampaignStatusPill({ promotion }: { promotion: ActivationPromotionPublicConfig }): JSX.Element {
  const live = promotion.stage === "live";
  const scheduled = promotion.stage === "scheduled";
  const label = campaignStatusLabel(promotion);
  const tone = live ? "border-jade-200 bg-jade-50 text-jade-700" : scheduled ? "border-gold-200 bg-gold-100 text-gold-800" : "border-canvas-300 bg-canvas-100 text-ink-500";
  const dot = live ? "bg-jade-600" : scheduled ? "bg-gold-600" : "bg-ink-400";
  return <span role="status" aria-label={`Trạng thái chương trình: ${label}`} className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold ${tone}`}><span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />{label}</span>;
}

function ContactCtaBlock({ promotion }: { promotion: ActivationPromotionPublicConfig }): JSX.Element {
  return (
    <div className="rounded-2xl border border-canvas-200 bg-canvas-100 px-4 py-4">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-500">{promotion.contactCtaHeading}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <a href={promotion.communityCtaUrl} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-canvas-300 bg-canvas-50 px-3 py-2 text-center text-sm font-semibold text-ink-700 transition hover:border-brand-300 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><ZaloMark className="h-5 w-5 shrink-0" /> {promotion.communityCta}</a>
        <a href={promotion.facebookCtaUrl} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-canvas-300 bg-canvas-50 px-3 py-2 text-center text-sm font-semibold text-ink-700 transition hover:border-brand-300 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><FacebookMark className="h-5 w-5 shrink-0" /> {promotion.facebookCta}</a>
      </div>
      <a href={promotion.adminCtaUrl} target="_blank" rel="noreferrer noopener" className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-brand-300 bg-brand-50 px-3 py-2 text-center text-sm font-semibold text-brand-700 transition hover:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><ZaloMark className="h-5 w-5 shrink-0" /> {promotion.adminCta}</a>
    </div>
  );
}

export function LicenseGateModal({ userEmail, onActivated }: { userEmail: string; onActivated: (result: RedeemResponse) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [promotion, setPromotion] = useState<ActivationPromotionPublicConfig>(() => draftToPublicConfig(LEGACY_ACTIVATION_PROMOTION_DRAFT, 0, null));

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/activation-promotion", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({})) as { promotion?: ActivationPromotionPublicConfig };
        if (response.ok && payload.promotion) setPromotion(payload.promotion);
      })
      .catch(() => {
        // Legacy-safe defaults remain rendered when the optional campaign
        // endpoint is unavailable or the migration has not been applied.
      });
    return () => controller.abort();
  }, []);

  const livePromotion = promotion.enabled && promotion.stage === "live";

  async function redeem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/license/redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      });
      let payload: RedeemResponse = {};
      try {
        payload = await response.json() as RedeemResponse;
      } catch {
        // Keep the generic message for a non-JSON server response.
      }
      if (!response.ok || !payload.ok) {
        setMessage({ tone: "error", text: errorMessage(payload.error) });
        return;
      }
      setMessage({ tone: "success", text: `Đã kích hoạt gói ${payload.plan ?? "thành công"} · hết hạn ${formatExpiry(payload.expiresAt)}.` });
      setCode("");
      onActivated(payload);
    } catch {
      setMessage({ tone: "error", text: "Không thể kết nối đến máy chủ. Vui lòng thử lại." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink-950/65 px-4 py-6 backdrop-blur-sm" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="license-gate-title" className="w-full max-w-lg overflow-hidden rounded-3xl border border-canvas-200 bg-canvas-50 shadow-2xl">
        <div className="bg-brand-600 px-6 py-7 text-white sm:px-8">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15">{livePromotion ? <Gift className="h-7 w-7" aria-hidden="true" /> : <ShieldCheck className="h-7 w-7" aria-hidden="true" />}</span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-100">{livePromotion ? "Ưu đãi dành cho giáo viên" : "Bản quyền 1giaovien"}</p>
              <h1 id="license-gate-title" className="mt-2 text-2xl font-bold tracking-[-0.02em]">{livePromotion ? promotion.headline : "Bạn đã có mã kích hoạt chưa?"}</h1>
              <p className="mt-2 text-sm leading-6 text-brand-50">{livePromotion ? promotion.description : `Tài khoản ${userEmail || "của bạn"} chưa có gói sử dụng. Kích hoạt mã hoặc chọn một gói để bắt đầu.`}</p>
            </div>
          </div>
        </div>

        <div className="space-y-5 px-6 py-6 sm:px-8 sm:py-7">
          {message ? <p role={message.tone === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-xl px-4 py-3 text-sm leading-6 ${message.tone === "error" ? "border border-red-200 bg-red-50 text-red-700" : "border border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
            {message.tone === "error" ? <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
            <span>{message.text}</span>
          </p> : null}

          <form onSubmit={(event) => void redeem(event)} className="space-y-3">
            <label htmlFor="license-code" className="flex items-center gap-2 text-sm font-semibold text-ink-800"><Ticket className="h-4 w-4 text-brand-600" aria-hidden="true" /> Mã kích hoạt</label>
            <input id="license-code" aria-label="Mã kích hoạt" value={code} onChange={(event) => setCode(event.target.value)} autoComplete="off" spellCheck={false} placeholder="VD: 1GV-PRO-2026-ABCD" className="h-12 w-full rounded-xl border border-canvas-300 bg-canvas-50 px-4 text-base font-medium uppercase tracking-[0.08em] text-ink-900 outline-none transition placeholder:normal-case placeholder:tracking-normal focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
            <button type="submit" disabled={!code.trim() || busy} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60">
              {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Ticket className="h-5 w-5" aria-hidden="true" />}
              {busy ? "Đang kiểm tra mã…" : "Kích hoạt mã"}
            </button>
          </form>

          <div className="relative flex items-center gap-3 text-xs text-ink-400"><span className="h-px flex-1 bg-canvas-200" /><span>hoặc</span><span className="h-px flex-1 bg-canvas-200" /></div>

          {promotion.enabled ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-canvas-200 bg-canvas-50 px-3 py-2.5">
            <CampaignStatusPill promotion={promotion} />
            <span className="text-xs font-medium text-ink-500">{formatCampaignDate(promotion.startDate)} → {formatCampaignDate(promotion.endDate)}</span>
          </div> : null}

          {livePromotion ? <>
            <a href={promotion.primaryCtaUrl} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-gold-600 px-4 py-3 text-sm font-bold text-ink-900 transition hover:bg-gold-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500">{promotion.primaryCta}</a>
          </> : <>
            <Link href="/pricing?from=license" className="inline-flex h-12 w-full items-center justify-center rounded-xl border border-brand-300 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">Mua gói cước</Link>
            <p className="text-center text-xs leading-5 text-ink-500">Bạn vẫn có thể quay lại sau, nhưng cần một gói đang hoạt động để mở các công cụ soạn bài.</p>
          </>}

          {promotion.contactCtaEnabled ? <ContactCtaBlock promotion={promotion} /> : null}
        </div>
      </div>
    </div>
  );
}
