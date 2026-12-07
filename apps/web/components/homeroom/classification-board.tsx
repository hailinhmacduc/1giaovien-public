"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CLASSIFICATION_LABELS, type ClassificationLevel } from "@soanday/domain";
import type { ClassificationRow, ClassificationView } from "../../lib/homeroom/classification.js";
import { TERMS } from "../../lib/homeroom/school-year.js";

const LEVELS: ClassificationLevel[] = ["TOT", "KHA", "DAT", "CHUA_DAT"];

const LEVEL_TONE: Record<ClassificationLevel, string> = {
  TOT: "bg-emerald-50 text-emerald-700 border-emerald-200",
  KHA: "bg-sky-50 text-sky-700 border-sky-200",
  DAT: "bg-amber-50 text-amber-700 border-amber-200",
  CHUA_DAT: "bg-rose-50 text-rose-700 border-rose-200",
};

function LevelChip({ level }: { level: ClassificationLevel | null }) {
  if (!level) return <span className="text-xs text-ink-400">Chưa đủ dữ liệu</span>;
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${LEVEL_TONE[level]}`}>
      {CLASSIFICATION_LABELS[level]}
    </span>
  );
}

/**
 * Xếp loại cuối kỳ (TT22).
 *
 * Cột "Máy tính" luôn tính lại từ bảng điểm, cột "GVCN chốt" là quyết định lưu
 * xuống DB — giáo viên có thể lấy đúng gợi ý hoặc chọn mức khác, phần mềm
 * không tự ghi đè.
 */
export function ClassificationBoard({ classId, initial }: { classId: string; initial: ClassificationView }) {
  const router = useRouter();
  const [rows, setRows] = useState<ClassificationRow[]>(initial.rows);
  // Sau router.refresh() (hoặc khi đổi kỳ) server trả bảng mới; useState chỉ
  // nhận giá trị khởi tạo lần đầu nên phải đồng bộ lại, không thì cột "máy
  // tính" vẫn hiện số cũ sau khi sửa điểm.
  useEffect(() => { setRows(initial.rows); }, [initial.rows]);

  // Tập tên môn còn thiếu trên toàn lớp — từng dòng chỉ nói thiếu gì ở một em,
  // còn giáo viên cần biết phải mở sổ điểm môn nào lên nhập.
  const missingSubjectNames = useMemo(
    () => [...new Set(rows.flatMap((row) => row.missingSubjects))].sort((a, b) => a.localeCompare(b, "vi")),
    [rows],
  );
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const summary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const level = row.saved?.learning_result ?? row.computedLearning;
      const key = level ?? "PENDING";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [rows]);

  async function save(row: ClassificationRow, patch: { learning_result?: ClassificationLevel | null; conduct_result?: ClassificationLevel | null }) {
    setSaving(row.student_id);
    setError(null);
    const previous = rows;
    setRows((current) => current.map((candidate) => (
      candidate.student_id === row.student_id
        ? { ...candidate, saved: { learning_result: candidate.saved?.learning_result ?? null, conduct_result: candidate.saved?.conduct_result ?? null, note: candidate.saved?.note ?? null, ...patch } }
        : candidate
    )));
    try {
      const response = await fetch(`/api/homeroom/classification/${classId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ student_id: row.student_id, term: initial.term, ...patch }),
      });
      if (!response.ok) throw new Error("save_failed");
      router.refresh();
    } catch {
      setRows(previous);
      setError("Không lưu được xếp loại. Vui lòng thử lại.");
    } finally {
      setSaving(null);
    }
  }

  function changeTerm(term: string) {
    router.push(`/so-chu-nhiem/${classId}/xep-loai?term=${term}`);
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-ink-900">Xếp loại {TERMS.find((t) => t.value === initial.term)?.label ?? initial.term}</h1>
          <p className="text-sm text-ink-500">
            Kết quả học tập tính theo Điều 9 Thông tư 22 từ {initial.subjectCount} môn đã mở bảng điểm. Kết quả rèn luyện do GVCN chốt (Điều 8) — phần mềm chỉ gợi ý.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-ink-500">Kỳ</span>
          <select
            value={initial.term}
            onChange={(event) => changeTerm(event.target.value)}
            className="rounded-md border border-canvas-300 px-2 py-1 text-sm"
          >
            {TERMS.map((term) => <option key={term.value} value={term.value}>{term.label}</option>)}
          </select>
        </label>
      </header>

      <div className="flex flex-wrap gap-2 text-xs">
        {LEVELS.map((level) => (
          <span key={level} className={`rounded-full border px-2.5 py-1 ${LEVEL_TONE[level]}`}>
            {CLASSIFICATION_LABELS[level]}: <strong>{summary.get(level) ?? 0}</strong>
          </span>
        ))}
        <span className="rounded-full border border-canvas-300 px-2.5 py-1 text-ink-500">
          Chưa đủ dữ liệu: <strong>{summary.get("PENDING") ?? 0}</strong>
        </span>
      </div>

      {/* Màn này từng là ngõ cụt: ba mươi tám dòng "Chưa đủ dữ liệu" mà không
          chỗ nào dẫn tới nơi khắc phục. Gom đúng những môn đang thiếu rồi chỉ
          thẳng sang sổ điểm. */}
      {missingSubjectNames.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span>
            Còn thiếu điểm ở {missingSubjectNames.length} môn: {missingSubjectNames.slice(0, 4).join(", ")}
            {missingSubjectNames.length > 4 ? ` và ${missingSubjectNames.length - 4} môn nữa` : ""}
          </span>
          <Link href={`/so-chu-nhiem/${classId}/diem-so`} className="hr-btn hr-btn-primary">
            Nhập điểm còn thiếu
          </Link>
        </div>
      ) : null}

      {error ? <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}

      {initial.subjectCount === 0 ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Lớp chưa có bảng điểm môn nào, nên chưa tính được kết quả học tập. Hãy nhập điểm ở tab “Điểm số” trước.
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-lg border border-canvas-300">
        <table className="min-w-full text-sm">
          <thead className="bg-canvas-100 text-left text-xs uppercase text-ink-500">
            <tr>
              <th className="px-3 py-2">Học sinh</th>
              <th className="px-3 py-2">Học tập (máy tính)</th>
              <th className="px-3 py-2">Học tập (GVCN chốt)</th>
              <th className="px-3 py-2">Rèn luyện (gợi ý)</th>
              <th className="px-3 py-2">Rèn luyện (GVCN chốt)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-canvas-200">
            {rows.map((row) => (
              <tr key={row.student_id} className={saving === row.student_id ? "opacity-60" : undefined}>
                <td className="px-3 py-2">
                  <div className="font-medium text-ink-900">{row.full_name}</div>
                  {row.student_code ? <div className="text-xs text-ink-400">{row.student_code}</div> : null}
                </td>
                <td className="px-3 py-2">
                  <LevelChip level={row.computedLearning} />
                  {row.missingSubjects.length > 0 ? (
                    <div className="mt-1 text-xs text-ink-400" title={row.missingSubjects.join(", ")}>
                      Thiếu: {row.missingSubjects.slice(0, 3).join(", ")}{row.missingSubjects.length > 3 ? `…(+${row.missingSubjects.length - 3})` : ""}
                    </div>
                  ) : null}
                </td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`Xếp loại học tập của ${row.full_name}`}
                    value={row.saved?.learning_result ?? ""}
                    onChange={(event) => save(row, { learning_result: (event.target.value || null) as ClassificationLevel | null })}
                    className="rounded-md border border-canvas-300 px-2 py-1 text-sm"
                  >
                    <option value="">— Theo máy tính —</option>
                    {LEVELS.map((level) => <option key={level} value={level}>{CLASSIFICATION_LABELS[level]}</option>)}
                  </select>
                </td>
                <td className="px-3 py-2">
                  <LevelChip level={row.conductSuggestion.suggested} />
                  <div className="mt-1 text-xs text-ink-400">{row.conductSuggestion.reason}</div>
                </td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`Xếp loại rèn luyện của ${row.full_name}`}
                    value={row.saved?.conduct_result ?? ""}
                    onChange={(event) => save(row, { conduct_result: (event.target.value || null) as ClassificationLevel | null })}
                    className="rounded-md border border-canvas-300 px-2 py-1 text-sm"
                  >
                    <option value="">— Chưa chốt —</option>
                    {LEVELS.map((level) => <option key={level} value={level}>{CLASSIFICATION_LABELS[level]}</option>)}
                  </select>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr><td colSpan={5} className="px-3 py-6 text-center text-sm text-ink-400">Lớp chưa có học sinh nào.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
