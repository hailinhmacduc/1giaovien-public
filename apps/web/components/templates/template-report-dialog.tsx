import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { LessonTemplateListItem } from "@soanday/domain";
import { Flag, X } from "../ui/icons.js";

export type TemplateReportReason = "copyright" | "privacy" | "quality" | "incorrect_metadata" | "other";

export function TemplateReportDialog({ item, reason, details, busy, onReasonChange, onDetailsChange, onClose, onSubmit }: {
  item: LessonTemplateListItem;
  reason: TemplateReportReason;
  details: string;
  busy?: boolean;
  onReasonChange: (value: TemplateReportReason) => void;
  onDetailsChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return null;
  // Same containing-block trap as the preview dialog: .page-transition keeps a
  // transform, so a nested `fixed` layer is measured against the page, not the viewport.
  return createPortal(<div className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center sm:p-6"><button type="button" aria-label="Đóng nền báo cáo" onClick={onClose} className="absolute inset-0 h-full w-full cursor-default bg-[#271714]/50 backdrop-blur-sm" /><div role="dialog" aria-modal="true" aria-label="Báo cáo mẫu giáo án" className="relative w-full max-w-lg rounded-2xl border border-[#eadbc6] bg-[#fffdfa] shadow-[0_24px_80px_rgba(39,23,20,0.22)]"><div className="flex items-start justify-between gap-4 border-b border-[#f0e5d6] px-5 py-4"><div><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#a71a14]">BÁO CÁO NỘI DUNG</p><h2 className="mt-1 font-display text-xl font-extrabold text-[#271714]">Báo cáo mẫu giáo án</h2><p className="mt-1 text-sm text-[#806d67]">{item.title}</p></div><button type="button" aria-label="Đóng báo cáo" onClick={onClose} className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#806d67] hover:bg-[#fff1d1]"><X className="h-5 w-5" aria-hidden="true" /></button></div><div className="space-y-4 px-5 py-5"><label className="block text-sm font-bold text-[#542f28]">Lý do<select aria-label="Lý do báo cáo" value={reason} onChange={(event) => onReasonChange(event.target.value as TemplateReportReason)} className="mt-2 h-11 w-full rounded-xl border border-[#eadbc6] bg-[#fffdfa] px-3 text-sm font-medium text-[#271714] outline-none focus:border-[#dcae61]"><option value="copyright">Bản quyền / quyền sử dụng</option><option value="privacy">Có dữ liệu cá nhân</option><option value="quality">Chất lượng nội dung</option><option value="incorrect_metadata">Sai thông tin môn, lớp</option><option value="other">Lý do khác</option></select></label><label className="block text-sm font-bold text-[#542f28]">Mô tả thêm<textarea aria-label="Chi tiết báo cáo" value={details} onChange={(event) => onDetailsChange(event.target.value)} rows={4} maxLength={4000} className="mt-2 w-full rounded-xl border border-[#eadbc6] bg-[#fffdfa] px-3 py-3 text-sm font-medium text-[#271714] outline-none focus:border-[#dcae61]" placeholder="Nêu chi tiết để moderator kiểm tra nhanh hơn…" /></label><p className="flex items-start gap-2 rounded-xl bg-[#fff8e9] px-3 py-3 text-xs leading-5 text-[#806d67]"><Flag className="mt-0.5 h-4 w-4 shrink-0 text-[#a96b1b]" aria-hidden="true" /> Báo cáo được ghi nhận riêng tư và không làm thay đổi mẫu đang công khai.</p><div className="flex justify-end gap-2 border-t border-[#f0e5d6] pt-4"><button type="button" disabled={busy} onClick={onClose} className="h-10 rounded-lg border border-[#eadbc6] px-4 text-xs font-bold text-[#542f28]">Hủy</button><button type="button" disabled={busy} onClick={onSubmit} className="h-10 rounded-lg bg-[#a71a14] px-4 text-xs font-bold text-white disabled:opacity-40">{busy ? "Đang gửi…" : "Gửi báo cáo"}</button></div></div></div></div>, document.body);
}
