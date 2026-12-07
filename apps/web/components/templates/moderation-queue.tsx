"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Clock, Eye, FileCheck2, FolderOpen, RefreshCw, ShieldCheck, Trash2, X } from "../ui/icons.js";
import { Modal } from "../ui/modal.js";

type QueueItem = {
  revisionId: string;
  templateId: string;
  revisionNo: number;
  title: string;
  educationLevel: string | null;
  grade: number | null;
  subjectId: string | null;
  durationMinutes: number | null;
  status: string;
  templateStatus: string | null;
  contributorName: string;
  sourceType: string;
  sourceFileName: string | null;
  aiPrecheck: { decision?: string; summary?: string; flags?: Array<{ code?: string; severity?: string; message?: string }> } | null;
  moderationSummary: { note?: string } | null;
  structuredContent?: unknown;
  sourceSnapshot?: unknown;
  attachments?: unknown;
  moderationEvents?: Array<{ action?: string; note?: string; created_at?: string }>;
  submittedAt: string | null;
  hasPublishedPointer: boolean;
};

type Action = "approve" | "needs-changes" | "reject";

export function ModerationQueue() {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [selected, setSelected] = useState<QueueItem | null>(null);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Sharing publishes straight to the library, so PENDING_REVIEW is normally empty and
  // the real moderation work is reviewing what is already public.
  const [queueStatus, setQueueStatus] = useState<"PUBLISHED" | "PENDING_REVIEW">("PUBLISHED");

  async function load(status: "PUBLISHED" | "PENDING_REVIEW" = queueStatus) {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/template-revisions?status=${status}&limit=50`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Không tải được hàng đợi duyệt");
      setItems(Array.isArray(body.items) ? body.items : []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không tải được hàng đợi duyệt.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(queueStatus); }, [queueStatus]);

  async function removeTemplate(templateId: string, mode: "takedown" | "delete") {
    const response = await fetch(`/api/admin/lesson-templates/${encodeURIComponent(templateId)}?mode=${mode}`, { method: "DELETE" });
    if (response.status === 409) throw new Error("Mẫu này đã có thầy cô dùng nên không xóa hẳn được. Hãy chọn “Gỡ khỏi thư viện”.");
    if (response.status === 403) throw new Error("Tài khoản này chưa có quyền kiểm duyệt giáo án.");
    if (!response.ok) throw new Error("Không thực hiện được. Vui lòng thử lại.");
    setNotice(mode === "delete" ? "Đã xóa hẳn mẫu giáo án." : "Đã gỡ mẫu khỏi thư viện.");
    await load(queueStatus);
  }

  async function openReview(item: QueueItem) {
    setSelected(item);
    setNote(item.moderationSummary?.note ?? "");
    try {
      const response = await fetch(`/api/admin/template-revisions/${encodeURIComponent(item.revisionId)}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.revision) return;
      setSelected((current) => current?.revisionId === item.revisionId ? { ...current, ...body.revision } : current);
    } catch {
      setError("Không tải được nội dung bản duyệt. Bạn vẫn có thể xem metadata và AI precheck.");
    }
  }

  async function moderate(action: Action) {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/template-revisions/${selected.revisionId}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ note }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Không cập nhật được trạng thái duyệt");
      setNotice(action === "approve" ? "Đã duyệt và xuất bản revision." : action === "needs-changes" ? "Đã gửi yêu cầu chỉnh sửa cho giáo viên." : "Đã từ chối revision.");
      setSelected(null);
      setNote("");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không cập nhật được trạng thái duyệt.");
    } finally {
      setBusy(false);
    }
  }

  const flaggedCount = useMemo(() => items.filter((item) => item.aiPrecheck?.decision !== "PASS").length, [items]);

  return <section className="lesson-template-moderation mx-auto max-w-6xl space-y-5"><header className="flex flex-col justify-between gap-4 rounded-[1.45rem] border border-[#eadbc6] bg-[#fffdf9] p-5 shadow-[0_8px_28px_rgba(91,47,24,0.05)] sm:flex-row sm:items-end sm:p-7"><div><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#a71a14]">QUẢN TRỊ NỘI DUNG</p><h1 className="mt-2 font-display text-2xl font-extrabold tracking-[-0.03em] text-[#271714] sm:text-3xl">Kiểm duyệt giáo án chia sẻ</h1><p className="mt-2 text-sm leading-6 text-[#806d67]">Giáo viên chia sẻ là công khai ngay. Bạn xem lại mẫu đang công khai và gỡ hoặc xóa mẫu sai, trùng, kém chất lượng.</p></div><button type="button" onClick={() => void load(queueStatus)} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#eadbc6] px-4 text-sm font-bold text-[#542f28]"><RefreshCw className="h-4 w-4" aria-hidden="true" /> Làm mới</button></header><div className="flex flex-wrap gap-1 rounded-2xl border border-[#eadbc6] bg-[#fffdfa] p-2" role="tablist" aria-label="Nhóm giáo án"><button type="button" role="tab" aria-selected={queueStatus === "PUBLISHED"} onClick={() => setQueueStatus("PUBLISHED")} className={`rounded-xl px-3 py-2 text-xs font-bold ${queueStatus === "PUBLISHED" ? "bg-[#fff1d1] text-[#9a6418]" : "text-[#806d67]"}`}>Đang công khai</button><button type="button" role="tab" aria-selected={queueStatus === "PENDING_REVIEW"} onClick={() => setQueueStatus("PENDING_REVIEW")} className={`rounded-xl px-3 py-2 text-xs font-bold ${queueStatus === "PENDING_REVIEW" ? "bg-[#fff1d1] text-[#9a6418]" : "text-[#806d67]"}`}>Chờ duyệt</button></div><div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Metric icon={Clock} label={queueStatus === "PUBLISHED" ? "Đang công khai" : "Chờ duyệt"} value={items.length} /><Metric icon={ShieldCheck} label="Có cảnh báo AI" value={flaggedCount} /><Metric icon={FileCheck2} label="Quy trình" value="Hậu kiểm" /></div>{notice ? <p role="status" className="rounded-xl border border-[#cfe5d0] bg-[#f3fbf1] px-4 py-3 text-sm font-semibold text-[#287c46]">{notice}</p> : null}{loading ? <div className="rounded-2xl border border-[#eadbc6] bg-[#fffdfa] px-5 py-14 text-center text-sm text-[#806d67]">Đang tải hàng đợi…</div> : error ? <div role="alert" className="rounded-xl border border-[#efc8c5] bg-[#fff0ef] px-4 py-3 text-sm font-semibold text-[#a71a14]">{error}</div> : items.length === 0 ? <div className="rounded-2xl border border-dashed border-[#d9c49f] bg-[#fff8e9] px-5 py-14 text-center"><CheckCircle2 className="mx-auto h-8 w-8 text-[#287c46]" aria-hidden="true" /><h2 className="mt-3 font-display text-lg font-extrabold text-[#542f28]">{queueStatus === "PUBLISHED" ? "Thư viện chưa có mẫu nào" : "Không có mẫu chờ duyệt"}</h2><p className="mt-1 text-sm text-[#806d67]">{queueStatus === "PUBLISHED" ? "Chưa có giáo án nào được chia sẻ công khai." : "Chia sẻ hiện công khai ngay nên hàng đợi này thường trống."}</p></div> : <div className="grid gap-3">{items.map((item) => <QueueRow key={item.revisionId} item={item} published={queueStatus === "PUBLISHED"} onReview={() => void openReview(item)} onRemove={removeTemplate} />)}</div>}{selected ? <ReviewPanel item={selected} note={note} onNoteChange={setNote} busy={busy} onClose={() => setSelected(null)} onAction={moderate} /> : null}</section>;
}

function QueueRow({ item, published, onReview, onRemove }: { item: QueueItem; published: boolean; onReview: () => void; onRemove: (templateId: string, mode: "takedown" | "delete") => Promise<void> }) {
  const decision = item.aiPrecheck?.decision ?? "—";
  const decisionClass = decision === "PASS" ? "bg-[#e8f5e9] text-[#287c46]" : decision === "FAIL" ? "bg-[#fff0ef] text-[#a71a14]" : "bg-[#fff1d1] text-[#9a6418]";
  return <article className="rounded-2xl border border-[#eadbc6] bg-[#fffdfa] p-4 shadow-[0_4px_16px_rgba(91,47,24,0.04)] sm:p-5"><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${published ? "bg-[#e8f5e9] text-[#287c46]" : "bg-[#fff1d1] text-[#9a6418]"}`}>{published ? "Đang công khai" : "Chờ duyệt"}</span><span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${decisionClass}`}>AI: {decision}</span>{item.hasPublishedPointer ? <span className="rounded-full bg-[#edf5ff] px-2.5 py-1 text-[11px] font-bold text-[#37658e]">Giữ bản đang đăng</span> : null}</div><h2 className="mt-2 truncate font-display text-lg font-extrabold text-[#271714]">{item.title}</h2><p className="mt-1 text-sm text-[#806d67]">{item.contributorName} · Lớp {item.grade ?? "—"} · Revision {item.revisionNo} · {item.sourceFileName ?? (item.sourceType === "UPLOAD" ? "File upload" : "Giáo án 1giaovien")}</p></div><div className="flex shrink-0 flex-wrap items-center gap-2"><button type="button" onClick={onReview} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#a71a14] px-4 text-xs font-bold text-white"><Eye className="h-4 w-4" aria-hidden="true" /> Xem nội dung</button>{published ? <RemoveTemplateActions item={item} onRemove={onRemove} /> : null}</div></div>{item.aiPrecheck?.summary ? <p className="mt-4 rounded-xl bg-[#fbf3e5] px-3 py-3 text-xs leading-5 text-[#806d67]">{item.aiPrecheck.summary}{item.aiPrecheck.flags?.length ? ` · ${item.aiPrecheck.flags.length} cờ AI` : ""}</p> : null}</article>;
}

function RemoveTemplateActions({ item, onRemove }: { item: QueueItem; onRemove: (templateId: string, mode: "takedown" | "delete") => Promise<void> }) {
  const [mode, setMode] = useState<"takedown" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (!mode) return;
    setBusy(true);
    setError(null);
    try { await onRemove(item.templateId, mode); setMode(null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Không thực hiện được."); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" onClick={() => setMode("takedown")} className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#d9c49f] px-3 text-xs font-bold text-[#9a6418]"><FolderOpen className="h-4 w-4" aria-hidden="true" /> Gỡ khỏi thư viện</button>
    <button type="button" onClick={() => setMode("delete")} className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#d89791] px-3 text-xs font-bold text-[#a71a14]"><Trash2 className="h-4 w-4" aria-hidden="true" /> Xóa hẳn</button>
    {mode ? <Modal
      title={mode === "delete" ? "Xóa hẳn mẫu giáo án này?" : "Gỡ mẫu khỏi thư viện?"}
      onClose={() => { if (!busy) { setMode(null); setError(null); } }}
      footer={<>
        <button type="button" disabled={busy} onClick={() => setMode(null)} className="h-10 rounded-lg border border-canvas-300 px-4 text-sm font-semibold text-ink-700 disabled:opacity-50">Hủy</button>
        <button type="button" disabled={busy} onClick={() => void confirm()} className={`h-10 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50 ${mode === "delete" ? "bg-rose-600 hover:bg-rose-700" : "bg-brand-500 hover:bg-brand-600"}`}>{busy ? "Đang xử lý…" : mode === "delete" ? "Xóa hẳn" : "Gỡ khỏi thư viện"}</button>
      </>}
    >
      <ul className="grid gap-2 text-sm leading-6 text-ink-700">
        <li>• “{item.title}” của {item.contributorName}.</li>
        {mode === "delete"
          ? <><li>• Xóa hẳn khỏi hệ thống, <strong>không khôi phục được</strong>.</li><li>• Nếu đã có thầy cô dùng mẫu này, hệ thống sẽ từ chối để giữ lịch sử — khi đó hãy chọn “Gỡ khỏi thư viện”.</li></>
          : <><li>• Mẫu biến mất khỏi thư viện nhưng <strong>giữ lại toàn bộ lịch sử</strong> và ghi nhật ký kiểm duyệt.</li><li>• Tác giả không đưa lại được; muốn chia sẻ lại phải tạo lượt mới.</li></>}
        <li>• Giáo án của thầy cô đã bấm “Dùng mẫu” <strong>vẫn còn nguyên</strong>.</li>
      </ul>
      {error ? <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">{error}</p> : null}
    </Modal> : null}
  </>;
}

function ReviewPanel({ item, note, onNoteChange, busy, onClose, onAction }: { item: QueueItem; note: string; onNoteChange: (value: string) => void; busy: boolean; onClose: () => void; onAction: (action: Action) => void }) {
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#271714]/45 p-3 sm:items-center sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div role="dialog" aria-modal="true" aria-label={`Review ${item.title}`} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#eadbc6] bg-[#fffdfa] shadow-[0_24px_80px_rgba(39,23,20,0.22)]"><div className="flex items-start justify-between gap-4 border-b border-[#f0e5d6] px-5 py-4"><div><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#a71a14]">REVISION {item.revisionNo}</p><h2 className="mt-1 font-display text-xl font-extrabold text-[#271714]">{item.title}</h2><p className="mt-1 text-sm text-[#806d67]">{item.contributorName} · {item.sourceFileName ?? "Nguồn nội bộ"}</p></div><button type="button" aria-label="Đóng review" onClick={onClose} className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#806d67] hover:bg-[#fff1d1]"><X className="h-5 w-5" aria-hidden="true" /></button></div><div className="space-y-4 px-5 py-5"><div className="grid gap-3 sm:grid-cols-3"><Summary label="Cấp · lớp" value={`${item.educationLevel ?? "—"} · ${item.grade ?? "—"}`} /><Summary label="Thời lượng" value={`${item.durationMinutes ?? "—"} phút`} /><Summary label="AI precheck" value={item.aiPrecheck?.decision ?? "—"} /></div><ModerationPreview item={item} />{item.aiPrecheck?.flags?.length ? <div className="rounded-xl border border-[#ecd3a7] bg-[#fff8e9] p-4"><p className="text-xs font-bold uppercase tracking-[0.1em] text-[#9a6418]">Cờ cần đối chiếu</p><ul className="mt-2 grid gap-2 text-sm leading-5 text-[#806d67]">{item.aiPrecheck.flags.map((flag, index) => <li key={`${flag.code ?? "flag"}-${index}`}><strong>{flag.severity ?? "INFO"}:</strong> {flag.message ?? "Cần moderator xem"}</li>)}</ul></div> : <p className="rounded-xl bg-[#f3fbf1] px-4 py-3 text-sm text-[#287c46]">AI không phát hiện cờ cần xử lý.</p>}<label className="block text-sm font-bold text-[#542f28]">Ghi chú moderator<textarea aria-label="Ghi chú review" value={note} onChange={(event) => onNoteChange(event.target.value)} rows={4} maxLength={4000} className="mt-2 w-full rounded-xl border border-[#eadbc6] bg-[#fffdfa] px-3 py-3 text-sm font-medium text-[#271714] outline-none focus:border-[#dcae61] focus:ring-2 focus:ring-[#f8dfad]" placeholder="Nêu rõ điểm cần chỉnh hoặc căn cứ duyệt…" /></label><div className="flex flex-wrap justify-end gap-2 border-t border-[#f0e5d6] pt-4"><button type="button" disabled={busy} onClick={() => onAction("reject")} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#d89791] px-3 text-xs font-bold text-[#a71a14] disabled:opacity-40"><AlertCircle className="h-4 w-4" aria-hidden="true" /> Từ chối</button><button type="button" disabled={busy} onClick={() => onAction("needs-changes")} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#d9c49f] px-3 text-xs font-bold text-[#9a6418] disabled:opacity-40">Yêu cầu chỉnh sửa</button><button type="button" disabled={busy} onClick={() => onAction("approve")} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#287c46] px-4 text-xs font-bold text-white disabled:opacity-40"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Duyệt & xuất bản</button></div></div></div></div>;
}

function ModerationPreview({ item }: { item: QueueItem }) {
  const content = isRecord(item.structuredContent) ? item.structuredContent : null;
  const metadata = content && isRecord(content.metadata) ? content.metadata : null;
  const objectives = content && Array.isArray(content.objectives) ? content.objectives.length : 0;
  const activities = content && Array.isArray(content.activities) ? content.activities.length : 0;
  const pendingUpload = item.sourceType === "UPLOAD" && content?.status === "pending_parse";
  return <section className="rounded-xl border border-[#eadbc6] bg-[#fff8e9] p-4"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.1em] text-[#9a6418]">Xem trước nội dung</p><p className="mt-1 text-sm font-semibold text-[#542f28]">{item.sourceType === "UPLOAD" ? `File gốc: ${item.sourceFileName ?? "PDF/DOCX"}` : "Snapshot LessonPlanV1"}</p></div><span className="rounded-full bg-[#fffdfa] px-2.5 py-1 text-[11px] font-bold text-[#806d67]">Revision {item.revisionNo}</span></div>{pendingUpload ? <p className="mt-3 rounded-lg border border-[#ecd3a7] bg-[#fff1d1] px-3 py-2 text-xs leading-5 text-[#8a5b1d]">File upload đang chờ chuyển thành LessonPlanV1; hệ thống sẽ không cho xuất bản khi chưa có nội dung canonical.</p> : <div className="mt-3 grid gap-2 sm:grid-cols-3"><Summary label="Tiêu đề nguồn" value={typeof metadata?.title === "string" ? metadata.title : item.title} /><Summary label="Mục tiêu" value={`${objectives} mục`} /><Summary label="Hoạt động" value={`${activities} hoạt động`} /></div>}{item.moderationEvents?.length ? <p className="mt-3 text-xs font-semibold text-[#806d67]">Lịch sử duyệt: {item.moderationEvents.length} sự kiện gần nhất.</p> : null}</section>;
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }

function Summary({ label, value }: { label: string; value: string }) { return <div className="rounded-xl border border-[#f0e5d6] bg-[#fffdfa] p-3"><p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#a28c83]">{label}</p><p className="mt-1 text-sm font-bold text-[#542f28]">{value}</p></div>; }
function Metric({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: number | string }) { return <div className="rounded-2xl border border-[#eadbc6] bg-[#fffdfa] p-4"><Icon className="h-5 w-5 text-[#a71a14]" aria-hidden="true" /><p className="mt-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[#a28c83]">{label}</p><p className="mt-1 font-display text-2xl font-extrabold text-[#542f28]">{value}</p></div>; }
