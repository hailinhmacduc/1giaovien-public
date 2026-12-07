"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { Printer } from "../ui/icons.js";
import {
  PARENT_ATTENDANCE_OPTIONS,
  summarizeMeetingAttendance,
  type MeetingsView,
  type ParentAttendance,
} from "../../lib/homeroom/meetings.js";

/**
 * Họp phụ huynh: lịch họp, điểm danh phụ huynh, biên bản.
 *
 * Lưu biên bản và lưu điểm danh là hai lần PATCH riêng, mỗi lần chỉ gửi trường
 * mình sửa — gửi cả object sẽ ghi đè mất phần người kia vừa nhập.
 */
export function MeetingsBoard({ classId, initial }: { classId: string; initial: MeetingsView }) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(initial.meetings[0]?.id ?? null);
  const [draft, setDraft] = useState({ meeting_date: new Date().toISOString().slice(0, 10), title: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Lùi về buổi gần nhất khi chưa chọn gì: lần render đầu lớp có thể chưa có
  // buổi họp nào (selectedId = null), tạo xong thì danh sách mới về mà useState
  // vẫn giữ null — giáo viên vừa tạo lại thấy màn hình "Chọn hoặc tạo một buổi
  // họp". Cũng là cách xử lý khi xoá đúng buổi đang mở.
  const selected = initial.meetings.find((meeting) => meeting.id === selectedId) ?? initial.meetings[0] ?? null;
  const [agenda, setAgenda] = useState(selected?.agenda ?? "");
  const [minutes, setMinutes] = useState(selected?.minutes ?? "");
  const [attendance, setAttendance] = useState<Record<string, ParentAttendance>>(selected?.attendance ?? {});
  const [loadedId, setLoadedId] = useState<string | null>(selected?.id ?? null);

  // Chọn buổi khác thì nạp lại nội dung của buổi đó (không dùng useEffect để
  // tránh ghi đè lên phần giáo viên đang gõ dở của chính buổi đang mở).
  if (selected && selected.id !== loadedId) {
    setLoadedId(selected.id);
    setAgenda(selected.agenda ?? "");
    setMinutes(selected.minutes ?? "");
    setAttendance(selected.attendance);
  }

  const summary = selected ? summarizeMeetingAttendance({ ...selected, attendance }, initial.roster) : null;
  const inputClass = "rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm";

  async function createMeeting() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/homeroom/meetings/${classId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ meeting_date: draft.meeting_date, title: draft.title || null }),
      });
      if (!response.ok) throw new Error("failed");
      setDraft({ meeting_date: new Date().toISOString().slice(0, 10), title: "" });
      router.refresh();
    } catch {
      setError("Không tạo được buổi họp. Kiểm tra lại ngày họp.");
    } finally {
      setBusy(false);
    }
  }

  async function patch(payload: Record<string, unknown>) {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/homeroom/meetings/${classId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: selected.id, ...payload }),
      });
      if (!response.ok) throw new Error("failed");
      router.refresh();
    } catch {
      setError("Không lưu được. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  async function removeMeeting(meetingId: string) {
    setBusy(true);
    try {
      await fetch(`/api/homeroom/meetings/${classId}?id=${meetingId}`, { method: "DELETE" });
      if (selectedId === meetingId) setSelectedId(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-ink-700">Ngày họp</span>
          <input type="date" value={draft.meeting_date} onChange={(e) => setDraft({ ...draft, meeting_date: e.target.value })} className={inputClass} />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium text-ink-700">Tên buổi họp</span>
          <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Họp phụ huynh đầu năm" className={inputClass} />
        </label>
        <Button onClick={createMeeting} disabled={busy}>Tạo buổi họp</Button>
        {error ? <span role="alert" className="text-sm text-rose-600">{error}</span> : null}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <h2 className="text-base font-semibold text-ink-900">Các buổi họp</h2>
          <ul className="mt-3 divide-y divide-canvas-200 text-sm">
            {initial.meetings.map((meeting) => (
              <li key={meeting.id} className="flex items-center justify-between gap-2 py-2">
                <button
                  type="button"
                  onClick={() => setSelectedId(meeting.id)}
                  className={`flex-1 text-left ${meeting.id === selected?.id ? "font-semibold text-brand-600" : "text-ink-700"}`}
                >
                  {meeting.meeting_date.split("-").reverse().join("/")} — {meeting.title ?? "Họp phụ huynh"}
                </button>
                <button type="button" onClick={() => removeMeeting(meeting.id)} disabled={busy} className="text-rose-600 hover:underline">Xoá</button>
              </li>
            ))}
            {initial.meetings.length === 0 ? <li className="py-4 text-center text-ink-400">Chưa có buổi họp nào.</li> : null}
          </ul>
        </Card>

        <Card className="lg:col-span-2">
          {selected ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-ink-900">
                  {selected.title ?? "Họp phụ huynh"} — {selected.meeting_date.split("-").reverse().join("/")}
                </h2>
                <a
                  href={`/so-chu-nhiem/${classId}/in?sheet=bien-ban&meeting=${selected.id}`}
                  className="inline-flex items-center gap-2 rounded-lg border border-canvas-300 px-3 py-1.5 text-sm font-medium text-ink-700"
                >
                  <Printer className="h-4 w-4" aria-hidden="true" /> Bản in biên bản
                </a>
              </div>

              {summary ? (
                <p className="text-sm text-ink-500">
                  Có mặt {summary.present} · Đi thay {summary.proxy} · Vắng {summary.absent} · Chưa điểm danh {summary.unrecorded} / {summary.total} phụ huynh
                </p>
              ) : null}

              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-ink-700">Nội dung dự kiến</span>
                <textarea value={agenda} onChange={(e) => setAgenda(e.target.value)} rows={3} className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-ink-700">Biên bản</span>
                <textarea value={minutes} onChange={(e) => setMinutes(e.target.value)} rows={6} className={inputClass} />
              </label>
              <div>
                <Button onClick={() => patch({ agenda, minutes })} disabled={busy}>Lưu biên bản</Button>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-ink-800">Điểm danh phụ huynh</h3>
                <div className="mt-2 max-h-96 overflow-y-auto rounded-lg border border-canvas-200">
                  <table className="min-w-full text-sm">
                    <tbody className="divide-y divide-canvas-200">
                      {initial.roster.map((student) => (
                        <tr key={student.student_id}>
                          <td className="px-3 py-2">{student.full_name}</td>
                          <td className="px-3 py-2">
                            <select
                              aria-label={`Phụ huynh em ${student.full_name}`}
                              value={attendance[student.student_id] ?? ""}
                              onChange={(event) => setAttendance({ ...attendance, [student.student_id]: event.target.value as ParentAttendance })}
                              className="rounded-md border border-canvas-300 px-2 py-1 text-sm"
                            >
                              <option value="">— Chưa điểm danh —</option>
                              {PARENT_ATTENDANCE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-2">
                  <Button variant="secondary" onClick={() => patch({ attendance })} disabled={busy}>Lưu điểm danh</Button>
                </div>
              </div>
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-ink-400">Chọn hoặc tạo một buổi họp để nhập biên bản.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
