"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LessonTemplateListItem, LessonTemplatePreview, LessonTemplateQuery } from "@soanday/domain";
import type { LessonTemplateTaxonomy } from "../../lib/lesson-templates/library-service.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { invalidateToolkitLessons } from "../../lib/client-data/invalidation.js";
import { LibraryHeader } from "./library-header.js";
import { LibraryTabs } from "./library-tabs.js";
import { TaxonomyFilters } from "./taxonomy-filters.js";
import { TemplateSearchBar } from "./template-search-bar.js";
import { TemplateSortBar } from "./template-sort-bar.js";
import { TemplateGrid } from "./template-grid.js";
import { TemplatePreviewDialog } from "./template-preview-dialog.js";
import { ContributionRail, type ContributionStats } from "./contribution-rail.js";
import { TemplateReportDialog, type TemplateReportReason } from "./template-report-dialog.js";
import { ShareBanner } from "./share-banner.js";

export interface LessonTemplateLibraryPageProps {
  initialItems?: LessonTemplateListItem[];
  initialTaxonomy?: LessonTemplateTaxonomy;
  initialQuery: LessonTemplateQuery;
  initialNextCursor?: string | null;
}

const LEVEL_ORDER = ["PRIMARY", "LOWER_SECONDARY", "UPPER_SECONDARY"];
const LEVEL_FALLBACK: Record<string, string> = { PRIMARY: "Tiểu học", LOWER_SECONDARY: "THCS", UPPER_SECONDARY: "THPT" };
const EMPTY_TAXONOMY: LessonTemplateTaxonomy = { levels: [], grades: [], subjects: [], gradeSubjects: [] };

interface LessonTemplateLibraryResponse {
  items: LessonTemplateListItem[];
  taxonomy: LessonTemplateTaxonomy;
  next_cursor: string | null;
}

function buildTemplateParams(query: LessonTemplateQuery, cursor?: string): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({
    tab: query.tab,
    sort: query.sort,
    limit: query.limit,
    q: query.q,
    education_level: query.educationLevel,
    grade: query.grade,
    subject_id: query.subjectId,
    source_type: query.sourceType,
    has_slide: query.hasSlide,
    duration_min: query.durationMin,
    duration_max: query.durationMax,
    cursor,
  })) {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  }
  return params;
}

async function fetchTemplateLibrary(query: LessonTemplateQuery, cursor?: string): Promise<LessonTemplateLibraryResponse> {
  const response = await fetch(`/api/lesson-templates?${buildTemplateParams(query, cursor).toString()}`);
  const body = await response.json().catch(() => ({})) as Partial<LessonTemplateLibraryResponse>;
  if (!response.ok) throw new Error("library_request_failed");
  return { items: body.items ?? [], taxonomy: body.taxonomy ?? EMPTY_TAXONOMY, next_cursor: body.next_cursor ?? null };
}

async function fetchSavedTemplateIds(): Promise<{ template_ids: string[] }> {
  const response = await fetch("/api/lesson-templates/saved");
  if (!response.ok) throw new Error("saved_templates_request_failed");
  const body = await response.json().catch(() => ({})) as { template_ids?: unknown };
  return { template_ids: Array.isArray(body.template_ids) ? body.template_ids.map(String) : [] };
}

async function fetchContributionSummary(): Promise<{ items: Array<{ revisionStatus?: string; status?: string }>; quota: { used: number; limit: number } }> {
  const response = await fetch("/api/lesson-template-contributions");
  if (!response.ok) throw new Error("contributions_request_failed");
  const body = await response.json().catch(() => ({})) as { items?: unknown; quota?: { used?: unknown; limit?: unknown } };
  const quota = body.quota && Number.isInteger(body.quota.used) && Number.isInteger(body.quota.limit)
    ? { used: Number(body.quota.used), limit: Number(body.quota.limit) }
    : { used: 0, limit: 10 };
  return { items: Array.isArray(body.items) ? body.items : [], quota };
}

/** Turn a failed "Dùng mẫu" call into wording a teacher can act on. */
function useErrorMessage(status: number, code?: string): string {
  if (status === 401) return "Phiên đăng nhập đã hết hạn. Hãy tải lại trang rồi thử lại.";
  if (status === 404) return "Mẫu này không còn được chia sẻ công khai nữa.";
  if (status === 409 || code === "revision_not_ready") return "Mẫu này chưa có bản nội dung hoàn chỉnh nên chưa dùng được. Bạn thử mẫu khác nhé.";
  return "Không tạo được giáo án từ mẫu. Vui lòng thử lại sau ít phút.";
}

export function LessonTemplateLibraryPage({ initialItems, initialTaxonomy, initialQuery, initialNextCursor = null }: LessonTemplateLibraryPageProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState(initialQuery);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState(initialQuery.q ?? "");
  const [savedOnly, setSavedOnly] = useState(false);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [preview, setPreview] = useState<LessonTemplatePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [usingId, setUsingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [reportItem, setReportItem] = useState<LessonTemplateListItem | null>(null);
  const [reportReason, setReportReason] = useState<TemplateReportReason>("quality");
  const [reportDetails, setReportDetails] = useState("");
  const [reportBusy, setReportBusy] = useState(false);

  const initialData = initialItems && initialTaxonomy ? { items: initialItems, taxonomy: initialTaxonomy, next_cursor: initialNextCursor } : undefined;
  const libraryQuery = useQuery({
    queryKey: queryKeys.lessonTemplates(query),
    queryFn: () => fetchTemplateLibrary(query),
    initialData,
    staleTime: 0,
    refetchOnMount: "always",
    meta: { persist: false },
  });
  const savedQuery = useQuery({ queryKey: queryKeys.lessonTemplateSaved, queryFn: fetchSavedTemplateIds, meta: { persist: false } });
  const contributionsQuery = useQuery({ queryKey: queryKeys.lessonTemplateContributions, queryFn: fetchContributionSummary, meta: { persist: false } });
  const items = libraryQuery.data?.items ?? [];
  const taxonomy = libraryQuery.data?.taxonomy ?? initialTaxonomy ?? EMPTY_TAXONOMY;
  const nextCursor = libraryQuery.data?.next_cursor ?? null;
  const savedIds = useMemo(() => new Set(savedQuery.data?.template_ids ?? []), [savedQuery.data]);
  const stats = useMemo<ContributionStats>(() => {
    const contributions = contributionsQuery.data?.items ?? [];
    const quota = contributionsQuery.data?.quota ?? { used: 0, limit: 10 };
    return { shared: contributions.length, published: contributions.filter((item) => item.status === "PUBLISHED" || item.revisionStatus === "PUBLISHED").length, quotaUsed: quota.used, quotaLimit: quota.limit };
  }, [contributionsQuery.data]);

  const updateUrl = useCallback((next: LessonTemplateQuery) => {
    const params = buildTemplateParams(next);
    window.history.replaceState(null, "", `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`);
  }, []);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const body = await queryClient.fetchQuery({
        queryKey: queryKeys.lessonTemplates({ ...query, cursor: nextCursor }),
        queryFn: () => fetchTemplateLibrary(query, nextCursor),
        meta: { persist: false },
      });
      queryClient.setQueryData<LessonTemplateLibraryResponse>(queryKeys.lessonTemplates(query), (current) => {
        const base = current ?? { items: [], taxonomy: body.taxonomy, next_cursor: null };
        const seen = new Set(base.items.map((item) => item.id));
        return { ...base, items: [...base.items, ...body.items.filter((item) => !seen.has(item.id))], next_cursor: body.next_cursor };
      });
    } catch {
      setNotice({ tone: "error", text: "Không tải thêm được giáo án chia sẻ. Vui lòng thử lại." });
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, nextCursor, query, queryClient]);

  const applyQuery = useCallback((changes: Partial<LessonTemplateQuery>) => {
    const next: LessonTemplateQuery = { ...query, ...changes, cursor: undefined };
    setQuery(next);
    updateUrl(next);
  }, [query, updateUrl]);

  // Typing used to fire one request per keystroke; wait until the teacher pauses.
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (searchTimer.current) clearTimeout(searchTimer.current); }, []);
  const onSearchChange = useCallback((value: string) => {
    setSearch(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => applyQuery({ q: value.trim() || undefined }), 350);
  }, [applyQuery]);

  const previewItem = useMemo(() => items.find((item) => item.id === previewId) ?? null, [items, previewId]);
  const openPreview = useCallback(async (item: LessonTemplateListItem) => {
    setPreviewId(item.id);
    setPreview(null);
    setPreviewLoading(true);
    try {
      const response = await fetch(`/api/lesson-templates/${encodeURIComponent(item.id)}`);
      const body = await response.json().catch(() => ({})) as { template?: LessonTemplatePreview };
      if (!response.ok || !body.template) throw new Error("preview_failed");
      setPreview(body.template);
    } catch {
      setNotice({ tone: "error", text: "Không tải được bản xem trước. Vui lòng thử lại." });
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  const useTemplate = useCallback(async (item: LessonTemplateListItem) => {
    if (usingId) return;
    setUsingId(item.id);
    setNotice(null);
    const idempotencyKey = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `use-${Date.now()}-${item.id}`;
    try {
      const response = await fetch(`/api/lesson-templates/${encodeURIComponent(item.id)}/use`, { method: "POST", headers: { "x-idempotency-key": idempotencyKey } });
      const body = await response.json().catch(() => ({})) as { lesson_plan_id?: string; error?: string };
      if (!response.ok || !body.lesson_plan_id) {
        setNotice({ tone: "error", text: useErrorMessage(response.status, body.error) });
        setUsingId(null);
        return;
      }
      setNotice({ tone: "info", text: "Đã tạo bản giáo án riêng của bạn. Đang mở để chỉnh sửa…" });
      await invalidateToolkitLessons(queryClient);
      router.push(`/lessons/${body.lesson_plan_id}`);
    } catch {
      setNotice({ tone: "error", text: "Mất kết nối khi tạo giáo án. Kiểm tra mạng rồi thử lại." });
      setUsingId(null);
    }
  }, [queryClient, router, usingId]);

  const toggleSave = useCallback(async (item: LessonTemplateListItem) => {
    const saved = savedIds.has(item.id);
    try {
      const response = await fetch(`/api/lesson-templates/${encodeURIComponent(item.id)}/save`, { method: saved ? "DELETE" : "POST" });
      if (!response.ok) throw new Error("save_failed");
      queryClient.setQueryData<{ template_ids: string[] }>(queryKeys.lessonTemplateSaved, (current) => {
        const next = new Set(current?.template_ids ?? []);
        if (saved) next.delete(item.id); else next.add(item.id);
        return { template_ids: [...next] };
      });
      queryClient.setQueriesData<LessonTemplateLibraryResponse>({ queryKey: queryKeys.lessonTemplatesRoot }, (current) => current ? {
        ...current,
        items: current.items.map((row) => row.id === item.id ? { ...row, saveCount: Math.max(0, row.saveCount + (saved ? -1 : 1)) } : row),
      } : current);
      void queryClient.invalidateQueries({ queryKey: queryKeys.lessonTemplateSaved, refetchType: "active" });
      void queryClient.invalidateQueries({ queryKey: queryKeys.lessonTemplatesRoot, refetchType: "active" });
      setNotice({ tone: "info", text: saved ? "Đã bỏ mẫu khỏi danh sách đã lưu." : "Đã lưu mẫu. Bật bộ lọc “Đã lưu” để xem lại." });
    } catch {
      setNotice({ tone: "error", text: "Không cập nhật được danh sách đã lưu." });
    }
  }, [queryClient, savedIds]);

  const reportTemplate = useCallback(async () => {
    if (!reportItem) return;
    setReportBusy(true);
    try {
      const response = await fetch(`/api/lesson-templates/${encodeURIComponent(reportItem.id)}/report`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: reportReason, details: reportDetails.trim() }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "report_failed");
      setReportItem(null);
      setReportDetails("");
      setNotice({ tone: "info", text: "Đã ghi nhận báo cáo. Moderator sẽ kiểm tra nội dung này." });
    } catch {
      setNotice({ tone: "error", text: "Không gửi được báo cáo. Vui lòng thử lại sau." });
    } finally {
      setReportBusy(false);
    }
  }, [reportDetails, reportItem, reportReason]);

  const visibleItems = useMemo(
    () => savedOnly ? items.filter((item) => savedIds.has(item.id)) : items,
    [items, savedOnly, savedIds],
  );

  // "Theo cấp học" and "Theo môn học" used to change nothing at all: the tab was sent
  // to the API, which ignores it. Group the results here so both tabs actually browse.
  const sections = useMemo(() => {
    if (query.tab !== "BY_LEVEL" && query.tab !== "BY_SUBJECT") return null;
    const buckets = new Map<string, { label: string; order: number; items: LessonTemplateListItem[] }>();
    for (const item of visibleItems) {
      const key = query.tab === "BY_LEVEL" ? item.educationLevel : (item.subjectName ?? "Môn học khác");
      const label = query.tab === "BY_LEVEL"
        ? taxonomy.levels.find((level) => level.code === item.educationLevel)?.nameVi ?? LEVEL_FALLBACK[item.educationLevel] ?? item.educationLevel
        : key;
      const order = query.tab === "BY_LEVEL" ? LEVEL_ORDER.indexOf(item.educationLevel) : 0;
      const bucket = buckets.get(key) ?? { label, order, items: [] };
      bucket.items.push(item);
      buckets.set(key, bucket);
    }
    return [...buckets.values()].sort((left, right) => left.order - right.order || left.label.localeCompare(right.label, "vi-VN"));
  }, [query.tab, taxonomy.levels, visibleItems]);

  return (
    <div className="lesson-template-library mx-auto flex max-w-[1440px] flex-col gap-4 font-sans">
      <ShareBanner />
      <LibraryHeader />
      <LibraryTabs value={query.tab} onChange={(tab) => applyQuery({ tab, sourceType: tab === "COMMUNITY" ? "COMMUNITY" : undefined })} />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <main className="min-w-0">
          <section className="rounded-2xl border border-canvas-300 bg-canvas-50 p-4 shadow-sm sm:p-5">
            <div className="flex flex-col gap-4"><div className="flex flex-col gap-3 lg:flex-row lg:items-end"><TaxonomyFilters taxonomy={taxonomy} level={query.educationLevel} grade={query.grade} subjectId={query.subjectId} onLevelChange={(educationLevel) => applyQuery({ educationLevel, grade: undefined, subjectId: undefined })} onGradeChange={(grade) => applyQuery({ grade, subjectId: undefined })} onSubjectChange={(subjectId) => applyQuery({ subjectId })} /><TemplateSearchBar value={search} onChange={onSearchChange} /></div><TemplateSortBar value={query.sort} onChange={(sort) => applyQuery({ sort })} hasSlide={query.hasSlide} onHasSlideChange={(hasSlide) => applyQuery({ hasSlide })} savedOnly={savedOnly} onSavedOnlyChange={setSavedOnly} savedCount={savedIds.size} count={visibleItems.length} view={view} onViewChange={setView} /></div>
          </section>
          <div className="mt-4 flex items-center justify-between gap-3">{libraryQuery.isPending ? <p className="text-sm font-semibold text-brand-600">Đang tải thư viện…</p> : libraryQuery.isFetching ? <p className="text-sm font-semibold text-brand-600">Đang cập nhật thư viện…</p> : <span />}{libraryQuery.isError && libraryQuery.data ? <p role="alert" className="text-sm font-semibold text-rose-700">Không tải được thư viện. <button type="button" className="underline" onClick={() => void libraryQuery.refetch()}>Thử lại</button></p> : null}</div>
          <div className="mt-3">
            {libraryQuery.isError && !libraryQuery.data ? <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-10 text-center text-sm font-semibold text-rose-700">Không tải được thư viện. <button type="button" className="underline" onClick={() => void libraryQuery.refetch()}>Thử lại</button></div> : libraryQuery.isPending ? null : sections && visibleItems.length > 0 ? (
              <div className="grid gap-6">
                {sections.map((section) => (
                  <section key={section.label} aria-label={section.label}>
                    <div className="mb-3 flex items-baseline gap-2 border-b border-canvas-200 pb-2">
                      <h2 className="text-base font-semibold text-ink-900">{section.label}</h2>
                      <span className="text-xs font-semibold text-ink-500">{section.items.length.toLocaleString("vi-VN")} mẫu</span>
                    </div>
                    <TemplateGrid items={section.items} savedIds={savedIds} usingId={usingId} view={view} onPreview={openPreview} onUse={useTemplate} onSave={toggleSave} onReport={(item) => { setReportItem(item); setReportReason("quality"); setReportDetails(""); }} />
                  </section>
                ))}
              </div>
            ) : (
              <TemplateGrid items={visibleItems} savedIds={savedIds} usingId={usingId} view={view} emptyReason={savedOnly ? "SAVED" : "FILTER"} onPreview={openPreview} onUse={useTemplate} onSave={toggleSave} onReport={(item) => { setReportItem(item); setReportReason("quality"); setReportDetails(""); }} />
            )}
          </div>
          {nextCursor && !savedOnly ? (
            <div className="mt-5 flex justify-center">
              <button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="inline-flex h-11 items-center gap-2 rounded-lg border border-canvas-300 bg-canvas-50 px-5 text-sm font-semibold text-ink-700 transition hover:border-brand-300 hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-50">
                {loadingMore ? "Đang tải thêm…" : "Xem thêm giáo án"}
              </button>
            </div>
          ) : null}
          <div className="mt-5 xl:hidden"><ContributionRail stats={stats} ariaLabel="Đóng góp giáo án (điện thoại)" /></div>
        </main>
        <div className="hidden xl:block"><ContributionRail stats={stats} ariaLabel="Đóng góp giáo án" /></div>
      </div>
      {notice ? <div role="status" className={`fixed bottom-5 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold shadow-xl ${notice.tone === "error" ? "bg-rose-700 text-white" : "bg-ink-900 text-canvas-50"}`}><span>{notice.text}</span><button type="button" onClick={() => setNotice(null)} className="shrink-0 rounded px-2 py-0.5 text-xs underline">Đóng</button></div> : null}
      <TemplatePreviewDialog open={Boolean(previewId)} templateId={previewId ?? ""} title={previewItem?.title ?? "Xem trước"} preview={preview} loading={previewLoading} saved={previewId ? savedIds.has(previewId) : false} using={usingId !== null && usingId === previewId} onClose={() => { setPreviewId(null); setPreview(null); }} onUse={() => { if (previewItem) void useTemplate(previewItem); }} onSave={() => { if (previewItem) void toggleSave(previewItem); }} />
      {reportItem ? <TemplateReportDialog item={reportItem} reason={reportReason} details={reportDetails} busy={reportBusy} onReasonChange={setReportReason} onDetailsChange={setReportDetails} onClose={() => setReportItem(null)} onSubmit={() => void reportTemplate()} /> : null}
    </div>
  );
}
