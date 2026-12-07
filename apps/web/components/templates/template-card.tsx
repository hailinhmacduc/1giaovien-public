import React from "react";
import Image from "next/image";
import { Bookmark, Clock, Eye, FileCheck2, Flag, Presentation, ShieldCheck, Users } from "../ui/icons.js";
import type { LessonTemplateListItem } from "@soanday/domain";

const coverPalette = ["sun", "jade", "sky", "rose", "ochre", "violet"] as const;

export function TemplateCard({ item, index, saved, using = false, disabled = false, onPreview, onUse, onSave, onReport }: {
  item: LessonTemplateListItem;
  index: number;
  saved: boolean;
  using?: boolean;
  disabled?: boolean;
  onPreview: () => void;
  onUse: () => void;
  onSave: () => void;
  onReport: () => void;
}) {
  const palette = coverPalette[index % coverPalette.length];
  const official = item.sourceType === "OFFICIAL";
  // Every card used to shout "Mới"; only flag templates published in the last 30 days.
  const publishedAt = item.publishedAt ? Date.parse(item.publishedAt) : Number.NaN;
  const isNew = Number.isFinite(publishedAt) && Date.now() - publishedAt < 30 * 24 * 60 * 60 * 1000;
  const contributorName = item.contributor?.displayName ?? (item.sourceType === "OFFICIAL" ? "1giaovien" : "Giáo viên cộng đồng");
  const initials = contributorName.split(/\s+/u).slice(-2).map((part) => part[0]).join("").toUpperCase();
  return (
    <article className="lesson-template-card group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-canvas-300 bg-canvas-50 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md">
      <div className={`lesson-template-cover lesson-template-cover--${palette} relative flex h-36 items-center justify-center overflow-hidden px-5 text-center sm:h-40`}>
        <Image aria-hidden src="/lesson-template-library/trong-dong-quarter.webp" alt="" width={512} height={512} className="pointer-events-none absolute -right-10 -top-20 h-64 w-64 opacity-20" />
        <Image aria-hidden src="/lesson-template-library/chim-lac-small.webp" alt="" width={260} height={200} className="pointer-events-none absolute bottom-1 left-2 h-14 w-20 object-contain opacity-25" />
        <div className="relative z-10">
          <p className="text-xs font-semibold uppercase tracking-wide opacity-70">{item.subjectName ?? "Môn học"} · Lớp {item.grade}</p>
          <h2 className="mt-2 text-base font-semibold leading-tight tracking-tight sm:text-lg">{item.title}</h2>
          {item.topic && item.topic.trim().toLocaleLowerCase("vi-VN") !== item.title.trim().toLocaleLowerCase("vi-VN") ? <p className="mt-1 text-xs font-semibold opacity-75">{item.topic}</p> : null}
        </div>
        <span className={`absolute left-3 top-3 inline-flex items-center gap-1 rounded-full border border-white/70 bg-white/85 px-2 py-1 text-[10px] font-semibold shadow-sm ${official ? "text-brand-700" : "text-emerald-700"}`}>{official ? <ShieldCheck className="h-3 w-3" aria-hidden="true" /> : <Users className="h-3 w-3" aria-hidden="true" />} {official ? "1giaovien" : "Cộng đồng"}</span>
        {isNew ? <span className="absolute right-3 top-3 rounded-full bg-brand-500 px-2 py-1 text-[10px] font-semibold text-white shadow-sm">Mới</span> : null}
      </div>
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-ink-500">
          <span className="inline-flex items-center gap-1"><FileCheck2 className="h-4 w-4 text-brand-600" aria-hidden="true" /> {item.subjectName ?? "Môn học"}</span>
          <span aria-hidden="true">·</span><span>Lớp {item.grade}</span>
          {item.durationMinutes ? <><span aria-hidden="true">·</span><span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" aria-hidden="true" /> {item.durationMinutes} phút</span></> : null}
        </div>
        <p className="mt-3 line-clamp-3 text-sm leading-6 text-ink-500">{item.summary || "Giáo án được chia sẻ để bạn tham khảo, chỉnh sửa và bắt đầu tiết dạy nhanh hơn."}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {item.hasSlide ? <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-700"><Presentation className="h-3 w-3" aria-hidden="true" /> Có slide</span> : null}
        </div>
        <div className="mt-4 flex items-center gap-2 border-t border-canvas-200 pt-3">
          {item.contributor?.avatarUrl
            ? <img src={item.contributor.avatarUrl} alt="" aria-hidden="true" loading="lazy" className="h-7 w-7 shrink-0 rounded-full object-cover" />
            : <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-[10px] font-semibold text-brand-700">{initials || "GV"}</span>}
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink-700">{contributorName}</span>
          {item.contributor?.badge ? <span className="hidden rounded-full bg-canvas-100 px-2 py-1 text-[10px] font-semibold text-ink-500 sm:inline-flex">{item.contributor.badge}</span> : null}
        </div>
        <div className="mt-4 flex items-center gap-2 text-xs font-medium text-ink-500"><span className="inline-flex items-center gap-1"><Eye className="h-3.5 w-3.5" aria-hidden="true" /> {item.useCount.toLocaleString("vi-VN")} lượt dùng</span><span>·</span><span>{item.saveCount.toLocaleString("vi-VN")} đã lưu</span></div>
        <div className="mt-4 grid grid-cols-[1fr_auto_auto] gap-2">
          <button type="button" onClick={onPreview} aria-label={`Xem trước ${item.title}`} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-xs font-semibold text-ink-700 transition hover:border-brand-300 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"><Eye className="h-4 w-4" aria-hidden="true" /> Xem trước</button>
          <button type="button" onClick={onUse} disabled={using || disabled} aria-busy={using} aria-label={`Dùng mẫu ${item.title}`} className="h-10 rounded-lg bg-brand-500 px-4 text-xs font-semibold text-white transition hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 disabled:cursor-not-allowed disabled:opacity-60">{using ? "Đang tạo…" : "Dùng mẫu"}</button>
          <div className="relative">
            <button type="button" onClick={onSave} aria-label={saved ? `Bỏ lưu ${item.title}` : `Lưu ${item.title}`} className={`inline-flex h-10 w-10 items-center justify-center rounded-lg border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 ${saved ? "border-brand-300 bg-brand-50 text-brand-700" : "border-canvas-300 bg-canvas-50 text-ink-500 hover:border-brand-300"}`}><Bookmark className="h-4 w-4" weight={saved ? "fill" : undefined} aria-hidden="true" /></button>
            <button type="button" onClick={onReport} title="Báo cáo mẫu này" aria-label={`Báo cáo mẫu ${item.title}`} className="ml-1 inline-flex h-10 w-8 items-center justify-center rounded-lg border border-canvas-300 bg-canvas-50 text-ink-500 hover:border-rose-300 hover:text-rose-600"><Flag className="h-4 w-4" aria-hidden="true" /></button>
          </div>
        </div>
      </div>
    </article>
  );
}
