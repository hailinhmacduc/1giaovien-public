"use client";

import React, { useContext, useEffect, useMemo, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { invalidateHomeroomClasses } from "../../lib/client-data/invalidation.js";
import { useConfirmedRows } from "./use-confirmed-rows.js";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Search, Plus, Upload, Download, X, Phone, MessageSquare, Award, TrendingUp, Flag, Pencil } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { Chip, RiskChip } from "./chips.js";
import { KpiCard } from "./kpi-card.js";
import { StudentAvatar } from "./student-avatar.js";
import { StudentFormModal, type HomeroomGroupOption } from "./student-form-modal.js";
import { DEFAULT_CLASS_ROLES } from "@soanday/domain";

export interface StudentRowVM {
  id: string;
  full_name: string;
  student_code: string | null;
  gender: string | null;
  status: string;
  group_name: string | null;
  role_label: string | null;
  role_code: string | null;
  attendance_rate: number | null;
  grade_average: number | null;
  risk_level: string | null;
}

const inputClass = "rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100";

function hocLuc(avg: number | null): string {
  if (avg === null) return "—";
  if (avg >= 8) return "Giỏi";
  if (avg >= 6.5) return "Khá";
  if (avg >= 5) return "TB";
  return "Yếu";
}

export function StudentsTable(props: Parameters<typeof ClassStudentsTable>[0]) {
  return <ClassStudentsTable key={props.classId} {...props} />;
}

function ClassStudentsTable({ classId, className, students: initialStudents, groups, initialAddOpen = false }: { classId: string; className: string; students: StudentRowVM[]; groups: HomeroomGroupOption[]; initialAddOpen?: boolean }) {
  const router = useRouter();
  const queryClient = useContext(QueryClientContext);
  const { rows: students, confirm: confirmStudent } = useConfirmedRows(initialStudents, { url: `/api/homeroom/students/${classId}`, field: "items" });
  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [alertFilter, setAlertFilter] = useState("");
  const [gradeFilter, setGradeFilter] = useState("");
  const [selected, setSelected] = useState<StudentRowVM | null>(null);
  const [showAdd, setShowAdd] = useState(initialAddOpen);
  const [showImport, setShowImport] = useState(false);

  // Next can preserve this client component across a query-only navigation.
  // Open on a false → true query transition, but do not mirror false so a
  // manually closed dialog remains closed while the URL is unchanged.
  useEffect(() => {
    if (initialAddOpen) setShowAdd(true);
  }, [initialAddOpen]);

  const filtered = useMemo(() => {
    return students.filter((s) => {
      if (search && !(`${s.full_name} ${s.student_code ?? ""}`.toLowerCase().includes(search.toLowerCase()))) return false;
      if (groupFilter && s.group_name !== groupFilter) return false;
      if (alertFilter && (s.risk_level ?? "") !== alertFilter) return false;
      if (gradeFilter && hocLuc(s.grade_average) !== gradeFilter) return false;
      return true;
    });
  }, [students, search, groupFilter, alertFilter, gradeFilter]);

  const maleCount = students.filter((s) => s.gender === "male").length;
  const femaleCount = students.filter((s) => s.gender === "female").length;
  const alertCount = students.filter((s) => s.risk_level && s.risk_level !== "low").length;

  function exportCsv() {
    const header = ["Họ tên", "Mã HS", "Tổ", "Chức vụ", "Chuyên cần", "Điểm TB", "Học lực", "Trạng thái"];
    const lines = filtered.map((s) => [
      s.full_name,
      s.student_code ?? "",
      s.group_name ?? "",
      s.role_label ?? "",
      s.attendance_rate !== null ? `${(s.attendance_rate * 100).toFixed(1)}%` : "",
      s.grade_average !== null ? String(s.grade_average) : "",
      hocLuc(s.grade_average),
      s.status,
    ]);
    const csv = [header, ...lines].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `danh-sach-hoc-sinh.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard icon={<span aria-hidden="true">👥</span>} label="Tổng số" value={students.length} hint="học sinh" />
        <KpiCard icon={<span aria-hidden="true">♂</span>} label="Nam" value={maleCount} />
        <KpiCard icon={<span aria-hidden="true">♀</span>} label="Nữ" value={femaleCount} />
        <KpiCard icon={<span aria-hidden="true">⚠</span>} label="Cần hỗ trợ" value={alertCount} />
      </div>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm theo tên hoặc mã HS…" aria-label="Tìm học sinh" className={`${inputClass} pl-8`} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setShowAdd(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Thêm</Button>
            <Button variant="secondary" onClick={() => setShowImport(true)}><Upload className="h-4 w-4" aria-hidden="true" /> Import</Button>
            <Button variant="secondary" onClick={exportCsv}><Download className="h-4 w-4" aria-hidden="true" /> Xuất</Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} aria-label="Lọc theo tổ" className={inputClass}>
            <option value="">Tất cả tổ</option>
            {groups.map((group) => <option key={group.id} value={group.name}>{group.name}</option>)}
          </select>
          <select value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)} aria-label="Lọc theo học lực" className={inputClass}>
            <option value="">Tất cả học lực</option>
            {["Giỏi", "Khá", "TB", "Yếu"].map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
          <select value={alertFilter} onChange={(e) => setAlertFilter(e.target.value)} aria-label="Lọc theo cảnh báo" className={inputClass}>
            <option value="">Tất cả cảnh báo</option>
            {[["watch", "Theo dõi"], ["medium", "Cảnh báo"], ["high", "Cao"], ["critical", "Rất cao"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {(search || groupFilter || gradeFilter || alertFilter) ? (
            <Button variant="secondary" onClick={() => { setSearch(""); setGroupFilter(""); setGradeFilter(""); setAlertFilter(""); }}>Đặt lại</Button>
          ) : null}
        </div>

        {filtered.length === 0 ? (
          students.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <p className="text-sm font-medium text-ink-800">Lớp chưa có học sinh</p>
              <p className="text-sm text-ink-500">Thêm từng em hoặc import danh sách để bắt đầu.</p>
            </div>
          ) : <p className="py-8 text-center text-sm text-ink-500">Không có học sinh phù hợp bộ lọc.</p>
        ) : (
          <div className="hr-kid-grid">
            {filtered.map((s) => (
              <div key={s.id} className="hr-kid-card">
                {/* Thẻ là div chứ không phải button: bên trong đã có hai đích bấm
                    (xem nhanh và mở hồ sơ), lồng button vào button thì trình đọc
                    màn hình đọc sai và bàn phím không tới được cái bên trong. */}
                <button type="button" className="hr-kid-open" onClick={() => setSelected(s)}>
                  <StudentAvatar seed={s.id} name={s.full_name} gender={s.gender} size="xl" />
                  <b>{s.full_name}</b>
                  <span className="hr-kid-meta">
                    {s.group_name ?? "Chưa xếp tổ"}
                    {s.role_label ? ` · ${s.role_label}` : ""}
                  </span>
                  <span className="hr-kid-chips">
                    {s.attendance_rate !== null ? (
                      <Chip tone={s.attendance_rate >= 0.95 ? "success" : s.attendance_rate >= 0.9 ? "warning" : "danger"}>
                        {(s.attendance_rate * 100).toFixed(0)}%
                      </Chip>
                    ) : null}
                    {s.grade_average !== null ? <Chip tone="info">{s.grade_average.toFixed(1)}</Chip> : null}
                    {s.risk_level && s.risk_level !== "low" ? <RiskChip level={s.risk_level} /> : null}
                  </span>
                </button>
                <Link href={`/so-chu-nhiem/${classId}/hoc-sinh/${s.id}`} className="hr-kid-profile">
                  Hồ sơ đầy đủ
                </Link>
              </div>
            ))}
          </div>
        )}
      </Card>

      {selected ? <StudentDrawer classId={classId} student={selected} onClose={() => setSelected(null)} /> : null}
      {showAdd ? <StudentFormModal classId={classId} className={className} groups={groups} mode="create" onClose={() => setShowAdd(false)} onSaved={async (studentId) => {
        if (queryClient) void invalidateHomeroomClasses(queryClient);
        try {
          const response = await fetch(`/api/homeroom/students/${classId}?studentId=${encodeURIComponent(studentId)}`);
          if (!response.ok) throw new Error("read_failed");
          const { items } = await response.json();
          const saved = (items as StudentRowVM[]).find((row) => row.id === studentId);
          if (!saved) throw new Error("missing_student");
          confirmStudent(saved);
          setShowAdd(false);
        } catch {
          throw new Error("Đã lưu hồ sơ nhưng chưa tải được dữ liệu mới. Bấm lưu để tải lại, không tạo thêm học sinh.");
        }
      }} /> : null}
      {showImport ? <ImportModal classId={classId} onClose={() => setShowImport(false)} onDone={() => { setShowImport(false); if (queryClient) void invalidateHomeroomClasses(queryClient); router.refresh(); }} /> : null}
    </div>
  );
}

interface StudentProfileVM {
  student: { full_name: string; student_code: string | null; gender: string | null; date_of_birth: string | null; status: string };
  group_name: string | null;
  role_label: string | null;
  grade_average: number | null;
  attendance: { present: number; excusedAbsent: number; unexcusedAbsent: number; late: number; earlyLeave: number; total: number; presentRate: number } | null;
  guardians: Array<{ id: string; full_name: string; relationship: string | null; phone: string | null; email: string | null; is_primary: boolean }>;
  recent_events: Array<{ id: string; category: string; description: string | null; occurred_at: string; points_delta: number | null }>;
  alert: { risk_level: string; risk_score: number; status: string } | null;
}

const GENDER_VI: Record<string, string> = { male: "Nam", female: "Nữ", other: "Khác" };
const EVENT_ICON: Record<string, typeof Award> = { achievement: Award, improvement: TrendingUp, violation: Flag, behavior: Flag };

/** Rich student drawer (mockup 02): identity, KPIs, attendance, guardians + contact, activity. */
interface GuardianDraft { id?: string; full_name: string; relationship: string; phone: string; email: string; is_primary: boolean }

function StudentDrawer({ classId, student, onClose }: { classId: string; student: StudentRowVM; onClose: () => void }) {
  const router = useRouter();
  const [savingRole, setSavingRole] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);

  async function saveRole(roleCode: string) {
    setSavingRole(true);
    setRoleError(null);
    try {
      const res = await fetch(`/api/homeroom/students/${classId}/${student.id}/role`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role_code: roleCode || null }),
      });
      // Không kiểm kết quả thì khi lỗi, router.refresh() lặng lẽ kéo chức vụ cũ
      // về: ô chọn bật ngược mà giáo viên không hiểu vì sao, tưởng máy đơ.
      if (!res.ok) throw new Error("role_save_failed");
      router.refresh();
    } catch {
      setRoleError("Không lưu được chức vụ. Vui lòng thử lại.");
    } finally {
      setSavingRole(false);
    }
  }

  const [portalReady, setPortalReady] = useState(false);
  const [profile, setProfile] = useState<StudentProfileVM | null>(null);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<GuardianDraft | null>(null);
  const [savingG, setSavingG] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetch(`/api/homeroom/students/${classId}/${student.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => { if (alive) { setProfile(p); setLoading(false); } })
      .catch(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [classId, student.id, version]);

  async function saveGuardian() {
    if (!editing || !editing.full_name.trim()) return;
    setSavingG(true);
    try {
      const res = await fetch(`/api/homeroom/parents/${classId}/guardians`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: student.id,
          guardianId: editing.id,
          patch: {
            full_name: editing.full_name.trim(),
            relationship: editing.relationship || null,
            phone: editing.phone || null,
            email: editing.email || null,
            is_primary: editing.is_primary,
          },
        }),
      });
      if (res.ok) { setEditing(null); setVersion((v) => v + 1); }
    } finally {
      setSavingG(false);
    }
  }

  const avg = profile?.grade_average ?? student.grade_average;
  const att = profile?.attendance;

  useEffect(() => setPortalReady(true), []);

  if (!portalReady) return null;

  return createPortal(
    <div className="fixed inset-0 z-40 flex items-center justify-end overflow-hidden p-3 sm:p-4" role="dialog" aria-modal="true" aria-label={`Hồ sơ ${student.full_name}`}>
      <button className="student-drawer-backdrop absolute inset-0 bg-ink-900/30 backdrop-blur-sm" aria-label="Đóng" onClick={onClose} />
      <aside className="student-drawer-panel relative z-10 flex h-auto max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-xl bg-canvas-50 shadow-xl">
        <div data-testid="student-drawer-scroll" className="min-h-0 flex-1 overflow-y-auto p-5">
        {/* Identity */}
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <StudentAvatar seed={student.id} name={student.full_name} gender={student.gender} size="lg" />
            <div>
              <h2 className="text-lg font-semibold text-ink-900">{student.full_name}</h2>
              <p className="flex items-center gap-1.5 text-xs text-ink-500">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                {student.status === "active" ? "Đang học" : student.status}
                <span aria-hidden="true">·</span> {student.student_code ?? "—"}
                {student.gender ? <> · {GENDER_VI[student.gender] ?? student.gender}</> : null}
                {profile?.student.date_of_birth ? <> · {new Date(profile.student.date_of_birth).toLocaleDateString("vi-VN")}</> : null}
              </p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Đóng"><X className="h-5 w-5 text-ink-500" /></button>
        </div>

        {/* KPI grid */}
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-lg border border-canvas-200 bg-canvas-50 px-3 py-2">
            <dt className="text-xs text-ink-500">Tổ / Chức vụ</dt>
            <dd className="mt-0.5 flex items-center gap-2 text-sm font-medium text-ink-900">
              <span>{student.group_name ?? "—"}</span>
              <select
                aria-label={`Chức vụ của ${student.full_name}`}
                defaultValue={student.role_code ?? ""}
                disabled={savingRole}
                onChange={(event) => saveRole(event.target.value)}
                className="rounded border border-canvas-300 bg-canvas-50 px-1 py-0.5 text-xs font-normal"
              >
                <option value="">Chưa phân công</option>
                {DEFAULT_CLASS_ROLES.map((role) => <option key={role.code} value={role.code}>{role.label}</option>)}
              </select>
            </dd>
            {roleError ? <dd role="alert" className="mt-1 text-xs text-rose-600">{roleError}</dd> : null}
          </div>
          <Info label="Học lực" value={hocLuc(avg)} />
          <Info label="Chuyên cần" value={att ? `${(att.presentRate * 100).toFixed(1)}%` : student.attendance_rate !== null ? `${(student.attendance_rate * 100).toFixed(1)}%` : "—"} />
          <Info label="Điểm TB" value={avg !== null ? avg.toFixed(1) : "—"} />
        </dl>
        {profile?.alert && profile.alert.risk_level !== "low" ? (
          <div className="mt-3 flex items-center gap-2 text-sm">
            <span className="text-ink-500">Cảnh báo:</span> <RiskChip level={profile.alert.risk_level} /> <span className="text-ink-500">({profile.alert.risk_score}/100)</span>
          </div>
        ) : null}

        {/* Attendance breakdown */}
        {att ? (
          <div className="mt-4">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-400">Chuyên cần</p>
            <div className="mt-2 grid grid-cols-4 gap-2 text-center text-sm">
              <MiniStat n={att.present} label="Có mặt" tone="text-emerald-600" />
              <MiniStat n={att.excusedAbsent + att.unexcusedAbsent} label="Nghỉ" tone="text-rose-600" />
              <MiniStat n={att.late} label="Muộn" tone="text-amber-600" />
              <MiniStat n={att.earlyLeave} label="Về sớm" tone="text-brand-600" />
            </div>
          </div>
        ) : null}

        {/* Guardians */}
        <div className="mt-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-400">Phụ huynh & liên hệ</p>
            <button
              type="button"
              onClick={() => setEditing({ full_name: "", relationship: "", phone: "", email: "", is_primary: (profile?.guardians.length ?? 0) === 0 })}
              className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline"
            >
              <Plus className="h-3.5 w-3.5" /> Thêm
            </button>
          </div>
          {loading ? (
            <p className="mt-2 text-sm text-ink-400">Đang tải…</p>
          ) : profile?.guardians.length ? (
            <ul className="mt-2 space-y-2">
              {profile.guardians.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-2 rounded-lg border border-canvas-200 px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink-800">
                      {g.full_name} {g.relationship ? <span className="text-ink-400">({g.relationship})</span> : null}
                      {g.is_primary ? <span className="ml-1 rounded bg-brand-50 px-1 text-[10px] text-brand-600">Chính</span> : null}
                    </p>
                    {g.phone ? <p className="text-xs text-ink-500">{g.phone}</p> : null}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    {g.phone ? (
                      <>
                        <a href={`tel:${g.phone}`} aria-label={`Gọi ${g.full_name}`} className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100"><Phone className="h-4 w-4" /></a>
                        <a href={`sms:${g.phone}`} aria-label={`Nhắn tin ${g.full_name}`} className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600 hover:bg-brand-100"><MessageSquare className="h-4 w-4" /></a>
                      </>
                    ) : null}
                    <button onClick={() => setEditing({ id: g.id, full_name: g.full_name, relationship: g.relationship ?? "", phone: g.phone ?? "", email: g.email ?? "", is_primary: g.is_primary })} aria-label={`Sửa ${g.full_name}`} className="flex h-8 w-8 items-center justify-center rounded-lg bg-canvas-100 text-ink-500 hover:bg-canvas-200"><Pencil className="h-4 w-4" /></button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-ink-500">Chưa có phụ huynh. Bấm “Thêm” để bổ sung.</p>
          )}

          {editing ? (
            <div className="mt-3 space-y-2 rounded-lg border border-brand-200 bg-brand-50/40 p-3">
              <p className="text-sm font-medium text-ink-800">{editing.id ? "Sửa phụ huynh" : "Thêm phụ huynh"}</p>
              <input value={editing.full_name} onChange={(e) => setEditing({ ...editing, full_name: e.target.value })} placeholder="Họ tên phụ huynh *" className={`${inputClass} w-full`} />
              <div className="grid grid-cols-2 gap-2">
                <input value={editing.relationship} onChange={(e) => setEditing({ ...editing, relationship: e.target.value })} placeholder="Quan hệ (Bố/Mẹ...)" className={inputClass} />
                <input value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} placeholder="Số điện thoại" className={inputClass} />
              </div>
              <input value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} placeholder="Email" className={`${inputClass} w-full`} />
              <label className="flex items-center gap-2 text-sm text-ink-600">
                <input type="checkbox" checked={editing.is_primary} onChange={(e) => setEditing({ ...editing, is_primary: e.target.checked })} /> Liên hệ chính
              </label>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setEditing(null)}>Hủy</Button>
                <Button onClick={saveGuardian} disabled={savingG || !editing.full_name.trim()}>{savingG ? "Đang lưu…" : "Lưu"}</Button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Activity */}
        <div className="mt-5">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-400">Lịch sử hoạt động</p>
          {loading ? (
            <p className="mt-2 text-sm text-ink-400">Đang tải…</p>
          ) : profile?.recent_events.length ? (
            <ul className="mt-2 space-y-2">
              {profile.recent_events.slice(0, 6).map((e) => {
                const Icon = EVENT_ICON[e.category] ?? Award;
                return (
                  <li key={e.id} className="flex items-center gap-2 text-sm">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-canvas-100 text-ink-500"><Icon className="h-3.5 w-3.5" /></span>
                    <span className="min-w-0 flex-1 truncate text-ink-700">{e.description ?? e.category}</span>
                    {e.points_delta ? <span className={`shrink-0 text-xs font-medium ${e.points_delta > 0 ? "text-emerald-600" : "text-rose-600"}`}>{e.points_delta > 0 ? "+" : ""}{e.points_delta}</span> : null}
                    <span className="shrink-0 text-xs text-ink-400">{new Date(e.occurred_at).toLocaleDateString("vi-VN")}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-ink-500">Chưa có hoạt động nào.</p>
          )}
        </div>

        <Link href={`/so-chu-nhiem/${classId}/hoc-sinh/${student.id}`} className="mt-5 inline-block text-sm font-medium text-brand-600 hover:underline">Mở hồ sơ đầy đủ →</Link>
        </div>
      </aside>
    </div>,
    document.body,
  );
}

function MiniStat({ n, label, tone }: { n: number; label: string; tone: string }) {
  return (
    <div className="rounded-lg bg-canvas-100 py-2">
      <p className={`text-lg font-semibold ${tone}`}>{n}</p>
      <p className="text-[11px] text-ink-500">{label}</p>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-canvas-200 p-2">
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd className="text-sm font-medium text-ink-900">{value}</dd>
    </div>
  );
}

function ImportModal({ classId, onClose, onDone }: { classId: string; onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    const rows = text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
      const [full_name, student_code, gender, group] = l.split(/[,\t;]/).map((c) => c?.trim() ?? "");
      return { full_name, student_code, gender, group };
    });
    if (rows.length === 0) { setError("Chưa có dữ liệu"); return; }
    setBusy(true); setError(null);
    const res = await fetch(`/api/homeroom/students/${classId}/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows }) });
    if (res.ok) onDone();
    else { const b = await res.json().catch(() => ({})); setError(b.error === "invalid_rows" ? "Có dòng chưa hợp lệ, vui lòng kiểm tra." : "Không import được."); setBusy(false); }
  }
  return (
    <Modal title="Import học sinh" onClose={onClose}>
      <p className="text-sm text-ink-600">Mỗi dòng: <code className="rounded bg-canvas-100 px-1">Họ tên, Mã HS, Giới tính, Tổ</code></p>
      {error ? <p role="alert" className="text-sm text-rose-600">{error}</p> : null}
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} className={`${inputClass} w-full font-mono text-xs`} />
      <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Hủy</Button><Button onClick={submit} disabled={busy}>{busy ? "Đang import…" : "Import"}</Button></div>
    </Modal>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-label={title}>
      <button className="absolute inset-0 bg-ink-900/40" aria-label="Đóng" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md rounded-xl bg-canvas-50 p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-ink-900">{title}</h2>
          <button onClick={onClose} aria-label="Đóng"><X className="h-5 w-5 text-ink-500" /></button>
        </div>
        <div className="flex flex-col gap-3">{children}</div>
      </div>
    </div>
  );
}
