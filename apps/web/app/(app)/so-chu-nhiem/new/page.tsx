"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
// Pure submodule import (not the @soanday/domain barrel, which pulls
// queue.ts → ioredis into this client bundle).
import { validateStudentRows, type RawStudentRow } from "@soanday/domain/src/homeroom/student-import.js";
import { currentSchoolYear, schoolYearOptions } from "../../../../lib/homeroom/school-year.js";
import { Card } from "../../../../components/ui/card.js";
import { Button } from "../../../../components/ui/button.js";
import { invalidateHomeroomClasses } from "../../../../lib/client-data/invalidation.js";

/**
 * Create-class wizard (docs/04 Screen 10). Four steps: class info → students →
 * groups → review. Students are pasted one per line ("Họ tên, Mã HS, Giới tính,
 * Tổ"); the shared domain validator previews per-row errors before anything is
 * written. Create posts to the transactional RPC — a mid-way failure rolls the
 * whole class back, so no partial roster is ever persisted.
 */
const STEPS = ["Thông tin lớp", "Học sinh", "Tổ & nhóm", "Xem lại & tạo"] as const;
const EDUCATION_LEVELS = [
  { value: "PRIMARY", label: "Tiểu học" },
  { value: "LOWER_SECONDARY", label: "THCS" },
  { value: "UPPER_SECONDARY", label: "THPT" },
] as const;

interface DraftGroup {
  name: string;
}

export default function NewClassPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [gradeLevel, setGradeLevel] = useState("");
  const [educationLevel, setEducationLevel] = useState("");
  const [schoolYear, setSchoolYear] = useState(currentSchoolYear());
  const [room, setRoom] = useState("");
  const [notes, setNotes] = useState("");
  const [rosterText, setRosterText] = useState("");
  const [groups, setGroups] = useState<DraftGroup[]>([{ name: "Tổ 1" }, { name: "Tổ 2" }, { name: "Tổ 3" }, { name: "Tổ 4" }]);

  const parsedRoster = useMemo<RawStudentRow[]>(() => {
    return rosterText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [full_name, student_code, gender, group] = line.split(/[,\t;]/).map((c) => c?.trim() ?? "");
        return { full_name, student_code, gender, group } as RawStudentRow;
      });
  }, [rosterText]);

  const validation = useMemo(() => validateStudentRows(parsedRoster), [parsedRoster]);

  const canCreate = name.trim() !== "" && educationLevel !== "" && schoolYear.trim() !== "" && validation.invalidCount === 0;

  async function handleCreate() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/homeroom/classes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          grade_level: gradeLevel || null,
          education_level: educationLevel,
          school_year: schoolYear,
          room: room || null,
          notes: notes || null,
          groups: groups.filter((g) => g.name.trim()).map((g, i) => ({ name: g.name.trim(), sort_order: i })),
          students: validation.rows.map((r) => ({
            full_name: r.fullName,
            student_code: r.studentCode ?? undefined,
            gender: r.gender ?? undefined,
            group: r.group ?? undefined,
          })),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error === "invalid_input" ? "Dữ liệu chưa hợp lệ, vui lòng kiểm tra lại." : "Không thể tạo lớp.");
      }
      const { id } = await res.json();
      await invalidateHomeroomClasses(queryClient);
      router.push(`/so-chu-nhiem/${id}/tong-quan`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Đã xảy ra lỗi.");
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex items-center gap-2 text-sm text-ink-500">
        <Link href="/so-chu-nhiem" className="hover:text-ink-800">Sổ chủ nhiệm</Link>
        <span aria-hidden="true">/</span>
        <span className="text-ink-700">Tạo lớp mới</span>
      </div>

      <ol className="flex flex-wrap gap-2 text-sm">
        {STEPS.map((label, i) => (
          <li key={label} className={`flex items-center gap-2 rounded-full px-3 py-1 ${i === step ? "bg-brand-50 text-brand-700" : "text-ink-500"}`}>
            <span className={`flex h-5 w-5 items-center justify-center rounded-full text-xs ${i <= step ? "bg-brand-500 text-white" : "bg-canvas-200 text-ink-500"}`}>{i + 1}</span>
            {label}
          </li>
        ))}
      </ol>

      {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}

      <Card className="flex flex-col gap-4">
        {step === 0 ? (
          <>
            <Field label="Tên lớp *"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="VD: 6A1" className={inputClass} /></Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Cấp học *">
                <select value={educationLevel} onChange={(e) => setEducationLevel(e.target.value)} className={inputClass}>
                  <option value="">Chọn cấp học</option>
                  {EDUCATION_LEVELS.map((level) => <option key={level.value} value={level.value}>{level.label}</option>)}
                </select>
              </Field>
              <Field label="Khối"><input value={gradeLevel} onChange={(e) => setGradeLevel(e.target.value)} placeholder="VD: 6" className={inputClass} /></Field>
              <Field label="Năm học *">
                <select value={schoolYear} onChange={(e) => setSchoolYear(e.target.value)} className={inputClass}>
                  {schoolYearOptions().map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Phòng học"><input value={room} onChange={(e) => setRoom(e.target.value)} className={inputClass} /></Field>
            <Field label="Ghi chú"><textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={inputClass} /></Field>
          </>
        ) : null}

        {step === 1 ? (
          <>
            <p className="text-sm text-ink-600">Dán danh sách học sinh, mỗi dòng một em theo định dạng: <code className="rounded bg-canvas-100 px-1">Họ tên, Mã HS, Giới tính, Tổ</code></p>
            <textarea value={rosterText} onChange={(e) => setRosterText(e.target.value)} rows={10} placeholder={"Nguyễn Văn A, MS001, Nam, Tổ 1\nTrần Thị B, MS002, Nữ, Tổ 2"} className={`${inputClass} font-mono text-xs`} />
            {parsedRoster.length > 0 ? (
              <div className="text-sm">
                <p className="text-ink-600">{validation.validCount} hợp lệ · <span className={validation.invalidCount > 0 ? "text-rose-600" : "text-ink-500"}>{validation.invalidCount} lỗi</span></p>
                {validation.invalidCount > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {validation.rows.filter((r) => !r.valid).map((r) => (
                      <li key={r.rowNumber} className="text-xs text-rose-600">Dòng {r.rowNumber}: {r.errors.join("; ")}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}

        {step === 2 ? (
          <>
            <p className="text-sm text-ink-600">Các tổ của lớp (có thể chỉnh sau).</p>
            {groups.map((g, i) => (
              <div key={i} className="flex items-center gap-2">
                <input value={g.name} onChange={(e) => setGroups((prev) => prev.map((x, j) => (j === i ? { name: e.target.value } : x)))} className={inputClass} />
                <Button variant="secondary" onClick={() => setGroups((prev) => prev.filter((_, j) => j !== i))}>Xóa</Button>
              </div>
            ))}
            <Button variant="secondary" onClick={() => setGroups((prev) => [...prev, { name: `Tổ ${prev.length + 1}` }])}>+ Thêm tổ</Button>
          </>
        ) : null}

        {step === 3 ? (
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Summary label="Tên lớp" value={`Lớp ${name || "—"}`} />
            <Summary label="Cấp học" value={EDUCATION_LEVELS.find((level) => level.value === educationLevel)?.label ?? "—"} />
            <Summary label="Năm học" value={schoolYear} />
            <Summary label="Khối" value={gradeLevel || "—"} />
            <Summary label="Phòng" value={room || "—"} />
            <Summary label="Số học sinh" value={String(validation.validCount)} />
            <Summary label="Số tổ" value={String(groups.filter((g) => g.name.trim()).length)} />
          </dl>
        ) : null}

        <div className="flex items-center justify-between border-t border-canvas-200 pt-4">
          <Button variant="secondary" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>Quay lại</Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))} disabled={step === 0 && name.trim() === ""}>Tiếp tục</Button>
          ) : (
            <Button onClick={handleCreate} disabled={!canCreate || submitting}>{submitting ? "Đang tạo..." : "Tạo lớp"}</Button>
          )}
        </div>
      </Card>
    </div>
  );
}

const inputClass = "w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium text-ink-700">{label}</span>
      {children}
    </label>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-canvas-200 p-3">
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd className="text-sm font-medium text-ink-900">{value}</dd>
    </div>
  );
}
