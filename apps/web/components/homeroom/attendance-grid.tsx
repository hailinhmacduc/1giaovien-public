"use client";

import { useEffect, useState } from "react";
import { Card } from "../ui/card.js";
import { Chip } from "./chips.js";
import { StudentAvatar } from "./student-avatar.js";

type Status = "present" | "excused_absent" | "unexcused_absent" | "late" | "early_leave";

interface Row {
  studentId: string;
  studentCode: string | null;
  fullName: string;
  gender: string | null;
  status: Status;
  lateMinutes: number | null;
  reason: string | null;
  note: string | null;
}
interface LeaveRow { id: string; student_name: string; start_at: string; end_at: string; reason: string | null; status: string }

/** Nhãn ngắn để năm nút vừa một thẻ; nhãn đầy đủ đọc bằng `title` và `aria-label`. */
const STATUSES: Array<{ value: Status; short: string; long: string }> = [
  { value: "present", short: "Có mặt", long: "Có mặt" },
  { value: "late", short: "Muộn", long: "Đi muộn" },
  { value: "excused_absent", short: "Nghỉ P", long: "Nghỉ có phép" },
  { value: "unexcused_absent", short: "Nghỉ KP", long: "Nghỉ không phép" },
  { value: "early_leave", short: "Về sớm", long: "Về sớm" },
];

/**
 * Điểm danh hằng ngày: mỗi em là một thẻ có ảnh vẽ, trạng thái đọc được bằng
 * màu nền.
 *
 * Trước đây đây là bảng ba cột. Với sĩ số bốn mươi, cô phải dò theo dòng để
 * tìm em vắng, và mỗi dòng đều bày sẵn một ô "lý do" trống dù chín phần mười
 * số em đi học bình thường. Lưới thẻ cho biết ai vắng chỉ bằng màu, còn ô lý do
 * chỉ hiện ra ở đúng em cần ghi.
 *
 * Vẫn là sửa cục bộ rồi lưu một lần (`homeroom_save_attendance` idempotent), và
 * vẫn đủ cả năm trạng thái — bấm thẳng vào trạng thái muốn chọn, không phải bấm
 * vòng qua các trạng thái khác.
 */
export function AttendanceGrid({
  classId,
  date,
  sessionCode = "day",
  initialRows,
  initialLeaves,
}: {
  classId: string;
  date: string;
  /** Buổi/tiết đang điểm danh; phải gửi kèm khi lưu để không ghi đè buổi khác. */
  sessionCode?: string;
  initialRows: Row[];
  initialLeaves: LeaveRow[];
}) {
  const [rows, setRows] = useState<Row[]>(initialRows);
  const [leaves, setLeaves] = useState<LeaveRow[]>(initialLeaves);
  // Đổi ngày hoặc buổi/tiết là server render lại với dữ liệu khác; useState chỉ
  // nhận giá trị khởi tạo lần đầu nên phải đồng bộ lại, không thì lưới vẫn hiện
  // trạng thái của buổi trước.
  useEffect(() => { setRows(initialRows); setDirty(false); }, [initialRows]);
  useEffect(() => { setLeaves(initialLeaves); }, [initialLeaves]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [issues, setIssues] = useState<Array<{ studentId: string; message: string }>>([]);

  function setStatus(studentId: string, status: Status) {
    setRows((prev) => prev.map((r) => (
      r.studentId === studentId
        ? { ...r, status, lateMinutes: status === "late" ? r.lateMinutes ?? 5 : null }
        : r
    )));
    setDirty(true);
  }
  function setRowField(studentId: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.studentId === studentId ? { ...r, ...patch } : r)));
    setIssues((prev) => prev.filter((issue) => issue.studentId !== studentId));
    setDirty(true);
  }
  function markAllPresent() {
    setRows((prev) => prev.map((r) => ({ ...r, status: "present", lateMinutes: null })));
    setDirty(true);
  }

  async function save() {
    setSaving(true);
    setNote(null);
    setIssues([]);
    try {
      const res = await fetch(`/api/homeroom/attendance/${classId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          date,
          session: sessionCode,
          records: rows.map((r) => ({ studentId: r.studentId, status: r.status, lateMinutes: r.lateMinutes, reason: r.reason, note: r.note })),
        }),
      });
      if (!res.ok) {
        // The API names each rejected student; say who and why instead of a
        // bare "try again", or the teacher has no idea which card to fix.
        const body = (await res.json().catch(() => null)) as { issues?: unknown } | null;
        const rejected = Array.isArray(body?.issues)
          ? body.issues.filter((issue): issue is { studentId: string; message: string } =>
              typeof issue?.studentId === "string" && typeof issue?.message === "string")
          : [];
        if (rejected.length === 0) throw new Error("fail");
        setIssues(rejected);
        return;
      }
      setDirty(false);
      setNote("Đã lưu điểm danh.");
    } catch {
      setNote("Lưu thất bại, vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }

  async function reviewLeave(id: string, decision: "approved" | "rejected") {
    const res = await fetch(`/api/homeroom/attendance/${classId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "review", requestId: id, decision }),
    });
    if (res.ok) setLeaves((prev) => prev.map((l) => (l.id === id ? { ...l, status: decision } : l)));
  }

  const counts = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="flex flex-col gap-3 lg:col-span-2">
        <div className="hr-att-bar">
          <div className="hr-att-counts">
            {STATUSES.map((s) => (
              <span key={s.value} className="hr-count" data-s={s.value}>
                {s.short} <b>{counts[s.value] ?? 0}</b>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <button type="button" className="hr-btn hr-btn-ghost" onClick={markAllPresent}>Tất cả có mặt</button>
            <button type="button" className="hr-btn hr-btn-primary" onClick={save} disabled={saving || !dirty}>
              {saving ? "Đang lưu…" : "Lưu điểm danh"}
            </button>
          </div>
        </div>
        {note ? <p className="text-sm text-ink-700" aria-live="polite">{note}</p> : null}
        {issues.length > 0 ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">
            <p className="font-medium">Chưa lưu được điểm danh:</p>
            <ul className="mt-1 list-disc pl-5">
              {issues.map((issue) => (
                <li key={issue.studentId}>
                  {rows.find((r) => r.studentId === issue.studentId)?.fullName ?? "Học sinh"}: {issue.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="hr-att-grid">
          {rows.map((r) => (
            <div key={r.studentId} className="hr-att-card" data-s={r.status}>
              <div className="hr-att-who">
                <StudentAvatar seed={r.studentId} name={r.fullName} gender={r.gender} size="md" />
                <span className="hr-att-name">
                  <b title={r.fullName}>{r.fullName}</b>
                  {r.studentCode ? <span>{r.studentCode}</span> : null}
                </span>
              </div>

              <div className="hr-att-states" role="group" aria-label={`Trạng thái của ${r.fullName}`}>
                {STATUSES.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    className="hr-att-state"
                    data-s={s.value}
                    title={s.long}
                    aria-label={`${r.fullName} — ${s.long}`}
                    aria-pressed={r.status === s.value}
                    onClick={() => setStatus(r.studentId, s.value)}
                  >
                    {s.short}
                  </button>
                ))}
              </div>

              {r.status === "present" ? null : (
                <div className="hr-att-extra">
                  {r.status === "late" ? (
                    <input
                      className="hr-att-min"
                      type="number"
                      min={0}
                      value={r.lateMinutes ?? 0}
                      aria-label={`Số phút muộn của ${r.fullName}`}
                      onChange={(e) => setRowField(r.studentId, { lateMinutes: Number(e.target.value) })}
                    />
                  ) : null}
                  <input
                    value={r.reason ?? ""}
                    placeholder="Lý do"
                    aria-label={`Lý do của ${r.fullName}`}
                    aria-invalid={issues.some((issue) => issue.studentId === r.studentId) || undefined}
                    onChange={(e) => setRowField(r.studentId, { reason: e.target.value || null })}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <Card className="h-fit">
        <h2 className="text-base font-semibold text-ink-900">Đơn xin nghỉ</h2>
        {leaves.length === 0 ? (
          <p className="mt-3 text-sm text-ink-500">Không có đơn xin nghỉ.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {leaves.map((l) => (
              <li key={l.id} className="rounded-xl border border-canvas-200 p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-ink-800">{l.student_name}</span>
                  <Chip tone={l.status === "approved" ? "success" : l.status === "rejected" ? "danger" : "warning"}>
                    {l.status === "approved" ? "Đã duyệt" : l.status === "rejected" ? "Từ chối" : "Chờ duyệt"}
                  </Chip>
                </div>
                <p className="text-xs text-ink-500">
                  {new Date(l.start_at).toLocaleDateString("vi-VN")} → {new Date(l.end_at).toLocaleDateString("vi-VN")}
                </p>
                {l.reason ? <p className="text-xs text-ink-700">{l.reason}</p> : null}
                {l.status === "pending" ? (
                  <div className="mt-2 flex gap-2">
                    <button type="button" className="hr-btn hr-btn-ghost" onClick={() => reviewLeave(l.id, "approved")}>Duyệt</button>
                    <button type="button" className="hr-btn hr-btn-ghost" onClick={() => reviewLeave(l.id, "rejected")}>Từ chối</button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
