"use client";

import React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Download, MessageSquare, Sparkles } from "../ui/icons.js";
import { StoreCard } from "./store-card.js";
import { StoreEmptyState } from "./store-empty-state.js";
import { StoreCategoryMenu, StoreCategoryRow } from "./store-filters.js";
import { StoreDefaultBanner, StoreProPromo, StorePromoBanner } from "./store-hero.js";
import { StorefrontAuthProvider } from "./storefront-context.js";
import { StorefrontSectionLink } from "./storefront-chrome.js";
import { appHref } from "../../lib/store/urls.js";
import type { StoreCardDto, StoreHomeDto, StoreListDto, StorePublicAccessType, StoreQuery } from "../../lib/store/types.js";

const EMPTY_HOME: StoreHomeDto = { banner: null, weekly: [], freeForPro: [], popularServices: [], globalSupportAvailable: false };

function queryParams(query: Pick<StoreQuery, "q" | "types" | "accessType" | "page">) {
  const params = new URLSearchParams();
  if (query.q.trim()) params.set("q", query.q.trim());
  const canonicalType = query.types.length === 2 && query.types.includes("TEMPLATE") && query.types.includes("RESOURCE")
    ? "RESOURCE"
    : query.types[0];
  if (canonicalType) params.set("type", canonicalType);
  if (query.accessType) params.set("access", query.accessType);
  if (query.page > 1) params.set("page", String(query.page));
  return params;
}

function sectionTitle(query: Pick<StoreQuery, "q" | "types" | "accessType">) {
  if (query.q.trim()) return "Kết quả tìm kiếm";
  if (query.accessType === "PRO_INCLUDED") return "Miễn phí cho Pro";
  if (query.types.includes("MINI_APP")) return "Mini Game";
  if (query.types.includes("SERVICE")) return "Dịch vụ";
  if (query.types.includes("TEMPLATE") || query.types.includes("RESOURCE")) return "Tài nguyên & Template";
  return "Tất cả sản phẩm";
}

/** Page numbers with ellipses, so a long catalog never grows an endless pager. */
export function paginationPages(page: number, pageCount: number): Array<number | "gap"> {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
  const pages = new Set([1, pageCount, page, page - 1, page + 1]);
  const visible = [...pages].filter((value) => value >= 1 && value <= pageCount).sort((left, right) => left - right);
  return visible.flatMap((value, index) => {
    const previous = visible[index - 1];
    return previous !== undefined && value - previous > 1 ? ["gap" as const, value] : [value];
  });
}

function StorePagination({ page, pageCount, total, onPage }: { page: number; pageCount: number; total: number; onPage: (next: number) => void }) {
  if (pageCount <= 1) return null;
  const button = "min-w-10 rounded-lg border px-3 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <nav className="mt-6 flex flex-wrap items-center justify-between gap-3" aria-label="Phân trang kho tiện ích">
      <p className="text-sm text-ink-500">Trang {page.toLocaleString("vi-VN")} / {pageCount.toLocaleString("vi-VN")} · {total.toLocaleString("vi-VN")} sản phẩm</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={`${button} border-soft bg-canvas-50 text-ink-700 hover:bg-canvas-100`} onClick={() => onPage(page - 1)} disabled={page <= 1}>Trước</button>
        {paginationPages(page, pageCount).map((entry, index) => entry === "gap"
          ? <span key={`gap-${index}`} className="px-1 text-sm text-ink-500" aria-hidden="true">…</span>
          : (
            <button
              key={entry}
              type="button"
              aria-label={`Trang ${entry}`}
              aria-current={entry === page ? "page" : undefined}
              className={`${button} ${entry === page ? "border-brand-500 bg-brand-500 text-canvas-50" : "border-soft bg-canvas-50 text-ink-700 hover:bg-canvas-100"}`}
              onClick={() => onPage(entry)}
            >
              {entry}
            </button>
          ))}
        <button type="button" className={`${button} border-soft bg-canvas-50 text-ink-700 hover:bg-canvas-100`} onClick={() => onPage(page + 1)} disabled={page >= pageCount}>Sau</button>
      </div>
    </nav>
  );
}

/** Horizontal product rail. Each card keeps a fixed width so the CTA never gets squashed. */
function StoreRail({ children }: { children: React.ReactNode }) {
  return <div className="flex gap-3 overflow-x-auto pb-2">{children}</div>;
}

function RailItem({ children }: { children: React.ReactNode }) {
  return <div className="w-[78%] shrink-0 sm:w-[240px]">{children}</div>;
}

function StoreSectionHeading({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-display text-lg font-bold text-brand-800">{title}</h2>
      {action}
    </div>
  );
}

function StoreProBand({ items }: { items: StoreCardDto[] }) {
  return (
    <section aria-label="Miễn phí cho Pro" className="overflow-hidden rounded-xl bg-gradient-to-r from-brand-900 via-brand-700 to-brand-600 p-4 text-white shadow-card sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-gold-400 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-gold-900"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" />Thành viên Pro</span>
          <h2 className="mt-2 font-display text-xl font-bold">Miễn phí cho tài khoản Pro</h2>
          <p className="mt-1 max-w-[60ch] text-sm text-brand-100">Các tiện ích gắn nhãn Pro được tải miễn phí khi tài khoản của bạn có gói Pro.</p>
        </div>
        <a href={appHref("/pricing?source=store&recommended=PRO")} className="shrink-0 rounded-full bg-gold-400 px-4 py-2 text-sm font-bold text-gold-900 transition hover:bg-gold-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-200">Xem quyền lợi Pro</a>
      </div>
      <StoreRail>{items.map((item) => <RailItem key={item.id}><StoreCard item={item} /></RailItem>)}</StoreRail>
    </section>
  );
}

function StoreTrustStrip() {
  const points = [
    { icon: CheckCircle2, title: "Nội dung đã được duyệt", detail: "Chỉ tiện ích đã xuất bản mới hiển thị trong kho." },
    { icon: Sparkles, title: "Giá lấy từ sản phẩm", detail: "Giá và hình thức mua do người bán đăng, hiển thị nguyên vẹn." },
    { icon: MessageSquare, title: "Mua qua người bán", detail: "Sản phẩm có giá hoặc dịch vụ được trao đổi trực tiếp với người bán." },
    { icon: Download, title: "Pro tải miễn phí", detail: "Tiện ích gắn nhãn Pro miễn phí với tài khoản Pro." },
  ];
  return (
    <section aria-label="Thông tin kho tiện ích" className="grid gap-3 rounded-xl border border-soft bg-canvas-50 p-4 shadow-card sm:grid-cols-2 lg:grid-cols-4">
      {points.map((point) => {
        const Icon = point.icon;
        return (
          <div key={point.title} className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600"><Icon className="h-5 w-5" aria-hidden="true" /></span>
            <p className="min-w-0 text-sm"><span className="block font-semibold text-ink-900">{point.title}</span><span className="mt-0.5 block text-xs leading-5 text-ink-500">{point.detail}</span></p>
          </div>
        );
      })}
    </section>
  );
}

export function StorePage({ initialHome = EMPTY_HOME, initialCatalog, initialError = false, initialQuery, signedIn = true }: { initialHome?: StoreHomeDto; initialCatalog?: StoreListDto; initialError?: boolean; initialQuery: StoreQuery; signedIn?: boolean }) {
  const router = useRouter();
  const [query, setQuery] = useState<StoreQuery>(initialQuery);
  const queryRef = useRef(query);
  const [home, setHome] = useState(initialHome);
  const [homeError, setHomeError] = useState(initialError);
  const [homeRetryError, setHomeRetryError] = useState(false);
  const [results, setResults] = useState<StoreCardDto[]>(initialCatalog?.items ?? []);
  const [total, setTotal] = useState(initialCatalog?.total ?? 0);
  const [pageCount, setPageCount] = useState(initialCatalog?.pageCount ?? 0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const homeAbortRef = useRef<AbortController | null>(null);

  const load = useCallback(async (next: StoreQuery) => {
    abortRef.current?.abort();
    const params = queryParams(next);
    const href = params.size ? `/store?${params.toString()}` : "/store";
    if (`${window.location.pathname}${window.location.search}` !== href) router.replace(href, { scroll: false });
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true); setError(false);
    try {
      const response = await fetch(`/api/store/items?${params.toString()}`, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error("Store search failed");
      const payload = await response.json() as StoreListDto;
      if (!controller.signal.aborted) { setResults(payload.items); setTotal(payload.total); setPageCount(payload.pageCount); }
    } catch {
      if (!controller.signal.aborted) { setResults([]); setTotal(0); setPageCount(0); setError(true); }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [router]);

  const retryHome = async () => {
    homeAbortRef.current?.abort();
    const controller = new AbortController();
    homeAbortRef.current = controller;
    setHomeRetryError(false);
    try {
      const [homeResponse, catalogResponse] = await Promise.all([
        fetch("/api/store/home", { signal: controller.signal, cache: "no-store" }),
        fetch(`/api/store/items?${queryParams(queryRef.current).toString()}`, { signal: controller.signal, cache: "no-store" }),
      ]);
      if (!homeResponse.ok || !catalogResponse.ok) throw new Error("Store home retry failed");
      const nextHome = await homeResponse.json() as StoreHomeDto;
      const nextCatalog = await catalogResponse.json() as StoreListDto;
      if (!controller.signal.aborted) {
        setHome(nextHome);
        setResults(nextCatalog.items); setTotal(nextCatalog.total); setPageCount(nextCatalog.pageCount);
        setHomeError(false);
      }
    } catch {
      if (!controller.signal.aborted) setHomeRetryError(true);
    }
  };

  useEffect(() => { queryRef.current = query; }, [query]);
  useEffect(() => () => { abortRef.current?.abort(); homeAbortRef.current?.abort(); }, []);

  const commit = (next: StoreQuery) => { queryRef.current = next; setQuery(next); void load(next); };
  const onTypesChange = (types: string[]) => commit({ ...queryRef.current, types: types as StoreQuery["types"], page: 1 });
  const onAccessChange = (accessType: StorePublicAccessType | null) => commit({ ...queryRef.current, accessType, page: 1 });
  const onPage = (nextPage: number) => {
    commit({ ...queryRef.current, page: nextPage });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const onRetry = () => void load(query);

  const filterHandlers = { types: query.types, accessType: query.accessType, onTypesChange, onAccessChange };

  return (
    <StorefrontAuthProvider signedIn={signedIn}>
      <div className="store-main mx-auto w-full max-w-[1200px] space-y-4 px-4 pb-2 pt-4">
        <section aria-label="Khuyến mãi nổi bật" className="grid gap-3 lg:grid-cols-[210px_minmax(0,1fr)_250px]">
          <StoreCategoryMenu {...filterHandlers} />
          <div className="min-h-[240px]">
            {home.banner ? <StorePromoBanner banner={home.banner} /> : homeError ? null : <StoreDefaultBanner onExplore={() => onTypesChange(["MINI_APP"])} />}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
            <StoreProPromo />
            <StoreFreePromo />
          </div>
        </section>

        <StoreCategoryRow {...filterHandlers} />

        {homeError ? <StoreHomeError retryError={homeRetryError} onRetry={() => void retryHome()} /> : (
          <>
            {home.weekly.length ? (
              <section aria-label="Nổi bật tuần này">
                <StoreSectionHeading title="Nổi bật tuần này" action={<StorefrontSectionLink href="/store">Xem tất cả</StorefrontSectionLink>} />
                <StoreRail>{home.weekly.map((item) => <RailItem key={item.id}><StoreCard item={item} /></RailItem>)}</StoreRail>
              </section>
            ) : null}

            {home.freeForPro.length ? <StoreProBand items={home.freeForPro} /> : null}

            {home.popularServices.length ? (
              <section aria-label="Dịch vụ">
                <StoreSectionHeading title="Dịch vụ" action={<StorefrontSectionLink href="/store?type=SERVICE">Tất cả dịch vụ</StorefrontSectionLink>} />
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{home.popularServices.map((item) => <StoreCard key={item.id} item={item} />)}</div>
              </section>
            ) : null}

            <section aria-label={sectionTitle(query)}>
              <StoreSectionHeading title={sectionTitle(query)} action={total ? <p className="text-sm text-ink-500">{total.toLocaleString("vi-VN")} sản phẩm</p> : undefined} />
              {loading ? <StoreLoadingSkeleton /> : error ? <StoreEmptyState retry={onRetry} /> : results.length ? (
                <>
                  <div className="store-grid">{results.map((item, index) => <StoreCard key={item.id} item={item} priority={index === 0} />)}</div>
                  <StorePagination page={query.page} pageCount={pageCount} total={total} onPage={onPage} />
                </>
              ) : <StoreEmptyState />}
            </section>

            <StoreTrustStrip />
          </>
        )}
      </div>
    </StorefrontAuthProvider>
  );
}

/** Second hero box: the free-to-download slice, linking to the real access filter. */
function StoreFreePromo() {
  return (
    <a href="/store?access=FREE" className="flex h-full flex-col justify-between gap-2 rounded-xl border border-soft bg-canvas-50 p-4 text-ink-900 shadow-card transition hover:border-brand-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
      <div>
        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-brand-600"><Download className="h-4 w-4" aria-hidden="true" />Miễn phí</span>
        <p className="mt-2 font-display text-base font-bold leading-snug">Tài nguyên miễn phí cho lớp học</p>
      </div>
      <span className="text-sm font-bold text-brand-700">Xem danh sách</span>
    </a>
  );
}

function StoreHomeError({ retryError, onRetry }: { retryError: boolean; onRetry: () => void }) {
  return <section role="alert" className="rounded-2xl border border-gold-200 bg-cream-50 px-6 py-8 text-center"><p className="font-display text-lg font-bold text-ink-900">Không thể tải Kho tiện ích &amp; dịch vụ</p><p className="mt-2 text-sm leading-6 text-ink-500">{retryError ? "Chưa thể tải lại dữ liệu. Vui lòng thử lại sau ít phút." : "Dữ liệu tạm thời chưa sẵn sàng. Bạn có thể thử tải lại an toàn."}</p><button type="button" onClick={onRetry} className="mt-4 rounded-lg border border-brand-200 bg-canvas-50 px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">Thử lại</button></section>;
}

function StoreLoadingSkeleton() {
  return <section aria-label="Đang tải tiện ích" aria-busy="true" className="store-grid">{Array.from({ length: 8 }, (_, index) => <div key={index} className="overflow-hidden rounded-xl border border-soft bg-canvas-50 shadow-card"><div className="aspect-[4/3] animate-pulse bg-canvas-200" /><div className="space-y-3 p-3"><div className="h-4 w-2/3 animate-pulse rounded bg-canvas-200" /><div className="h-3 w-full animate-pulse rounded bg-canvas-100" /><div className="h-8 w-full animate-pulse rounded-lg bg-canvas-100" /></div></div>)}</section>;
}
