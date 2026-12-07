"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React from "react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AGE_GROUPS, type AgeGroup } from "../../lib/preschool/workspace.js";
import type { PreschoolAttendanceStatus, PreschoolChild } from "../../lib/preschool/classes.js";
import { vietnamToday } from "../../lib/preschool/plans.js";
import { AlertTriangle, ArrowLeft, CalendarCheck, CheckCircle2, GraduationCap, Pencil, Phone, PlusCircle, Save, Sparkles, Users, X } from "../ui/icons.js";

type PreschoolClass = {
  id: string;
  name: string;
  ageGroup: AgeGroup;
  schoolYear: string;
  room: string | null;
  status: "active" | "archived";
  childCount: number;
  notes: string | null;
};
type AttendanceDay = { date: string; records: Array<{ childId: string; status: PreschoolAttendanceStatus; note: string | null }> };
type ChildForm = {
  fullName: string;
  birthDate: string;
  gender: "male" | "female" | "other" | "";
  guardianName: string;
  guardianPhone: string;
  allergyNotes: string;
  observationNotes: string;
};
type RosterFilter = "active" | "attention" | "archived";

const ATTENDANCE_OPTIONS: Array<{ value: PreschoolAttendanceStatus; label: string; tone: string }> = [
  { value: "present", label: "Có mặt", tone: "present" },
  { value: "late", label: "Đi muộn", tone: "late" },
  { value: "excused_absent", label: "Vắng phép", tone: "excused" },
  { value: "unexcused_absent", label: "Vắng", tone: "absent" },
];

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error("Không thể tải dữ liệu lớp. Vui lòng thử lại.");
  return response.json() as Promise<T>;
}

function ageLabel(age: AgeGroup) {
  return AGE_GROUPS.find((item) => item.code === age)?.label ?? age;
}

function emptyChild(): ChildForm {
  return { fullName: "", birthDate: "", gender: "", guardianName: "", guardianPhone: "", allergyNotes: "", observationNotes: "" };
}

function childToForm(child: PreschoolChild): ChildForm {
  return {
    fullName: child.fullName,
    birthDate: child.birthDate ?? "",
    gender: child.gender ?? "",
    guardianName: child.guardianName ?? "",
    guardianPhone: child.guardianPhone ?? "",
    allergyNotes: child.allergyNotes ?? "",
    observationNotes: child.observationNotes ?? "",
  };
}

function hasHealthAlert(value: string | null | undefined) {
  const note = value?.trim();
  return Boolean(note && !/^(không(?: có)?|chưa có)\b/i.test(note));
}

function needsAttention(child: PreschoolChild) {
  return hasHealthAlert(child.allergyNotes) || /(cần|theo dõi|nhắc|hỗ trợ)/i.test(child.observationNotes ?? "");
}

function childInitial(child: PreschoolChild) {
  return child.fullName.trim().split(/\s+/).at(-1)?.slice(0, 1).toUpperCase() || "B";
}

function ChildProfileCard({ child, onEdit }: { child: PreschoolChild; onEdit: (child: PreschoolChild) => void }) {
  const healthAlert = hasHealthAlert(child.allergyNotes);
  return (
    <article className={`ps-child-card tone-${child.fullName.length % 4} ${child.status === "archived" ? "archived" : ""}`} aria-label={`Hồ sơ ${child.fullName}`}>
      <div className="ps-child-card-head">
        <span className="ps-child-avatar" aria-hidden="true">{childInitial(child)}</span>
        <div>
          <h3>{child.fullName}</h3>
          <p>{child.birthDate ? `Sinh ${child.birthDate.split("-").reverse().join("/")}` : "Chưa cập nhật ngày sinh"}</p>
        </div>
        <button className="ps-icon-button" aria-label={`Sửa hồ sơ ${child.fullName}`} onClick={() => onEdit(child)}><Pencil size={17} /></button>
      </div>
      <div className="ps-child-contact"><Phone size={15} /><span><strong>{child.guardianName || "Chưa có người liên hệ"}</strong><small>{child.guardianPhone || "Chưa có số điện thoại"}</small></span></div>
      {healthAlert ? <p className="ps-health-alert"><AlertTriangle size={15} /> Lưu ý sức khỏe: {child.allergyNotes}</p> : null}
      <p className="ps-child-observation"><Sparkles size={15} /><span>{child.observationNotes || "Cô chưa ghi nhận quan sát cho bé."}</span></p>
      {child.status === "archived" ? <span className="ps-child-archived-label">Đã lưu trữ</span> : null}
    </article>
  );
}

export function PreschoolClassDetail({ classId, teacherName }: { classId: string; teacherName?: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const currentVietnamDate = vietnamToday();
  const [date, setDate] = useState(currentVietnamDate);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [marks, setMarks] = useState<Record<string, PreschoolAttendanceStatus>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [savingAttendance, setSavingAttendance] = useState(false);
  const [attendanceDirty, setAttendanceDirty] = useState(false);
  const [showChildForm, setShowChildForm] = useState(false);
  const [editingChild, setEditingChild] = useState<PreschoolChild | null>(null);
  const [childForm, setChildForm] = useState<ChildForm>(emptyChild);
  const [savingChild, setSavingChild] = useState(false);
  const [editingClass, setEditingClass] = useState(false);
  const [classForm, setClassForm] = useState({ name: "", ageGroup: "4-5" as AgeGroup, schoolYear: "", room: "", notes: "" });
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>("active");

  const classQuery = useQuery({ queryKey: ["preschool", "class", classId], queryFn: () => jsonFetch<PreschoolClass>(`/api/preschool/classes/${classId}`) });
  const childrenQuery = useQuery({ queryKey: ["preschool", "class", classId, "children"], queryFn: () => jsonFetch<{ items: PreschoolChild[] }>(`/api/preschool/classes/${classId}/children`) });
  const attendanceQuery = useQuery({ queryKey: ["preschool", "class", classId, "attendance", date], queryFn: () => jsonFetch<AttendanceDay>(`/api/preschool/classes/${classId}/attendance?date=${date}`) });
  const children = childrenQuery.data?.items ?? [];
  const activeChildren = useMemo(() => children.filter((child) => child.status === "active"), [children]);
  const attentionChildren = useMemo(() => activeChildren.filter(needsAttention), [activeChildren]);
  const archivedChildren = useMemo(() => children.filter((child) => child.status === "archived"), [children]);
  const visibleChildren = rosterFilter === "attention" ? attentionChildren : rosterFilter === "archived" ? archivedChildren : activeChildren;
  const presentCount = activeChildren.filter((child) => ["present", "late"].includes(marks[child.id] ?? "present")).length;
  const absentCount = activeChildren.filter((child) => ["excused_absent", "unexcused_absent"].includes(marks[child.id] ?? "present")).length;
  const lateCount = activeChildren.filter((child) => (marks[child.id] ?? "present") === "late").length;
  const attendanceStarted = attendanceDirty || Boolean(attendanceQuery.data?.records.length);

  useEffect(() => {
    if (!classQuery.data) return;
    setClassForm({ name: classQuery.data.name, ageGroup: classQuery.data.ageGroup, schoolYear: classQuery.data.schoolYear, room: classQuery.data.room ?? "", notes: classQuery.data.notes ?? "" });
  }, [classQuery.data]);
  useEffect(() => {
    if (!attendanceQuery.data) return;
    setMarks(Object.fromEntries(attendanceQuery.data.records.map((record) => [record.childId, record.status])));
    setNotes(Object.fromEntries(attendanceQuery.data.records.filter((record) => record.note).map((record) => [record.childId, record.note ?? ""])));
    setAttendanceDirty(false);
  }, [attendanceQuery.data]);

  function openNewChild() {
    setEditingChild(null);
    setChildForm(emptyChild());
    setError("");
    setShowChildForm(true);
  }
  function openEditChild(child: PreschoolChild) {
    setEditingChild(child);
    setChildForm(childToForm(child));
    setError("");
    setShowChildForm(true);
  }
  async function saveChild(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingChild(true);
    setError("");
    try {
      const payload = { ...childForm, gender: childForm.gender || null, birthDate: childForm.birthDate || null };
      const response = await fetch(`/api/preschool/classes/${classId}/children`, {
        method: editingChild ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(editingChild ? { childId: editingChild.id, child: payload } : payload),
      });
      if (!response.ok) throw new Error("Không lưu được hồ sơ trẻ.");
      setShowChildForm(false);
      setNotice(editingChild ? "Đã cập nhật hồ sơ trẻ." : "Đã thêm trẻ vào lớp.");
      await queryClient.invalidateQueries({ queryKey: ["preschool", "class", classId, "children"] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không lưu được hồ sơ trẻ.");
    } finally {
      setSavingChild(false);
    }
  }
  async function saveAttendance() {
    setSavingAttendance(true);
    setError("");
    try {
      const response = await fetch(`/api/preschool/classes/${classId}/attendance`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date, records: activeChildren.map((child) => ({ childId: child.id, status: marks[child.id] ?? "present", note: notes[child.id] || null })) }),
      });
      if (!response.ok) throw new Error("Không lưu được điểm danh hôm nay.");
      setNotice("Đã lưu điểm danh hôm nay.");
      setAttendanceDirty(false);
      await attendanceQuery.refetch();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không lưu được điểm danh.");
    } finally {
      setSavingAttendance(false);
    }
  }
  async function saveClass(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      const response = await fetch(`/api/preschool/classes/${classId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(classForm) });
      if (!response.ok) throw new Error("Không lưu được thông tin lớp.");
      setEditingClass(false);
      setNotice("Đã cập nhật thông tin lớp.");
      await classQuery.refetch();
      await queryClient.invalidateQueries({ queryKey: ["preschool", "classes"] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không lưu được thông tin lớp.");
    }
  }
  async function archiveClass() {
    if (!window.confirm("Lưu trữ lớp này? Dữ liệu trẻ và điểm danh vẫn được giữ lại.")) return;
    const response = await fetch(`/api/preschool/classes/${classId}`, { method: "DELETE" });
    if (response.ok) {
      await queryClient.invalidateQueries({ queryKey: ["preschool", "classes"] });
      router.push("/preschool/classes");
    } else setError("Không lưu trữ được lớp.");
  }

  if (classQuery.isLoading) return <div className="ps-workspace ps-class-workspace"><p className="ps-panel ps-empty" role="status">Đang tải lớp…</p></div>;
  if (classQuery.isError || !classQuery.data) return <div className="ps-workspace ps-class-workspace"><p className="ps-panel ps-error" role="alert">Không tải được lớp này.</p><Link href="/preschool/classes" className="ps-secondary">Quay lại danh sách lớp</Link></div>;
  const cls = classQuery.data;

  return (
    <div className="ps-workspace ps-class-workspace">
      <div className="ps-breadcrumb"><Link href="/preschool/classes"><ArrowLeft size={16} /> Lớp của tôi</Link><span>/</span><strong>{cls.name}</strong></div>
      <div className="ps-page-heading ps-class-heading">
        <div><p className="ps-eyebrow">SỔ LỚP MẦM NON</p><h1>{cls.name}</h1><p className="ps-muted">{ageLabel(cls.ageGroup)} · {cls.schoolYear}{cls.room ? ` · ${cls.room}` : ""}</p></div>
        <div className="ps-heading-actions"><button className="ps-secondary" onClick={() => setEditingClass(true)}><Pencil size={16} /> Sửa thông tin lớp</button><button className="ps-secondary" onClick={() => void archiveClass()}>Lưu trữ lớp</button></div>
      </div>
      {notice ? <p className="ps-success" role="status">{notice}</p> : null}
      {error ? <p className="ps-error" role="alert">{error}</p> : null}

      {editingClass ? <form className="ps-panel ps-class-form" onSubmit={saveClass}><div className="ps-section-heading"><h2>Thông tin lớp</h2><button className="ps-icon-button" type="button" aria-label="Đóng chỉnh sửa lớp" onClick={() => setEditingClass(false)}><X size={18} /></button></div><div className="ps-form-grid"><label><span>Tên lớp</span><input required value={classForm.name} onChange={(event) => setClassForm({ ...classForm, name: event.target.value })} /></label><label><span>Độ tuổi</span><select value={classForm.ageGroup} onChange={(event) => setClassForm({ ...classForm, ageGroup: event.target.value as AgeGroup })}>{AGE_GROUPS.map((item) => <option value={item.code} key={item.code}>{item.label}</option>)}</select></label><label><span>Năm học</span><input required value={classForm.schoolYear} onChange={(event) => setClassForm({ ...classForm, schoolYear: event.target.value })} /></label><label><span>Phòng/lớp học</span><input value={classForm.room} onChange={(event) => setClassForm({ ...classForm, room: event.target.value })} /></label><label className="ps-form-full"><span>Ghi chú chung</span><textarea rows={3} value={classForm.notes} onChange={(event) => setClassForm({ ...classForm, notes: event.target.value })} /></label></div><div className="ps-form-actions"><button type="button" className="ps-secondary" onClick={() => setEditingClass(false)}>Hủy</button><button className="ps-primary"><Save size={16} /> Lưu thay đổi</button></div></form> : null}

      <div className="ps-class-summary"><div className="ps-summary-card mint"><Users size={22} /><span><strong>{activeChildren.length}</strong><small>Trẻ đang theo học</small></span></div><div className="ps-summary-card peach"><CalendarCheck size={22} /><span><strong>{attendanceStarted ? `${presentCount}/${activeChildren.length || 0}` : "—"}</strong><small>{attendanceStarted ? (attendanceDirty ? "Bản nháp chưa lưu" : "Có mặt / đi muộn") : "Chưa điểm danh"}</small></span></div><div className="ps-summary-card lavender"><CheckCircle2 size={22} /><span><strong>{attendanceStarted ? absentCount : "—"}</strong><small>Vắng hôm nay</small></span></div></div>

      <section className="ps-panel ps-class-panel"><div className="ps-section-heading"><div><h2>Góc nhỏ của các bé</h2><p>Mỗi hồ sơ là một câu chuyện nhỏ cô đang đồng hành.</p></div><button className="ps-primary" onClick={openNewChild}><PlusCircle size={18} /> Thêm trẻ</button></div>
        {childrenQuery.isLoading ? <p className="ps-empty" role="status">Đang tải danh sách trẻ…</p> : children.length === 0 ? <div className="ps-empty"><GraduationCap size={30} /><p>Lớp chưa có danh sách trẻ.</p><button className="ps-secondary" onClick={openNewChild}>Thêm trẻ đầu tiên</button></div> : <><div className="ps-roster-filters" aria-label="Lọc danh sách trẻ">{([[
          "active", `Đang học (${activeChildren.length})`
        ], ["attention", `Cần lưu ý (${attentionChildren.length})`], ["archived", `Đã lưu trữ (${archivedChildren.length})`]] as Array<[RosterFilter, string]>).map(([value, label]) => <button type="button" className={rosterFilter === value ? "active" : ""} aria-pressed={rosterFilter === value} onClick={() => setRosterFilter(value)} key={value}>{label}</button>)}</div>{visibleChildren.length ? <div className="ps-child-grid">{visibleChildren.map((child) => <ChildProfileCard child={child} onEdit={openEditChild} key={child.id} />)}</div> : <div className="ps-empty"><Users size={28} /><p>Chưa có bé nào trong nhóm này.</p></div>}</>}
      </section>

      <section className="ps-panel ps-class-panel"><div className="ps-section-heading"><div><h2>Điểm danh</h2><p><strong>{date.split("-").reverse().join("/")}</strong> · {lateCount ? `${lateCount} bé đi muộn · ` : ""}{attendanceDirty ? "Có thay đổi chưa lưu." : attendanceQuery.data?.records.length ? "Dữ liệu đã đồng bộ." : "Chưa lưu điểm danh ngày này."}</p><div className="ps-attendance-toolbar"><label><span>Ngày điểm danh</span><input aria-label="Ngày điểm danh" type="date" value={date} max={currentVietnamDate} onChange={(event) => { setDate(event.target.value); setMarks({}); setNotes({}); setAttendanceDirty(false); }} /></label>{date !== currentVietnamDate ? <button type="button" className="ps-secondary" onClick={() => setDate(currentVietnamDate)}>Về hôm nay</button> : null}<button type="button" className="ps-secondary" disabled={!activeChildren.length} onClick={() => { setMarks(Object.fromEntries(activeChildren.map((child) => [child.id, "present"]))); setAttendanceDirty(true); }}>Tất cả có mặt</button></div></div><button className="ps-primary" onClick={() => void saveAttendance()} disabled={savingAttendance || !activeChildren.length || !attendanceDirty}><Save size={17} /> {savingAttendance ? "Đang lưu…" : "Lưu điểm danh"}</button></div>{activeChildren.length === 0 ? <p className="ps-empty">Thêm trẻ trước khi điểm danh.</p> : <div className="ps-attendance-list">{activeChildren.map((child) => <div className="ps-attendance-row" key={child.id}><div><strong>{child.fullName}</strong>{hasHealthAlert(child.allergyNotes) ? <span className="ps-health-alert">Lưu ý sức khỏe: {child.allergyNotes}</span> : null}<input aria-label={`Ghi chú điểm danh ${child.fullName}`} value={notes[child.id] ?? ""} onChange={(event) => { setNotes({ ...notes, [child.id]: event.target.value }); setAttendanceDirty(true); }} placeholder="Ghi chú nếu cần…" /></div><div className="ps-attendance-options">{ATTENDANCE_OPTIONS.map((option) => <button type="button" className={`ps-attendance-chip ${option.tone} ${(marks[child.id] ?? "present") === option.value ? "selected" : ""}`} key={option.value} aria-pressed={(marks[child.id] ?? "present") === option.value} onClick={() => { setMarks({ ...marks, [child.id]: option.value }); setAttendanceDirty(true); }}>{option.label}</button>)}</div></div>)}</div>}</section>

      {showChildForm ? <div className="ps-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ps-child-dialog-title" tabIndex={-1} onKeyDown={(event) => { if (event.key === "Escape") setShowChildForm(false); }}><form className="ps-modal ps-child-form" onSubmit={saveChild}><div className="ps-section-heading"><div><p className="ps-eyebrow">HỒ SƠ TRẺ</p><h2 id="ps-child-dialog-title">{editingChild ? "Sửa hồ sơ trẻ" : "Thêm trẻ vào lớp"}</h2></div><button type="button" className="ps-icon-button" aria-label="Đóng form hồ sơ trẻ" onClick={() => setShowChildForm(false)}><X size={18} /></button></div><div className="ps-form-grid"><label className="ps-form-full"><span>Họ và tên</span><input required value={childForm.fullName} onChange={(event) => setChildForm({ ...childForm, fullName: event.target.value })} placeholder="Ví dụ: Bé Minh Anh" /></label><label><span>Ngày sinh</span><input type="date" value={childForm.birthDate} onChange={(event) => setChildForm({ ...childForm, birthDate: event.target.value })} /></label><label><span>Giới tính</span><select value={childForm.gender} onChange={(event) => setChildForm({ ...childForm, gender: event.target.value as ChildForm["gender"] })}><option value="">Chưa chọn</option><option value="female">Bé gái</option><option value="male">Bé trai</option><option value="other">Khác</option></select></label><label><span>Người liên hệ</span><input value={childForm.guardianName} onChange={(event) => setChildForm({ ...childForm, guardianName: event.target.value })} placeholder="Tên bố/mẹ" /></label><label><span>Số điện thoại</span><input value={childForm.guardianPhone} onChange={(event) => setChildForm({ ...childForm, guardianPhone: event.target.value })} placeholder="09…" /></label><label className="ps-form-full"><span>Dị ứng/lưu ý sức khỏe</span><textarea rows={2} value={childForm.allergyNotes} onChange={(event) => setChildForm({ ...childForm, allergyNotes: event.target.value })} /></label><label className="ps-form-full"><span>Ghi chú quan sát</span><textarea rows={3} value={childForm.observationNotes} onChange={(event) => setChildForm({ ...childForm, observationNotes: event.target.value })} placeholder="Điều cô muốn theo dõi hoặc ghi nhận…" /></label></div>{error ? <p className="ps-error" role="alert">{error}</p> : null}<div className="ps-form-actions"><button type="button" className="ps-secondary" onClick={() => setShowChildForm(false)}>Hủy</button><button className="ps-primary" disabled={savingChild}>{savingChild ? "Đang lưu…" : "Lưu hồ sơ"}</button></div></form></div> : null}
      <p className="ps-class-footnote">{teacherName || "Cô giáo"} · Lớp Mầm non ưu tiên theo dõi sự tiến bộ, an toàn và niềm vui của trẻ.</p>
    </div>
  );
}
