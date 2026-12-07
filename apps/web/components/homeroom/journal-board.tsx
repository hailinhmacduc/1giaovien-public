"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { useConfirmedRows } from "./use-confirmed-rows.js";
import { DISCIPLINE_RATINGS, JOURNAL_PERIODS, type DisciplineRating, type JournalDay, type JournalWeekSummary } from "../../lib/homeroom/journal.js";

interface Draft {
  period_no: number;
  subject_id: string;
  teacher_name: string;
  lesson_title: string;
  attendance_summary: string;
  discipline_rating: "" | DisciplineRating;
  note: string;
}

const EMPTY: Draft = { period_no: 1, subject_id: "", teacher_name: "", lesson_title: "", attendance_summary: "", discipline_rating: "", note: "" };

/**
 * Sổ đầu bài theo ngày. Mỗi tiết một dòng; lưu là upsert theo (lớp, ngày, tiết)
 * nên sửa lại tiết đã ghi không tạo dòng trùng.
 */
export function JournalBoard(props: Parameters<typeof JournalDayBoard>[0]) {
  return <JournalDayBoard key={`${props.classId}:${props.day.date}`} {...props} />;
}

function JournalDayBoard({
  classId,
  day,
  subjects,
  weekSummary,
}: {
  classId: string;
  day: JournalDay;
  subjects: Array<{ id: string; name_vi: string }>;
  weekSummary: JournalWeekSummary;
}) {
  const router = useRouter();
  const { rows: entries, confirm, remove: removeConfirmed } = useConfirmedRows(day.entries, { url: `/api/homeroom/journal/${classId}?date=${day.date}`, field: "entries" });
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function edit(entryId: string) {
    const entry = entries.find((candidate) => candidate.id === entryId);
    if (!entry) return;
    setDraft({
      period_no: entry.period_no,
      subject_id: entry.subject_id ?? "",
      teacher_name: entry.teacher_name ?? "",
      lesson_title: entry.lesson_title ?? "",
      attendance_summary: entry.attendance_summary ?? "",
      discipline_rating: entry.discipline_rating ?? "",
      note: entry.note ?? "",
    });
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/homeroom/journal/${classId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          entry_date: day.date,
          period_no: draft.period_no,
          subject_id: draft.subject_id || null,
          teacher_name: draft.teacher_name || null,
          lesson_title: draft.lesson_title || null,
          attendance_summary: draft.attendance_summary || null,
          discipline_rating: draft.discipline_rating || null,
          note: draft.note || null,
        }),
      });
      if (!response.ok) throw new Error("save_failed");
      const { entry } = await response.json();
      if (!active.current) return;
      if (!entry?.id || entry.entry_date !== day.date) throw new Error("invalid_entry");
      confirm(entry);
      setDraft((current) => current === draft ? EMPTY : current);
      router.refresh();
    } catch {
      setError("Không lưu được tiết học. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(entryId: string) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/homeroom/journal/${classId}?id=${entryId}`, { method: "DELETE" });
      if (!response.ok) throw new Error("delete_failed");
      if (!active.current) return;
      removeConfirmed(entryId);
      router.refresh();
    } catch {
      setError("Không xoá được tiết học. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  const inputClass = "rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm";

  return (
    <div className="flex flex-col gap-4">
      <form method="get" className="flex items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-ink-700">Ngày</span>
          <input type="date" name="date" defaultValue={day.date} className={inputClass} />
        </label>
        <button type="submit" className="rounded-md border border-canvas-300 bg-canvas-50 px-4 py-2 text-sm font-medium text-ink-900 hover:bg-canvas-100">Xem</button>
      </form>

      <Card>
        <h2 className="text-base font-semibold text-ink-900">Xếp loại tiết 7 ngày gần nhất</h2>
        <p className="mt-1 text-sm text-ink-500">
          {weekSummary.ratedPeriods > 0
            ? `${weekSummary.ratedPeriods} tiết đã xếp loại — A: ${weekSummary.ratingCounts.A}, B: ${weekSummary.ratingCounts.B}, C: ${weekSummary.ratingCounts.C}. Điểm nề nếp trung bình ${weekSummary.averagePoints}/10.`
            : "Chưa tiết nào được xếp loại trong tuần này."}
        </p>
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-base font-semibold text-ink-900">Ghi tiết học</h2>
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Tiết</span>
            <select value={draft.period_no} onChange={(e) => setDraft({ ...draft, period_no: Number(e.target.value) })} className={inputClass}>
              {JOURNAL_PERIODS.map((period) => <option key={period} value={period}>Tiết {period}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Môn</span>
            <select value={draft.subject_id} onChange={(e) => setDraft({ ...draft, subject_id: e.target.value })} className={inputClass}>
              <option value="">— Chọn môn —</option>
              {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name_vi}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Giáo viên</span>
            <input value={draft.teacher_name} onChange={(e) => setDraft({ ...draft, teacher_name: e.target.value })} className={inputClass} />
          </label>
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Tên bài dạy</span>
            <input value={draft.lesson_title} onChange={(e) => setDraft({ ...draft, lesson_title: e.target.value })} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Sĩ số / vắng</span>
            <input value={draft.attendance_summary} onChange={(e) => setDraft({ ...draft, attendance_summary: e.target.value })} placeholder="40/40" className={inputClass} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Xếp loại tiết</span>
            <select value={draft.discipline_rating} onChange={(e) => setDraft({ ...draft, discipline_rating: e.target.value as Draft["discipline_rating"] })} className={inputClass}>
              <option value="">— Chưa xếp —</option>
              {DISCIPLINE_RATINGS.map((rating) => <option key={rating.value} value={rating.value}>{rating.label}</option>)}
            </select>
          </label>
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Nhận xét</span>
            <input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} className={inputClass} />
          </label>
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={busy}>{busy ? "Đang lưu..." : "Lưu tiết"}</Button>
          {error ? <span role="alert" className="text-sm text-rose-600">{error}</span> : null}
        </div>
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-ink-900">Các tiết ngày {day.date.split("-").reverse().join("/")}</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-left text-xs uppercase text-ink-500">
              <tr>
                <th className="px-2 py-2">Tiết</th>
                <th className="px-2 py-2">Môn</th>
                <th className="px-2 py-2">Giáo viên</th>
                <th className="px-2 py-2">Tên bài dạy</th>
                <th className="px-2 py-2">Sĩ số</th>
                <th className="px-2 py-2">Xếp loại</th>
                <th className="px-2 py-2">Nhận xét</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-canvas-200">
              {entries.toSorted((a, b) => a.period_no - b.period_no).map((entry) => (
                <tr key={entry.id}>
                  <td className="px-2 py-2">{entry.period_no}</td>
                  <td className="px-2 py-2">{entry.subject_name ?? "—"}</td>
                  <td className="px-2 py-2">{entry.teacher_name ?? "—"}</td>
                  <td className="px-2 py-2">{entry.lesson_title ?? "—"}</td>
                  <td className="px-2 py-2">{entry.attendance_summary ?? "—"}</td>
                  <td className="px-2 py-2">{entry.discipline_rating ?? "—"}</td>
                  <td className="px-2 py-2">{entry.note ?? "—"}</td>
                  <td className="px-2 py-2 text-right">
                    <button type="button" onClick={() => edit(entry.id)} className="text-brand-600 hover:underline">Sửa</button>
                    <button type="button" onClick={() => remove(entry.id)} disabled={busy} className="ml-3 text-rose-600 hover:underline">Xoá</button>
                  </td>
                </tr>
              ))}
              {entries.length === 0 ? (
                <tr><td colSpan={8} className="px-2 py-6 text-center text-ink-400">Chưa ghi tiết nào cho ngày này.</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
