"use client";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AGE_GROUPS } from "../../lib/preschool/workspace.js";
import { calendarEventInputSchema, EVENT_COLORS, EVENT_TYPES, type CalendarEventInput, type PreschoolCalendarEvent } from "../../lib/preschool/events.js";
import { Save, Trash2, X } from "../ui/icons.js";

export function EventEditor({ initial, existing, onClose, onSaved, onDeleted }: {
  initial: CalendarEventInput;
  existing?: PreschoolCalendarEvent;
  onClose: () => void;
  onSaved: (event: PreschoolCalendarEvent) => void;
  onDeleted: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const requestId = useRef(existing?.id ?? crypto.randomUUID());
  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close(); }, []);
  function close() {
    if (!busy && (JSON.stringify(draft) === JSON.stringify(initial) || window.confirm("Sự kiện chưa lưu. Bạn muốn đóng và bỏ thay đổi?"))) onClose();
  }
  async function save() {
    const parsed = calendarEventInputSchema.safeParse(draft);
    if (!parsed.success) { setError("Kiểm tra tên, ngày và khoảng thời gian của sự kiện."); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch(existing ? `/api/preschool/events/${existing.id}` : "/api/preschool/events", {
        method: existing ? "PATCH" : "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(existing ? { revision: existing.revision, event: parsed.data } : { id: requestId.current, event: parsed.data }),
      });
      if (response.status === 409) throw new Error("Sự kiện đã được sửa ở nơi khác. Hãy tải lại lịch rồi thử lại.");
      if (!response.ok) throw new Error("Chưa lưu được sự kiện. Vui lòng thử lại.");
      onSaved(((await response.json()) as { event: PreschoolCalendarEvent }).event);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Không thể lưu sự kiện."); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!existing || !window.confirm(`Xóa sự kiện “${existing.title}”?`)) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/preschool/events/${existing.id}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ revision: existing.revision }) });
      if (response.status === 409) throw new Error("Sự kiện đã được sửa ở nơi khác. Hãy tải lại lịch rồi thử lại.");
      if (!response.ok) throw new Error("Chưa xóa được sự kiện. Vui lòng thử lại.");
      onDeleted();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Không thể xóa sự kiện."); setBusy(false); }
  }
  return createPortal(<dialog ref={dialog} className="ps-editor ps-event-editor" onCancel={(e) => { e.preventDefault(); close(); }}>
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <header className="ps-editor-head"><div><p className="ps-eyebrow">LỊCH MẦM NON</p><h2>{existing ? "Chỉnh sửa sự kiện" : "Tạo sự kiện mới"}</h2></div><button type="button" aria-label="Đóng sự kiện" className="ps-icon-button" disabled={busy} onClick={close}><X /></button></header>
      <fieldset className="ps-editor-body" disabled={busy}>
        <p className="ps-notice">Dùng cho việc dạy học, sinh nhật, họp phụ huynh hoặc hoạt động riêng của lớp. Đây không phải giáo án.</p>
        <label>Tên sự kiện<input aria-label="Tên sự kiện" required maxLength={160} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="VD: Sinh nhật bé Na" /></label>
        <div className="ps-form-grid"><label>Loại sự kiện<select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value as CalendarEventInput["type"] })}>{EVENT_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><label>Độ tuổi / lớp<select value={draft.ageGroup} onChange={(e) => setDraft({ ...draft, ageGroup: e.target.value as CalendarEventInput["ageGroup"] })}>{AGE_GROUPS.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}</select></label></div>
        <div className="ps-form-grid"><label>Ngày<input type="date" required value={draft.eventDate} onChange={(e) => setDraft({ ...draft, eventDate: e.target.value })} /></label><label>Màu trên lịch<select value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value as CalendarEventInput["color"] })}>{EVENT_COLORS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label></div>
        <div className="ps-form-grid"><label>Giờ bắt đầu (tùy chọn)<input type="time" value={draft.startTime ?? ""} onChange={(e) => setDraft({ ...draft, startTime: e.target.value || null, endTime: e.target.value ? draft.endTime : null })} /></label><label>Giờ kết thúc (tùy chọn)<input type="time" disabled={!draft.startTime} value={draft.endTime ?? ""} onChange={(e) => setDraft({ ...draft, endTime: e.target.value || null })} /></label></div>
        <label>Địa điểm (tùy chọn)<input maxLength={200} value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} placeholder="VD: Sân trường" /></label>
        <label>Ghi chú (tùy chọn)<textarea rows={4} maxLength={2000} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} placeholder="Đồ dùng cần chuẩn bị hoặc lời nhắc cho cô…" /></label>
      </fieldset>
      <footer className="ps-editor-foot">{error ? <p role="alert">{error}</p> : <span>{busy ? "Đang xử lý…" : "Sự kiện sẽ hiển thị riêng trên lịch"}</span>}{existing ? <button type="button" className="ps-event-delete" onClick={() => void remove()} disabled={busy}><Trash2 size={18} /> Xóa sự kiện</button> : null}<button className="ps-primary" type="submit" disabled={busy}><Save size={18} /> {busy ? "Đang lưu…" : "Lưu sự kiện"}</button></footer>
    </form>
  </dialog>, document.body);
}
