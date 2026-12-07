"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CalendarBlank,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Gift,
  Info,
  MessageSquare,
  Save,
  ShieldCheck,
  Sparkles,
  Ticket,
} from "../ui/icons.js";
import { FacebookMark, ZaloMark } from "../ui/brand-icons.js";
import { DEFAULT_ACTIVATION_PROMOTION_DRAFT, type ActivationPromotionDraft } from "../../lib/activation-promotion-config.js";

type CampaignStage = "live" | "scheduled" | "ended";
export type PromoDraft = ActivationPromotionDraft;
export type { CampaignStage };
const DEFAULT_PROMO: PromoDraft = DEFAULT_ACTIVATION_PROMOTION_DRAFT;

const STAGE_LABELS: Record<CampaignStage, string> = {
  live: "Đang diễn ra",
  scheduled: "Sắp diễn ra",
  ended: "Đã kết thúc",
};

function formatDate(value: string): string {
  if (!value) return "Chưa đặt";
  const date = new Date(`${value}T00:00:00+07:00`);
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(date);
}

function statusTone(stage: CampaignStage, enabled: boolean): string {
  if (!enabled) return "border-canvas-300 bg-canvas-100 text-ink-500";
  if (stage === "live") return "border-jade-200 bg-jade-50 text-jade-700";
  if (stage === "scheduled") return "border-gold-200 bg-gold-100 text-gold-800";
  return "border-canvas-300 bg-canvas-100 text-ink-500";
}

function FieldLabel({
  children,
  htmlFor,
  hint,
}: {
  children: React.ReactNode;
  htmlFor: string;
  hint?: string;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={htmlFor} className="text-sm font-semibold text-ink-800">
        {children}
      </label>
      {hint ? <span className="text-xs text-ink-400">{hint}</span> : null}
    </div>
  );
}

function FieldInput({
  id,
  value,
  onChange,
  type = "text",
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "date" | "url";
  placeholder?: string;
}): JSX.Element {
  return (
    <input
      id={id}
      type={type}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      className="mt-2 h-11 w-full rounded-xl border border-canvas-300 bg-canvas-50 px-3.5 text-sm text-ink-900 outline-none transition placeholder:text-ink-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
    />
  );
}

function FieldTextarea({
  id,
  value,
  onChange,
  rows = 3,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
}): JSX.Element {
  return (
    <textarea
      id={id}
      value={value}
      rows={rows}
      onChange={(event) => onChange(event.target.value)}
      className="mt-2 w-full resize-y rounded-xl border border-canvas-300 bg-canvas-50 px-3.5 py-3 text-sm leading-6 text-ink-900 outline-none transition placeholder:text-ink-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
    />
  );
}

function CampaignStatusPill({ stage }: { stage: CampaignStage }): JSX.Element {
  const tone = stage === "live"
    ? "border-jade-200 bg-jade-50 text-jade-700"
    : stage === "scheduled"
      ? "border-gold-200 bg-gold-100 text-gold-800"
      : "border-canvas-300 bg-canvas-100 text-ink-500";
  const dot = stage === "live" ? "bg-jade-600" : stage === "scheduled" ? "bg-gold-600" : "bg-ink-400";
  const label = STAGE_LABELS[stage];

  return (
    <span
      role="status"
      aria-label={`Trạng thái chương trình: ${label}`}
      className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold ${tone}`}
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
      {label}
    </span>
  );
}

function PreviewAppBackdrop({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div className="relative min-h-[700px] overflow-hidden rounded-2xl border border-canvas-300 bg-canvas-100 shadow-inner sm:min-h-[750px]">
      <div className="pointer-events-none absolute inset-0 opacity-60" aria-hidden="true">
        <div className="absolute inset-y-0 left-0 w-[27%] border-r border-canvas-200 bg-canvas-50/90 p-3 sm:p-4">
          <div className="h-7 w-24 rounded-md bg-brand-100" />
          <div className="mt-8 space-y-2">
            {["Tổng quan", "Soạn giáo án", "Thư viện", "Thời khoá biểu", "Cài đặt"].map((item, index) => (
              <div key={item} className={`flex items-center gap-2 rounded-lg px-2 py-2 text-[10px] font-semibold sm:text-xs ${index === 0 ? "bg-brand-50 text-brand-700" : "text-ink-400"}`}>
                <span className="h-4 w-4 rounded bg-canvas-200" />
                {item}
              </div>
            ))}
          </div>
        </div>
        <div className="ml-[27%] p-4 sm:p-6">
          <div className="h-8 w-48 rounded-full bg-canvas-200" />
          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {["AI lập giáo án", "Học liệu gần đây", "Lịch tuần", "Gợi ý hôm nay"].map((item) => (
              <div key={item} className="rounded-xl border border-canvas-200 bg-canvas-50 p-4">
                <div className="h-3 w-20 rounded bg-canvas-200" />
                <div className="mt-4 h-16 rounded-lg bg-brand-50" />
                <p className="mt-3 text-[10px] text-ink-400 sm:text-xs">{item}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="absolute inset-0 bg-ink-950/35 backdrop-blur-[2px]" aria-hidden="true" />
      <div className="relative z-10 flex min-h-[700px] items-center justify-center p-3 sm:min-h-[750px] sm:p-6">
        {children}
      </div>
    </div>
  );
}

function GatePreview({
  draft,
  stage,
}: {
  draft: PromoDraft;
  stage: CampaignStage;
}): JSX.Element {
  const live = draft.enabled && stage === "live";

  return (
    <div className="w-full max-w-[500px] overflow-hidden rounded-[1.6rem] border border-canvas-200 bg-canvas-50 shadow-2xl">
      <div className="bg-brand-600 px-5 py-6 text-white sm:px-7 sm:py-7">
        <div className="flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/15">
            {live ? <Gift className="h-6 w-6" aria-hidden="true" /> : <ShieldCheck className="h-6 w-6" aria-hidden="true" />}
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-brand-100">
              {live ? "Ưu đãi dành cho giáo viên" : "Bản quyền 1giaovien"}
            </p>
            <h2 className="mt-2 text-xl font-bold leading-tight tracking-[-0.02em] sm:text-2xl">
              {live ? draft.headline : "Bạn đã có mã kích hoạt chưa?"}
            </h2>
            <p className="mt-2 text-sm leading-6 text-brand-50">
              {live ? draft.description : "Tài khoản của bạn chưa có gói sử dụng. Kích hoạt mã hoặc chọn một gói để bắt đầu."}
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-4 px-5 py-5 sm:px-7 sm:py-6">
        {draft.enabled ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-canvas-200 bg-canvas-50 px-3 py-2.5">
            <CampaignStatusPill stage={stage} />
            <span className="text-xs font-medium text-ink-500">{formatDate(draft.startDate)} → {formatDate(draft.endDate)}</span>
          </div>
        ) : null}
        <div>
          <label htmlFor="preview-code" className="flex items-center gap-2 text-sm font-semibold text-ink-800">
            <Ticket className="h-4 w-4 text-brand-600" aria-hidden="true" /> Mã kích hoạt
          </label>
          <input
            id="preview-code"
            aria-label="Mã kích hoạt trong preview"
            placeholder="VD: 1GV-PRO-2026-ABCD"
            className="mt-2 h-11 w-full rounded-xl border border-canvas-300 bg-canvas-50 px-3.5 text-sm font-medium uppercase tracking-[0.06em] text-ink-900 outline-none placeholder:normal-case placeholder:tracking-normal focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
        </div>
        <button type="button" className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700">
          <Ticket className="h-4 w-4" aria-hidden="true" /> Kích hoạt mã
        </button>

        <div className="relative flex items-center gap-3 text-[11px] text-ink-400">
          <span className="h-px flex-1 bg-canvas-200" />
          <span>hoặc</span>
          <span className="h-px flex-1 bg-canvas-200" />
        </div>

        {live ? (
          <a href={draft.primaryCtaUrl.trim() || "#"} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-gold-600 px-4 py-3 text-sm font-bold text-ink-900 transition hover:bg-gold-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500">
            <Sparkles className="h-4 w-4" aria-hidden="true" /> {draft.primaryCta}
          </a>
        ) : (
          <>
            <a href="/pricing?from=license" className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-brand-300 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100">
              Mua gói cước <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </a>
            <p className="text-center text-xs leading-5 text-ink-500">Bạn vẫn có thể quay lại sau, nhưng cần một gói đang hoạt động để mở các công cụ soạn bài.</p>
          </>
        )}

        <ContactCtaBlock draft={draft} />

        {live ? (
          <p className="flex items-start gap-2 rounded-xl border border-gold-200 bg-gold-100 px-3 py-2.5 text-xs leading-5 text-gold-900">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> Nội dung này đang lấy từ cấu hình Admin — giáo viên sẽ thấy đúng bản copy đã duyệt.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function ContactCtaBlock({ draft }: { draft: PromoDraft }): JSX.Element | null {
  if (!draft.contactCtaEnabled) return null;

  return (
    <div className="rounded-2xl border border-canvas-200 bg-canvas-100 px-4 py-4">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-500">{draft.contactCtaHeading || "Chưa có mã? Liên hệ với chúng tôi"}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <a href={draft.communityCtaUrl.trim() || "#"} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-canvas-300 bg-canvas-50 px-3 py-2 text-center text-sm font-semibold text-ink-700 transition hover:border-brand-300 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
          <ZaloMark className="h-5 w-5 shrink-0" /> {draft.communityCta}
        </a>
        <a href={draft.facebookCtaUrl.trim() || "#"} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-canvas-300 bg-canvas-50 px-3 py-2 text-center text-sm font-semibold text-ink-700 transition hover:border-brand-300 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
          <FacebookMark className="h-5 w-5 shrink-0" /> {draft.facebookCta}
        </a>
        <a href={draft.adminCtaUrl.trim() || "#"} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-brand-50 px-3 py-2 text-center text-sm font-semibold text-brand-700 transition hover:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 sm:col-span-2">
          <ZaloMark className="h-5 w-5 shrink-0" /> {draft.adminCta}
        </a>
      </div>
    </div>
  );
}

export function ActivationPromoMockup({
  initialDraft = DEFAULT_PROMO,
  initialStage = "live",
  onSave,
  savedLabel = "Đã lưu bản nháp",
}: {
  initialDraft?: PromoDraft;
  initialStage?: CampaignStage;
  onSave?: (draft: PromoDraft) => Promise<void> | void;
  savedLabel?: string;
}): JSX.Element {
  const [draft, setDraft] = useState<PromoDraft>(initialDraft);
  const [stage, setStage] = useState<CampaignStage>(initialStage);
  const [saveState, setSaveState] = useState<"idle" | "saved" | "error">("idle");

  useEffect(() => {
    setDraft(initialDraft);
    setStage(initialStage);
    setSaveState("idle");
  }, [initialDraft, initialStage]);

  const effectiveLabel = useMemo(() => {
    if (!draft.enabled) return "Đang tắt";
    return STAGE_LABELS[stage];
  }, [draft.enabled, stage]);

  const updateDraft = <K extends keyof PromoDraft>(key: K, value: PromoDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setSaveState("idle");
  };

  const saveDraft = async () => {
    if (!onSave) {
      setSaveState("saved");
      return;
    }
    try {
      await onSave?.(draft);
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  };

  return (
    <div className="min-w-0 max-w-full">
      <header className="flex flex-col gap-4 border-b border-canvas-200 pb-5 sm:flex-row sm:items-end sm:justify-between sm:pb-6">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold-700">ADMIN CONSOLE · KHUYẾN MÃI</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-ink-900 sm:text-4xl">Khuyến mãi &amp; mã kích hoạt</h1>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-gold-200 bg-gold-100 px-2.5 py-1 text-xs font-semibold text-gold-800">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Đang chỉnh sửa
            </span>
          </div>
          <p className="mt-3 max-w-3xl text-sm leading-6 text-ink-600 sm:text-base">
            Điều khiển thông điệp xuất hiện khi giáo viên chưa có bản quyền. Nội dung cập nhật bên trái sẽ phản chiếu ngay ở popup bên phải.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs text-ink-500">
          <Clock className="h-4 w-4" aria-hidden="true" /> Múi giờ: Asia/Ho_Chi_Minh
        </div>
      </header>

      <section className="mt-5 flex flex-col gap-4 rounded-2xl border border-brand-200 bg-brand-50 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5" aria-label="Tóm tắt chương trình">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
            <Gift className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Chương trình đang chỉnh</p>
            <p className="mt-1 text-base font-semibold text-ink-900">{draft.name || "Chưa đặt tên chương trình"}</p>
            <p className="mt-1 text-sm text-ink-600">{formatDate(draft.startDate)} → {formatDate(draft.endDate)} · {draft.enabled ? "Tự động hiển thị theo thời gian" : "Đang tắt thủ công"}</p>
          </div>
        </div>
        <span className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${statusTone(stage, draft.enabled)}`}>
          <span className={`h-2 w-2 rounded-full ${draft.enabled && stage === "live" ? "bg-jade-600" : draft.enabled && stage === "scheduled" ? "bg-gold-600" : "bg-ink-300"}`} />
          {effectiveLabel}
        </span>
      </section>

      <div className="mt-6 grid min-w-0 gap-6 xl:grid-cols-[minmax(0,0.9fr)_minmax(520px,1.1fr)]">
        <div className="min-w-0 space-y-5">
          <section className="rounded-2xl border border-canvas-200 bg-canvas-50 p-5 shadow-card sm:p-6" aria-labelledby="campaign-settings-title">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-brand-700"><CalendarBlank className="h-5 w-5" aria-hidden="true" /><span className="text-xs font-bold uppercase tracking-[0.14em]">01 · Lịch chương trình</span></div>
                <h2 id="campaign-settings-title" className="mt-2 text-lg font-semibold text-ink-900">Khi nào ưu đãi được hiển thị?</h2>
                <p className="mt-1 text-sm leading-6 text-ink-500">Popup tự chuyển về layout gói cước khi chương trình hết hạn.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Bật chương trình"
                aria-checked={draft.enabled}
                onClick={() => updateDraft("enabled", !draft.enabled)}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${draft.enabled ? "bg-brand-600" : "bg-ink-300"}`}
              >
                <span className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${draft.enabled ? "translate-x-5" : "translate-x-0"}`} />
              </button>
            </div>

            <div className="mt-5">
              <FieldLabel htmlFor="campaign-name" hint="Hiển thị trong Admin">Tên chương trình</FieldLabel>
              <FieldInput id="campaign-name" value={draft.name} onChange={(value) => updateDraft("name", value)} />
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div><FieldLabel htmlFor="campaign-start">Bắt đầu từ</FieldLabel><FieldInput id="campaign-start" type="date" value={draft.startDate} onChange={(value) => updateDraft("startDate", value)} /></div>
              <div><FieldLabel htmlFor="campaign-end">Kết thúc lúc</FieldLabel><FieldInput id="campaign-end" type="date" value={draft.endDate} onChange={(value) => updateDraft("endDate", value)} /></div>
            </div>

            <div className="mt-5 border-t border-canvas-200 pt-5">
              <div className="flex items-center gap-2"><EyeStateIcon /><p className="text-sm font-semibold text-ink-800">Trạng thái xem trước</p></div>
              <p className="mt-1 text-xs leading-5 text-ink-500">Chỉ đổi màn hình preview, không thay đổi lịch đã cài.</p>
              <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="Chọn trạng thái preview">
                {(Object.keys(STAGE_LABELS) as CampaignStage[]).map((item) => (
                  <button key={item} type="button" onClick={() => setStage(item)} className={`rounded-xl border px-2 py-2.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${stage === item ? "border-brand-400 bg-brand-50 text-brand-700" : "border-canvas-300 bg-canvas-50 text-ink-600 hover:border-brand-200"}`}>
                    {STAGE_LABELS[item]}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-canvas-200 bg-canvas-50 p-5 shadow-card sm:p-6" aria-labelledby="copy-settings-title">
            <div className="flex items-center gap-2 text-brand-700"><MessageSquare className="h-5 w-5" aria-hidden="true" /><span className="text-xs font-bold uppercase tracking-[0.14em]">02 · Nội dung popup</span></div>
            <h2 id="copy-settings-title" className="mt-2 text-lg font-semibold text-ink-900">Viết lời mời theo từng đợt</h2>
            <p className="mt-1 text-sm leading-6 text-ink-500">Giữ câu ngắn, rõ hành động; tên và link CTA sẽ phản chiếu ngay ở popup.</p>

            <div className="mt-5"><FieldLabel htmlFor="promo-headline" hint="Nên viết IN HOA">Tiêu đề popup</FieldLabel><FieldInput id="promo-headline" value={draft.headline} onChange={(value) => updateDraft("headline", value)} /></div>
            <div className="mt-4"><FieldLabel htmlFor="promo-description">Mô tả popup</FieldLabel><FieldTextarea id="promo-description" value={draft.description} onChange={(value) => updateDraft("description", value)} /></div>
            <div className="mt-4"><FieldLabel htmlFor="promo-primary">CTA chính</FieldLabel><FieldInput id="promo-primary" value={draft.primaryCta} onChange={(value) => updateDraft("primaryCta", value)} /></div>
            <div className="mt-3"><FieldLabel htmlFor="promo-primary-url" hint="Mở tab mới">Link CTA chính</FieldLabel><FieldInput id="promo-primary-url" type="url" value={draft.primaryCtaUrl} onChange={(value) => updateDraft("primaryCtaUrl", value)} placeholder="https://..." /></div>
          </section>

          <section className="rounded-2xl border border-canvas-200 bg-canvas-50 p-5 shadow-card sm:p-6" aria-labelledby="contact-settings-title">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-brand-700"><MessageSquare className="h-5 w-5" aria-hidden="true" /><span className="text-xs font-bold uppercase tracking-[0.14em]">03 · CTA liên hệ</span></div>
                <h2 id="contact-settings-title" className="mt-2 text-lg font-semibold text-ink-900">Kênh liên hệ luôn hiển thị</h2>
                <p className="mt-1 text-sm leading-6 text-ink-500">Nhóm nút này vẫn hiện khi chương trình hết hạn hoặc đang tắt.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Hiển thị CTA liên hệ ngoài chương trình"
                aria-checked={draft.contactCtaEnabled}
                onClick={() => updateDraft("contactCtaEnabled", !draft.contactCtaEnabled)}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${draft.contactCtaEnabled ? "bg-brand-600" : "bg-ink-300"}`}
              >
                <span className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${draft.contactCtaEnabled ? "translate-x-5" : "translate-x-0"}`} />
              </button>
            </div>

            <div className="mt-5"><FieldLabel htmlFor="promo-contact-heading" hint="Hiển thị mọi trạng thái">Tiêu đề khu vực CTA</FieldLabel><FieldInput id="promo-contact-heading" value={draft.contactCtaHeading} onChange={(value) => updateDraft("contactCtaHeading", value)} /></div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="promo-community">Tên nút Cộng đồng Zalo</FieldLabel>
                <FieldInput id="promo-community" value={draft.communityCta} onChange={(value) => updateDraft("communityCta", value)} />
                <div className="mt-3"><FieldLabel htmlFor="promo-community-url" hint="Mở tab mới">Link Cộng đồng Zalo</FieldLabel><FieldInput id="promo-community-url" type="url" value={draft.communityCtaUrl} onChange={(value) => updateDraft("communityCtaUrl", value)} placeholder="https://..." /></div>
              </div>
              <div>
                <FieldLabel htmlFor="promo-facebook">Tên nút Nhóm Facebook</FieldLabel>
                <FieldInput id="promo-facebook" value={draft.facebookCta} onChange={(value) => updateDraft("facebookCta", value)} />
                <div className="mt-3"><FieldLabel htmlFor="promo-facebook-url" hint="Mở tab mới">Link Nhóm Facebook</FieldLabel><FieldInput id="promo-facebook-url" type="url" value={draft.facebookCtaUrl} onChange={(value) => updateDraft("facebookCtaUrl", value)} placeholder="https://..." /></div>
              </div>
              <div>
                <FieldLabel htmlFor="promo-admin">Tên nút Liên hệ Admin</FieldLabel>
                <FieldInput id="promo-admin" value={draft.adminCta} onChange={(value) => updateDraft("adminCta", value)} />
                <div className="mt-3"><FieldLabel htmlFor="promo-admin-url" hint="Mở tab mới">Link Liên hệ Admin</FieldLabel><FieldInput id="promo-admin-url" type="url" value={draft.adminCtaUrl} onChange={(value) => updateDraft("adminCtaUrl", value)} placeholder="https://..." /></div>
              </div>
            </div>
          </section>

          <section className="flex flex-col gap-3 rounded-2xl border border-gold-200 bg-gold-100 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="flex items-start gap-3"><Info className="mt-0.5 h-5 w-5 shrink-0 text-gold-800" aria-hidden="true" /><p className="text-sm leading-6 text-gold-900">Lịch, nội dung và CTA được lưu trong cấu hình Admin. Preview bên phải chỉ mô phỏng trạng thái để kiểm tra trước khi hiển thị cho giáo viên.</p></div>
            <button type="button" onClick={() => void saveDraft()} className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Save className="h-4 w-4" aria-hidden="true" /> {onSave ? "Lưu cấu hình" : "Lưu bản nháp"}</button>
          </section>
          <div role="status" aria-live="polite" className={`flex items-center gap-2 text-sm ${saveState === "saved" ? "text-jade-700" : "text-ink-500"}`}>
            {saveState === "saved" ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <Clock className="h-4 w-4" aria-hidden="true" />}
            {saveState === "saved" ? savedLabel : saveState === "error" ? "Không thể lưu — hãy thử lại" : "Thay đổi chưa được lưu"}
          </div>
        </div>

        <section id="preview-popup" className="min-w-0 xl:sticky xl:top-6 xl:self-start" aria-labelledby="preview-title">
          <div className="rounded-2xl border border-canvas-200 bg-ink-900 p-3 shadow-soft sm:p-4">
            <div className="flex items-center justify-between gap-3 px-1 pb-3 text-white sm:px-2">
              <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-200">04 · Live preview</p><h2 id="preview-title" className="mt-1 text-base font-semibold">Popup giáo viên chưa có bản quyền</h2></div>
              <a href="#preview-popup" className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-2.5 py-2 text-xs font-semibold text-white transition hover:bg-white/10"><ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Mở riêng</a>
            </div>
            <PreviewAppBackdrop><GatePreview draft={draft} stage={stage} /></PreviewAppBackdrop>
            <div className="flex items-center justify-between gap-3 px-2 pt-3 text-xs text-ink-300"><span className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${draft.enabled && stage === "live" ? "bg-jade-500" : "bg-ink-500"}`} /> {effectiveLabel}</span><span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5" aria-hidden="true" /> Cập nhật tức thì</span></div>
          </div>
        </section>
      </div>
    </div>
  );
}

function EyeStateIcon(): JSX.Element {
  return <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-50 text-brand-600" aria-hidden="true"><ShieldCheck className="h-4 w-4" /></span>;
}
