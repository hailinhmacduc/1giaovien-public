"use client";

import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, FileCheck2, FileText, FolderOpen, RefreshCw, Search, Trash2 } from "../ui/icons.js";
import { Modal } from "../ui/modal.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";

type Contribution = {
  id: string;
  title: string;
  status: string;
  visibility: string;
  educationLevel: string;
  grade: number;
  subjectId: string;
  durationMinutes: number;
  revisionId: string | null;
  revisionNo: number | null;
  revisionStatus: string | null;
  sourceFileName?: string;
  moderationSummary?: { note?: string; reasonCode?: string } | null;
  submittedAt?: string | null;
  publishedAt?: string | null;
  currentPublishedRevisionId?: string | null;
  updatedAt?: string;
  summary?: string;
};

type ShareQuota = { used: number; limit: number; periodStart?: string };
type Taxonomy = { levels: Array<{ code: string; nameVi: string }>; subjects: Array<{ id: string; nameVi: string }> };

async function fetchContributions(): Promise<{ items: Contribution[]; quota: ShareQuota }> {
  const response = await fetch("/api/lesson-template-contributions");
  const body = await response.json().catch(() => ({})) as { items?: unknown; quota?: ShareQuota; error?: string };
  if (!response.ok) throw new Error(body.error ?? "Không tải được đóng góp");
  return {
    items: Array.isArray(body.items) ? body.items as Contribution[] : [],
    quota: body.quota && Number.isInteger(body.quota.used) && Number.isInteger(body.quota.limit) ? body.quota : { used: 0, limit: 10 },
  };
}

async function fetchContributionTaxonomy(): Promise<Taxonomy> {
  const response = await fetch("/api/lesson-templates?limit=1");
  if (!response.ok) return { levels: [], subjects: [] };
  const body = await response.json().catch(() => ({})) as { taxonomy?: Partial<Taxonomy> };
  return { levels: body.taxonomy?.levels ?? [], subjects: body.taxonomy?.subjects ?? [] };
}

const LEVEL_FALLBACK: Record<string, string> = { PRIMARY: "Tiểu học", LOWER_SECONDARY: "THCS", UPPER_SECONDARY: "THPT" };
function levelLabel(taxonomy: Taxonomy, code: string): string {
  return taxonomy.levels.find((level) => level.code === code)?.nameVi ?? LEVEL_FALLBACK[code] ?? code;
}
function subjectLabel(taxonomy: Taxonomy, id: string): string {
  return taxonomy.subjects.find((subject) => subject.id === id)?.nameVi ?? "Đang tải môn học…";
}

const statusFilters = [
  ["ALL", "Tất cả"],
  ["DRAFT", "Bản nháp"],
  ["PUBLISHED", "Đã chia sẻ"],
  ["ARCHIVED", "Đã lưu trữ"],
] as const;

type ContributionStatus = (typeof statusFilters)[number][0] | "PENDING_REVIEW" | "NEEDS_CHANGES" | "REJECTED";

export function MyContributions({ initialStatus = "ALL", initialItemId }: { initialStatus?: ContributionStatus; initialItemId?: string }) {
  const [filter, setFilter] = useState<ContributionStatus>(initialStatus);
  const contributionsQuery = useQuery({
    queryKey: queryKeys.lessonTemplateContributions,
    queryFn: fetchContributions,
    staleTime: 0,
    refetchOnMount: "always",
    meta: { persist: false },
  });
  const taxonomyQuery = useQuery({
    queryKey: queryKeys.lessonTemplateTaxonomy,
    queryFn: fetchContributionTaxonomy,
    meta: { persist: false },
  });
  const items = contributionsQuery.data?.items ?? [];
  const quota = contributionsQuery.data?.quota ?? { used: 0, limit: 10 };
  const taxonomy = taxonomyQuery.data ?? { levels: [], subjects: [] };
  const loading = contributionsQuery.isPending;
  const error = contributionsQuery.error instanceof Error ? contributionsQuery.error.message : null;

  const visible = useMemo(() => filter === "ALL" ? items : items.filter((item) => effectiveStatus(item) === filter), [filter, items]);
  const counts = useMemo(() => Object.fromEntries(statusFilters.map(([value]) => [value, value === "ALL" ? items.length : items.filter((item) => effectiveStatus(item) === value).length])), [items]);
  const selected = initialItemId ? items.find((item) => item.id === initialItemId) : undefined;

  return <section className="lesson-template-my-contributions mx-auto max-w-6xl space-y-4 font-sans">
    <header className="flex flex-col justify-between gap-4 rounded-2xl border border-canvas-300 bg-canvas-50 p-5 shadow-sm sm:flex-row sm:items-end sm:p-6">
      <div><a href="/templates" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline"><ArrowRight className="h-3.5 w-3.5 rotate-180" aria-hidden="true" /> Quay lại Thư viện chia sẻ</a><p className="mt-2 text-xs font-semibold uppercase tracking-wide text-brand-600">KHO ĐÓNG GÓP</p><h1 className="mt-2 text-xl font-semibold tracking-tight text-ink-900 sm:text-2xl">Giáo án đã chia sẻ</h1><p className="mt-2 text-sm leading-6 text-ink-500">Xem lại các bản nháp và giáo án đã công khai. Bạn là người quyết định nội dung trước khi chia sẻ.</p></div>
      <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700">Lượt chia sẻ tháng này: {quota.used}/{quota.limit}</span><a href="/templates/contributions?step=source" className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600"><FileText className="h-4 w-4" aria-hidden="true" /> Chia sẻ giáo án</a></div>
    </header>
    {loading && initialItemId ? <div className="rounded-2xl border border-canvas-300 bg-canvas-50 px-5 py-14 text-center text-sm text-ink-500">Đang tải giáo án…</div> : initialItemId && !selected ? <div className="rounded-2xl border border-canvas-300 bg-canvas-50 px-5 py-14 text-center text-sm text-ink-500">Không tìm thấy giáo án này trong kho đóng góp của bạn. <a href="/templates/contributions?status=all" className="font-semibold text-brand-600 hover:underline">Xem tất cả</a></div> : selected ? <ContributionDetail item={selected} taxonomy={taxonomy} onBackHref="/templates/contributions?status=all" /> : <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><Metric icon={FileCheck2} label="Tổng giáo án" value={items.length} /><Metric icon={FileText} label="Bản nháp" value={counts.DRAFT ?? 0} /><Metric icon={CheckCircle2} label="Đã chia sẻ" value={counts.PUBLISHED ?? 0} /><Metric icon={FolderOpen} label="Đã lưu trữ" value={counts.ARCHIVED ?? 0} /></div>
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-canvas-300 bg-canvas-50 p-3"><div className="flex flex-wrap gap-1" role="tablist" aria-label="Lọc đóng góp">{statusFilters.map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={filter === value} onClick={() => setFilter(value)} className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${filter === value ? "bg-brand-50 text-brand-700" : "text-ink-500 hover:bg-canvas-100"}`}>{label}<span className="ml-1 text-[11px] opacity-65">{counts[value] ?? 0}</span></button>)}</div><button type="button" onClick={() => void contributionsQuery.refetch()} className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg border border-canvas-300 px-3 text-xs font-semibold text-ink-700 hover:bg-canvas-100" aria-label="Làm mới đóng góp"><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Làm mới</button></div>
      {loading ? <div className="rounded-2xl border border-canvas-300 bg-canvas-50 px-5 py-14 text-center text-sm text-ink-500">Đang tải đóng góp…</div> : error ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error === "share_quota_exceeded" ? "Bạn đã dùng hết lượt chia sẻ trong tháng này." : error}</div> : visible.length === 0 ? <EmptyContributions filtered={filter !== "ALL"} /> : <div className="grid gap-3">{visible.map((item) => <ContributionRow key={item.id} item={item} />)}</div>}
    </>}
  </section>;
}

function ContributionRow({ item }: { item: Contribution }) {
  const status = effectiveStatus(item);
  return <article className="rounded-2xl border border-canvas-300 bg-canvas-50 p-4 shadow-sm sm:p-5"><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><StatusBadge status={status} />{item.currentPublishedRevisionId && item.revisionId && item.currentPublishedRevisionId !== item.revisionId ? <span className="rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700">Bản mới · giữ bản đang chia sẻ</span> : null}</div><h2 className="mt-2 truncate text-base font-semibold text-ink-900">{item.title}</h2><p className="mt-1 text-sm text-ink-500">Lớp {item.grade} · {item.durationMinutes} phút · Revision {item.revisionNo ?? "—"}{item.sourceFileName ? ` · ${item.sourceFileName}` : " · từ giáo án 1giaovien"}</p></div><a href={`/templates/contributions?view=${encodeURIComponent(item.id)}`} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-brand-600 hover:underline">Xem chi tiết <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></a></div>{item.moderationSummary?.note ? <p className="mt-3 rounded-xl border border-canvas-300 bg-canvas-100 px-3 py-3 text-sm leading-6 text-ink-700"><strong>Ghi chú cũ:</strong> {item.moderationSummary.note}</p> : null}</article>;
}

function ContributionDetail({ item, taxonomy, onBackHref }: { item: Contribution; taxonomy: Taxonomy; onBackHref: string }) {
  const status = effectiveStatus(item);
  const canStopSharing = ["DRAFT", "NEEDS_CHANGES", "REJECTED", "PUBLISHED"].includes(status);
  const isPublic = status === "PUBLISHED" && item.visibility === "PUBLIC";
  return <article className="rounded-2xl border border-canvas-300 bg-canvas-50 p-5 shadow-sm sm:p-6"><a href={onBackHref} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline"><ArrowRight className="h-3.5 w-3.5 rotate-180" aria-hidden="true" /> Quay lại danh sách</a><div className="mt-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-start"><div><StatusBadge status={status} /><h2 className="mt-2 text-xl font-semibold tracking-tight text-ink-900">{item.title}</h2><p className="mt-1 text-sm text-ink-500">Revision {item.revisionNo ?? "—"} · Lớp {item.grade} · {item.durationMinutes} phút{item.sourceFileName ? ` · ${item.sourceFileName}` : " · nguồn giáo án 1giaovien"}</p></div><div className="flex items-center gap-2"><span className={`rounded-lg px-3 py-2 text-xs font-semibold ${isPublic ? "bg-emerald-50 text-emerald-700" : "bg-canvas-100 text-ink-700"}`}>{isPublic ? "Đang công khai trong thư viện" : "Không hiển thị trong thư viện"}</span>{canStopSharing ? <StopSharingButton templateId={item.id} published={status === "PUBLISHED"} /> : null}<DeleteContributionButton templateId={item.id} title={item.title} published={status === "PUBLISHED"} /></div></div><div className="mt-6 grid gap-3 sm:grid-cols-3"><DetailStat label="Cấp học" value={levelLabel(taxonomy, item.educationLevel)} /><DetailStat label="Môn học" value={subjectLabel(taxonomy, item.subjectId)} /><DetailStat label="Mô tả" value={item.summary || "Chưa có mô tả"} /></div>{isPublic ? <a href={`/templates?q=${encodeURIComponent(item.title)}`} className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600 hover:underline"><Search className="h-3.5 w-3.5" aria-hidden="true" /> Xem mẫu này trong thư viện</a> : null}{item.moderationSummary?.note ? <div className="mt-4 rounded-xl border border-canvas-300 bg-canvas-100 px-4 py-3 text-sm leading-6 text-ink-700"><strong>Ghi chú cũ:</strong> {item.moderationSummary.note}</div> : null}</article>;
}

function DetailStat({ label, value }: { label: string; value: string }) { return <div className="rounded-xl border border-canvas-300 bg-canvas-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-ink-500">{label}</p><p className="mt-1 text-sm font-semibold text-ink-900">{value}</p></div>; }

function StopSharingButton({ templateId, published }: { templateId: string; published: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function archive() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/lesson-template-contributions/${encodeURIComponent(templateId)}/archive`, { method: "POST" });
      if (!response.ok) throw new Error("Không gỡ được giáo án. Vui lòng thử lại.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.lessonTemplateContributions }),
        queryClient.invalidateQueries({ queryKey: queryKeys.lessonTemplatesRoot }),
      ]);
      window.location.assign("/templates/contributions?status=archived");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không gỡ được giáo án. Vui lòng thử lại.");
      setBusy(false);
    }
  }

  const label = published ? "Gỡ khỏi thư viện" : "Lưu trữ bản nháp";
  return <span className="flex flex-col items-end gap-1">
    <button type="button" onClick={() => setOpen(true)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-canvas-300 px-3 text-xs font-semibold text-ink-700 hover:bg-canvas-100"><FolderOpen className="h-4 w-4" aria-hidden="true" /> {label}</button>
    {error ? <span role="alert" className="text-[11px] font-semibold text-rose-700">{error}</span> : null}
    {open ? <Modal
      title={published ? "Gỡ giáo án khỏi thư viện?" : "Lưu trữ bản nháp này?"}
      onClose={() => { if (!busy) setOpen(false); }}
      footer={<>
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className="h-10 rounded-lg border border-canvas-300 px-4 text-sm font-semibold text-ink-700 disabled:opacity-50">Hủy</button>
        <button type="button" disabled={busy} onClick={() => void archive()} className="h-10 rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50">{busy ? "Đang xử lý…" : published ? "Gỡ khỏi thư viện" : "Lưu trữ"}</button>
      </>}
    >
      {published ? <ul className="grid gap-2 text-sm leading-6 text-ink-700">
        <li>• Mẫu sẽ <strong>biến mất khỏi thư viện</strong>, thầy cô khác không tìm thấy nữa.</li>
        <li>• Giáo án của những người đã bấm “Dùng mẫu” <strong>vẫn giữ nguyên</strong> trong tài khoản của họ.</li>
        <li>• Mẫu chuyển sang mục <strong>Đã lưu trữ</strong> để bạn xem lại.</li>
        <li>• <strong>Không đưa lại được</strong> mẫu này. Muốn chia sẻ lại, bạn phải chia sẻ giáo án đó thành một lượt mới.</li>
      </ul> : <p className="text-sm leading-6 text-ink-700">Bản nháp sẽ chuyển sang mục <strong>Đã lưu trữ</strong> và không xuất hiện trong danh sách đang soạn. Bản nháp chưa từng công khai nên không ảnh hưởng tới ai.</p>}
    </Modal> : null}
  </span>;
}

function DeleteContributionButton({ templateId, title, published }: { templateId: string; title: string; published: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/lesson-template-contributions/${encodeURIComponent(templateId)}`, { method: "DELETE" });
      if (response.status === 409) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error === "template_in_use"
          ? "Mẫu này đã có thầy cô khác dùng nên không xoá được. Bạn hãy dùng “Gỡ khỏi thư viện”."
          : "Không xoá được giáo án ở trạng thái hiện tại.");
      }
      if (!response.ok) throw new Error("Không xoá được giáo án. Vui lòng thử lại.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.lessonTemplateContributions }),
        queryClient.invalidateQueries({ queryKey: queryKeys.lessonTemplatesRoot }),
      ]);
      window.location.assign("/templates/contributions?status=all");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không xoá được giáo án. Vui lòng thử lại.");
      setBusy(false);
    }
  }

  return <span className="flex flex-col items-end gap-1">
    <button type="button" onClick={() => setOpen(true)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" aria-hidden="true" /> Xóa</button>
    {error ? <span role="alert" className="max-w-xs text-right text-[11px] font-semibold text-rose-700">{error}</span> : null}
    {open ? <Modal
      title="Xóa hẳn giáo án này?"
      onClose={() => { if (!busy) setOpen(false); }}
      footer={<>
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className="h-10 rounded-lg border border-canvas-300 px-4 text-sm font-semibold text-ink-700 disabled:opacity-50">Hủy</button>
        <button type="button" disabled={busy} onClick={() => void remove()} className="h-10 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50">{busy ? "Đang xóa…" : "Xóa hẳn"}</button>
      </>}
    >
      <ul className="grid gap-2 text-sm leading-6 text-ink-700">
        <li>• Xóa hẳn “{title}” khỏi kho đóng góp{published ? " và khỏi thư viện" : ""}. <strong>Không khôi phục được.</strong></li>
        <li>• Giáo án của thầy cô đã bấm “Dùng mẫu” <strong>vẫn còn nguyên</strong> trong tài khoản của họ.</li>
        <li>• Lượt chia sẻ tháng này <strong>không được hoàn lại</strong>.</li>
        <li>• Nếu đã có người dùng mẫu này, hệ thống sẽ từ chối xóa để giữ lịch sử — khi đó bạn dùng “Gỡ khỏi thư viện”.</li>
      </ul>
    </Modal> : null}
  </span>;
}

function effectiveStatus(item: Contribution): string {
  if (item.status === "ARCHIVED") return "ARCHIVED";
  if (item.status === "PUBLISHED" || item.revisionStatus === "PUBLISHED") return "PUBLISHED";
  return item.revisionStatus || item.status;
}
function StatusBadge({ status }: { status: string }) { const map: Record<string, { label: string; className: string }> = { DRAFT: { label: "Bản nháp", className: "bg-canvas-100 text-ink-500" }, PENDING_REVIEW: { label: "Cũ: chờ xử lý", className: "bg-amber-50 text-amber-700" }, PUBLISHED: { label: "Đã chia sẻ", className: "bg-emerald-50 text-emerald-700" }, NEEDS_CHANGES: { label: "Cũ: cần chỉnh sửa", className: "bg-rose-50 text-rose-700" }, REJECTED: { label: "Cũ: từ chối", className: "bg-rose-50 text-rose-700" }, ARCHIVED: { label: "Đã lưu trữ", className: "bg-canvas-100 text-ink-500" } }; const value = map[status] ?? { label: status, className: "bg-canvas-100 text-ink-500" }; return <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${value.className}`}>{value.label}</span>; }
function Metric({ icon: Icon, label, value }: { icon: typeof FileText; label: string; value: number }) { return <div className="rounded-2xl border border-canvas-300 bg-canvas-50 p-4"><Icon className="h-5 w-5 text-brand-600" aria-hidden="true" /><p className="mt-2 text-xs font-semibold uppercase tracking-wide text-ink-500">{label}</p><p className="mt-1 text-2xl font-semibold text-ink-900">{value}</p></div>; }
function EmptyContributions({ filtered }: { filtered: boolean }) { return <div className="rounded-2xl border border-dashed border-canvas-300 bg-canvas-100 px-5 py-14 text-center"><FileText className="mx-auto h-8 w-8 text-brand-500" aria-hidden="true" /><h2 className="mt-3 text-lg font-semibold text-ink-900">{filtered ? "Chưa có giáo án ở trạng thái này" : "Bạn chưa chia sẻ giáo án nào"}</h2><p className="mx-auto mt-1 max-w-md text-sm leading-6 text-ink-500">Bắt đầu bằng một giáo án trong 1giaovien hoặc tải lên một file PDF/DOCX. Bạn luôn có thể xem lại và xác nhận trước khi chia sẻ.</p><a href="/templates/contributions?step=source" className="mt-5 inline-flex h-10 items-center gap-2 rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600">Chia sẻ giáo án <ArrowRight className="h-4 w-4" aria-hidden="true" /></a></div>; }
