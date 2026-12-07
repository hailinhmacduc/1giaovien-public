"use client";

import { IntentNavigationLink as Link } from "../intent-navigation-link.js";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Clock3, TriangleAlert } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { AdminSurfaceFrame } from "./admin-surface-frame.js";
import type { AdminContentItem, AdminContentStatus } from "../../lib/admin/mock-data.js";
import type { AdminContentPageData } from "../../lib/admin/admin-summary-service.js";

const STATUS_LABELS: Record<AdminContentStatus, string> = { published: "Đã xuất bản", attention: "Cần kiểm tra", processing: "Đang xử lý" };
const STATUS_ICONS = { published: CheckCircle2, attention: TriangleAlert, processing: Clock3 } as const;

export function AdminContentPage({ content: initialContent = [], initial }: { content?: AdminContentItem[]; initial?: AdminContentPageData }): JSX.Element {
  const [data, setData] = useState(initial);
  const content = data?.items ?? initialContent;
  const [status, setStatus] = useState<AdminContentStatus | "all">("all");
  const [page, setPage] = useState(initial?.page ?? 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [revision, retry] = useState(0);
  const firstRead = useRef(true);
  useEffect(() => {
    if (!initial) return;
    if (firstRead.current) { firstRead.current = false; return; }
    const controller = new AbortController();
    setBusy(true); setError(false);
    void fetch(`/api/admin/content?page=${page}&pageSize=${initial.pageSize}&status=${status}`, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("content_read_failed");
      const result = await response.json() as AdminContentPageData;
      if (!Array.isArray(result.items) || !Number.isSafeInteger(result.total)) throw new Error("content_read_failed");
      if (!controller.signal.aborted) setData(result);
    }).catch(() => { if (!controller.signal.aborted) setError(true); }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [initial, page, status, revision]);
  const items = useMemo(() => initial ? content : content.filter((item) => status === "all" || item.status === status), [content, status, initial]);
  const coverageValues = content.flatMap((item) => item.coverage == null ? [] : [item.coverage]);
  const averageCoverage = coverageValues.length ? `${(coverageValues.reduce((sum, value) => sum + value, 0) / coverageValues.length).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%` : "—";

  return (
    <AdminSurfaceFrame
      activeItem="security"
      title="Nội dung & SGK"
      description="Theo dõi độ phủ, trạng thái xuất bản và các nguồn nội dung cần được kiểm tra trước khi dùng trong phần mềm."
      actions={(
        <>
          <label className="text-sm font-medium text-ink-700"><span className="sr-only">Trạng thái nội dung</span><select aria-label="Trạng thái nội dung" value={status} onChange={(event) => { setStatus(event.target.value as AdminContentStatus | "all"); setPage(1); }} className="w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500 sm:w-auto"><option value="all">Mọi trạng thái</option><option value="published">Đã xuất bản</option><option value="attention">Cần kiểm tra</option><option value="processing">Đang xử lý</option></select></label>
          <Link href="/admin/sgk-review" className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-300 motion-reduce:transition-none">Mở SGK review<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
        </>
      )}
    >
      <div className="grid gap-4 sm:grid-cols-3"><Card><p className="text-sm text-ink-500">Nguồn đang theo dõi</p><p className="mt-1 text-2xl font-semibold text-ink-900">{(data?.summary.total ?? content.length).toLocaleString("vi-VN")}</p><p className="mt-1 text-xs font-semibold text-ink-500">Từ các bảng nội dung thực tế</p></Card><Card><p className="text-sm text-ink-500">Độ phủ nội dung</p><p className="mt-1 text-2xl font-semibold text-ink-900">{averageCoverage}</p><p className="mt-1 text-xs font-semibold text-ink-500">Chỉ hiển thị khi có trường coverage</p></Card><Card><p className="text-sm text-ink-500">Cần chú ý</p><p className="mt-1 text-2xl font-semibold text-ink-900">{(data?.summary.attention ?? content.filter((item) => item.status === "attention").length).toLocaleString("vi-VN")}</p><p className="mt-1 text-xs font-semibold text-ink-500">Theo trạng thái bản ghi</p></Card></div>

      <Card className="mt-6 min-w-0" aria-labelledby="content-health-title"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Sức khỏe dữ liệu</p><h2 id="content-health-title" className="mt-1 text-lg font-semibold text-ink-900">Danh mục nội dung</h2></div><span className="text-sm text-ink-500">{data?.total ?? items.length} mục</span></div><div className="mt-5 overflow-visible"><table className="w-full text-left text-sm"><thead className="hidden border-b border-canvas-200 text-xs uppercase tracking-wide text-ink-500 sm:table-header-group"><tr><th className="px-3 py-3 font-semibold">Nội dung</th><th className="px-3 py-3 font-semibold">Loại</th><th className="px-3 py-3 font-semibold">Phụ trách</th><th className="px-3 py-3 font-semibold">Trạng thái</th><th className="px-3 py-3 text-right font-semibold">Độ phủ</th><th className="px-3 py-3 text-right font-semibold">Cập nhật</th></tr></thead><tbody className="block space-y-3 sm:table-row-group sm:divide-y sm:divide-canvas-200">{items.map((item) => { const Icon = STATUS_ICONS[item.status]; return <tr key={item.id} className="block rounded-xl border border-canvas-200 bg-canvas-50 p-3 sm:table-row sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0"><td className="block px-0 py-1 font-semibold text-ink-900 sm:table-cell sm:px-3 sm:py-3">{item.title}</td><td className="block px-0 py-1 text-ink-600 sm:table-cell sm:px-3 sm:py-3"><span className="mr-2 text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Loại</span>{item.type}</td><td className="block px-0 py-1 text-ink-600 sm:table-cell sm:px-3 sm:py-3"><span className="mr-2 text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Phụ trách</span>{item.owner}</td><td className="block px-0 py-1 sm:table-cell sm:px-3 sm:py-3"><span className="mr-2 text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Trạng thái</span><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${item.status === "published" ? "bg-jade-50 text-jade-700" : item.status === "attention" ? "bg-gold-50 text-gold-700" : "bg-canvas-200 text-ink-700"}`}><Icon className="h-3.5 w-3.5" aria-hidden="true" />{STATUS_LABELS[item.status]}</span></td><td className="block px-0 py-1 text-right font-semibold text-ink-700 sm:table-cell sm:px-3 sm:py-3"><span className="float-left text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Độ phủ</span>{item.coverage == null ? "—" : `${item.coverage}%`}</td><td className="block px-0 py-1 text-right text-ink-500 sm:table-cell sm:px-3 sm:py-3"><span className="float-left text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Cập nhật</span>{new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(item.updatedAt))}</td></tr>; })}</tbody></table>{items.length === 0 ? <div className="rounded-xl border border-dashed border-soft px-5 py-10 text-center"><p className="font-semibold text-ink-900">Không có nội dung phù hợp</p><p className="mt-1 text-sm text-ink-500">Chưa có bản ghi nội dung thực tế trong trạng thái này.</p></div> : null}</div></Card>

      {data ? <div className="mt-3 flex flex-wrap items-center gap-3 text-sm" aria-busy={busy}><span>{busy ? "Đang tải nội dung…" : `Trang ${data.page} / ${Math.max(1, Math.ceil(data.total / data.pageSize))} · ${data.total} mục`}</span><button type="button" disabled={busy || page <= 1} onClick={() => setPage(value => value - 1)}>Trang trước</button><button type="button" disabled={busy || page * data.pageSize >= data.total} onClick={() => setPage(value => value + 1)}>Trang sau</button>{error ? <p role="alert">Không tải được nội dung. <button type="button" onClick={() => retry(value => value + 1)}>Thử lại</button></p> : null}</div> : null}
      <Card className="mt-6" aria-labelledby="content-policy-title"><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Quy trình</p><h2 id="content-policy-title" className="mt-1 text-lg font-semibold text-ink-900">Luồng kiểm duyệt hiện tại</h2><ol className="mt-5 grid gap-3 sm:grid-cols-3">{[["01", "Nhập nguồn", "Tệp riêng tư được giữ trong vùng kiểm soát."], ["02", "Kiểm tra cấu trúc", "Đối chiếu chương, bài và phạm vi kiến thức."], ["03", "Xuất bản", "Chỉ nội dung đạt kiểm tra mới hiển thị cho giáo viên."]].map(([step, title, detail]) => <li key={step} className="rounded-xl bg-canvas-100 p-4"><span className="text-xs font-bold tracking-[0.15em] text-brand-700">{step}</span><h3 className="mt-2 font-semibold text-ink-900">{title}</h3><p className="mt-1 text-sm leading-5 text-ink-500">{detail}</p></li>)}</ol></Card>
    </AdminSurfaceFrame>
  );
}
