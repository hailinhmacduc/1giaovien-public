"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, X, Upload, Download } from "../ui/icons.js";
import { calculateSecondarySemesterAverage, scoreDistribution } from "@soanday/domain";
import type { GradebookInsightOutput } from "@soanday/ai-contracts";
import { requestQueuedAi } from "../../lib/ai/poll-interactive-job.js";
import { AiFailureNote, aiPlanBlockMessage } from "./ai-failure-note.js";
import type { GradebookColumn, GradebookPrimaryLevel, GradebookRemarkResult, GradebookStudentRow, GradebookView } from "../../lib/homeroom/gradebook.js";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { ConfirmDialog } from "../ui/modal.js";
import { Chip } from "./chips.js";

/** ĐTB luôn hiển thị 1 chữ số thập phân theo TT22: 8 → "8.0", 6.571… → "6.6". */
function formatAverage(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : value.toFixed(1);
}

const TERMS = [
  { value: "HK1", label: "Học kỳ 1" },
  { value: "HK2", label: "Học kỳ 2" },
  { value: "CN", label: "Cả năm" },
];

const PRIMARY_LEVELS: Array<{ value: GradebookPrimaryLevel; label: string }> = [
  { value: "EXCELLENT_COMPLETE", label: "Hoàn thành tốt" },
  { value: "COMPLETE", label: "Hoàn thành" },
  { value: "NOT_COMPLETE", label: "Chưa hoàn thành" },
];

const REMARK_VALUES: Array<{ value: GradebookRemarkResult; label: string }> = [
  { value: "PASS", label: "Đạt" },
  { value: "NOT_PASS", label: "Chưa đạt" },
  { value: "NOT_ASSESSED", label: "Chưa đánh giá" },
];

const ASSESSMENT_SOURCES = [
  ["ORAL", "Hỏi đáp"],
  ["WRITTEN", "Viết"],
  ["PRESENTATION", "Thuyết trình"],
  ["PRACTICE", "Thực hành"],
  ["EXPERIMENT", "Thí nghiệm"],
  ["LEARNING_PRODUCT", "Sản phẩm học tập"],
  ["SPECIALIZED_TOPIC", "Cụm chuyên đề"],
  ["OTHER", "Khác"],
] as const;

export function GradebookGrid({ classId, term, subjectId, subjects, initial }: { classId: string; term: string; subjectId: string | null; subjects: Array<{ id: string; name_vi: string }>; initial: GradebookView }) {
  const router = useRouter();
  const [gb, setGb] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [savingCell, setSavingCell] = useState<string | null>(null);
  const [addingColumn, setAddingColumn] = useState(false);
  const [sourceType, setSourceType] = useState("OTHER");
  const [insight, setInsight] = useState<GradebookInsightOutput | null>(null);
  const [insightState, setInsightState] = useState<"idle" | "loading" | "error">("idle");
  const [insightPlanBlock, setInsightPlanBlock] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importNote, setImportNote] = useState<string | null>(null);
  const [columnToDelete, setColumnToDelete] = useState<{ id: string; name: string } | null>(null);
  const [deletingColumn, setDeletingColumn] = useState(false);

  useEffect(() => { setGb(initial); }, [initial]);

  const isPrimary = gb.engine === "PRIMARY_REMARK_LEVEL";
  const isRemarkOnly = gb.engine === "SECONDARY_REMARK_ONLY";
  const isNumeric = gb.engine === "SECONDARY_NUMERIC";
  const isAnnual = isNumeric && term === "CN";
  const canAddAssessment = !isPrimary && !isAnnual && gb.columns.filter((column) => column.kind === "REGULAR").length < gb.policy.txCount;
  const averageLabel = isAnnual ? "ĐTB cả năm" : "ĐTB HK";
  // Vào tab là "Tất cả môn" + "Cả năm" nên bảng chỉ đọc; phải nói rõ lý do,
  // nếu không giáo viên tưởng sổ điểm hỏng.
  const readOnlyView = subjectId === null || isAnnual;
  const selectedSubjectLabel = subjects.find((subject) => subject.id === subjectId)?.name_vi ?? "Chung";

  async function deleteColumn(columnId: string) {
    if (isAnnual) return;
    setDeletingColumn(true);
    try {
      const res = await fetch(`/api/homeroom/gradebook/${classId}?column=${columnId}`, { method: "DELETE" });
      if (res.ok) router.refresh();
      else setError("Không xóa được cột điểm");
    } finally {
      setDeletingColumn(false);
      setColumnToDelete(null);
    }
  }

  function navigate(next: { subject?: string | null; term?: string }) {
    const p = new URLSearchParams();
    const s = next.subject !== undefined ? next.subject : subjectId;
    if (s) p.set("subject", s);
    p.set("term", next.term ?? term);
    router.push(`/so-chu-nhiem/${classId}/diem-so?${p.toString()}`);
  }

  async function saveValue(column: GradebookColumn, studentId: string, payload: Record<string, unknown>) {
    const cellKey = `${column.id}:${studentId}`;
    setSavingCell(cellKey);
    setError(null);
    try {
      const res = await fetch(`/api/homeroom/gradebook/${classId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ column_id: column.id, student_id: studentId, ...payload }) });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.issues?.[0]?.message ?? "Không lưu được đánh giá");
      }
      setGb((prev) => {
        const rows = prev.rows.map((row) => {
          if (row.student_id !== studentId) return row;
          const next = { ...row };
          if ("score" in payload) next.scores = { ...row.scores, [column.id]: payload.score as number | null };
          if ("remark_result" in payload) next.remarkResults = { ...row.remarkResults, [column.id]: payload.remark_result as GradebookRemarkResult | null };
          if ("primary_level" in payload) next.primaryLevels = { ...row.primaryLevels, [column.id]: payload.primary_level as GradebookPrimaryLevel | null };
          if (prev.engine === "SECONDARY_NUMERIC" && !isAnnual) {
            // Máy chủ đã tính lại ĐTB, nhưng lưới giữ state cục bộ nên phải
            // tính song song bằng đúng hàm domain — nếu không, giáo viên nhập
            // đủ điểm mà ô ĐTB vẫn là "—" cho tới khi tải lại trang.
            next.average = semesterAverageOf(next, prev.columns, prev.policy.txCount);
            next.provisional = next.average === null;
          }
          return next;
        });
        const distribution = prev.engine === "SECONDARY_NUMERIC"
          ? scoreDistribution(rows.map((row) => row.average)).map(({ label, count }) => ({ label, count }))
          : prev.distribution;
        return { ...prev, rows, distribution, missingAssessmentCount: rows.filter((row) => row.provisional).length };
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi");
    } finally {
      setSavingCell(null);
    }
  }

  /** Giá trị đang hiển thị của một ô, để bỏ qua lần ghi không thay đổi gì. */
  function currentScore(column: GradebookColumn, studentId: string): number | null {
    return gb.rows.find((row) => row.student_id === studentId)?.scores[column.id] ?? null;
  }

  async function saveNumeric(column: GradebookColumn, studentId: string, raw: string) {
    const score = raw.trim() === "" ? null : Number(raw.replace(",", "."));
    if (score !== null && Number.isNaN(score)) { setError("Điểm phải là số"); return; }
    // Chỉ ghi khi điểm thực sự đổi. Mỗi lần ghi đều đóng dấu updated_by +
    // updated_at, nên Tab dọc bảng 40 học sinh sẽ để lại hàng trăm dấu vết
    // "sửa điểm" cho những ô giáo viên chỉ lướt qua chứ không nhập.
    if (score === currentScore(column, studentId)) return;
    await saveValue(column, studentId, { score });
  }

  async function saveRemark(column: GradebookColumn, studentId: string, value: string) {
    await saveValue(column, studentId, { remark_result: value || null });
  }

  async function savePrimary(column: GradebookColumn, studentId: string, scoreRaw: string, level: string) {
    const score = scoreRaw.trim() === "" ? null : Number(scoreRaw);
    if (score !== null && (!Number.isInteger(score) || score < 0 || score > 10)) { setError("Điểm KTĐK phải là số nguyên từ 0 đến 10"); return; }
    const row = gb.rows.find((candidate) => candidate.student_id === studentId);
    if (score === currentScore(column, studentId) && (level || null) === (row?.primaryLevels[column.id] ?? null)) return;
    await saveValue(column, studentId, { primary_score: score, primary_level: level || null });
  }

  async function addAssessment() {
    const res = await fetch(`/api/homeroom/gradebook/${classId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gradebook_id: gb.gradebook_id, source_type: sourceType }) });
    if (res.ok) { setAddingColumn(false); router.refresh(); }
    else { const body = await res.json().catch(() => ({})); setError(body.issues?.[0]?.message ?? "Không thêm được đánh giá TX"); }
  }

  function exportCsv() {
    const resultLabel = isNumeric ? averageLabel : "Kết quả";
    const header = ["Họ tên", "Mã HS", ...gb.columns.map((column) => column.name), resultLabel];
    const lines = gb.rows.map((row) => [row.full_name, row.student_code ?? "", ...gb.columns.map((column) => isNumeric ? row.scores[column.id] ?? "" : isPrimary ? [row.primaryLevels[column.id] ?? "", row.scores[column.id] ?? ""].filter(Boolean).join(" / ") : row.remarkResults[column.id] ?? ""), isNumeric ? (row.average === null ? "" : row.average.toFixed(1)) : row.result ?? ""].join(","));
    const blob = new Blob(["﻿" + [header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `bang-danh-gia-${term}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  function downloadTemplate() {
    const header = ["Mã HS", "Họ tên", ...gb.columns.map((column) => column.name)];
    const lines = gb.rows.map((row) => [row.student_code ?? "", row.full_name, ...gb.columns.map(() => "")].join(","));
    const url = URL.createObjectURL(new Blob(["﻿" + [header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `mau-danh-gia-${term}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  async function runImport() {
    if (!isNumeric) { setImportNote("Import CSV hiện chỉ áp dụng cho môn đánh giá bằng điểm số."); return; }
    if (isAnnual) { setImportNote("ĐTB cả năm được tính tự động từ HKI và HKII; không nhập trực tiếp."); return; }
    setImportNote("Đang nhập…");
    const lines = importText.split("\n").map((line) => line.trim()).filter(Boolean).filter((line) => !/^"?(mã hs|ho ten|họ tên|hoten)/i.test(line));
    const byCode = new Map(gb.rows.map((row) => [(row.student_code ?? "").toLowerCase(), row]));
    const byName = new Map(gb.rows.map((row) => [row.full_name.toLowerCase(), row]));
    let ok = 0; let fail = 0;
    for (const line of lines) {
      const cells = line.split(/[,\t;]/).map((cell) => cell.trim());
      const row = byCode.get((cells[0] ?? "").toLowerCase()) || byName.get((cells[0] ?? "").toLowerCase()) || byName.get((cells[1] ?? "").toLowerCase());
      if (!row) { fail += 1; continue; }
      const offset = cells.length >= gb.columns.length + 2 ? 2 : 1;
      for (let i = 0; i < gb.columns.length; i += 1) {
        const raw = cells[offset + i]; if (raw === undefined || raw === "") continue;
        const score = Number(raw.replace(",", ".")); if (Number.isNaN(score)) continue;
        await saveValue(gb.columns[i]!, row.student_id, { score });
      }
      ok += 1;
    }
    setImportNote(`Đã nhập điểm cho ${ok} học sinh${fail ? `, ${fail} dòng không khớp học sinh` : ""}.`); setImportText(""); router.refresh();
  }

  async function loadInsight() {
    setInsightState("loading");
    try {
      const p = new URLSearchParams(); if (subjectId) p.set("subject", subjectId); p.set("term", term);
      const { draft } = await requestQueuedAi<{ draft: GradebookInsightOutput }>(
        `/api/homeroom/gradebook/${classId}/insight?${p.toString()}`,
        { method: "POST" },
      );
      setInsight(draft); setInsightState("idle");
    } catch (error) { setInsightPlanBlock(aiPlanBlockMessage(error)); setInsightState("error"); }
  }

  function renderNumericCell(column: GradebookColumn, row: (typeof gb.rows)[number]) {
    if (isAnnual) return <span className="font-medium text-ink-800">{row.scores[column.id] ?? "—"}</span>;
    const cellKey = `${column.id}:${row.student_id}`;
    return <input aria-label={`Điểm ${column.name} của ${row.full_name}`} defaultValue={row.scores[column.id] ?? ""} onBlur={(event) => saveNumeric(column, row.student_id, event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); }} className={`w-14 rounded border px-1 py-1 text-center ${savingCell === cellKey ? "border-brand-400" : "border-canvas-300"}`} />;
  }

  function renderRemarkCell(column: GradebookColumn, row: (typeof gb.rows)[number]) {
    return <select aria-label={`Đánh giá ${column.name} của ${row.full_name}`} value={row.remarkResults[column.id] ?? ""} onChange={(event) => saveRemark(column, row.student_id, event.target.value)} className="w-28 rounded border border-canvas-300 bg-canvas-50 px-1 py-1 text-xs"><option value="">Chưa đánh giá</option>{REMARK_VALUES.slice(0, 2).map((value) => <option key={value.value} value={value.value}>{value.label}</option>)}</select>;
  }

  function renderPrimaryCell(column: GradebookColumn, row: (typeof gb.rows)[number]) {
    return <div className="flex min-w-[130px] flex-col gap-1"><select aria-label={`Mức ${column.name} của ${row.full_name}`} value={row.primaryLevels[column.id] ?? ""} onChange={(event) => savePrimary(column, row.student_id, String(row.scores[column.id] ?? ""), event.target.value)} className="w-full rounded border border-canvas-300 bg-canvas-50 px-1 py-1 text-xs"><option value="">Chọn mức</option>{PRIMARY_LEVELS.map((value) => <option key={value.value} value={value.value}>{value.label}</option>)}</select><input aria-label={`Điểm KTĐK ${column.name} của ${row.full_name}`} inputMode="numeric" min={0} max={10} step={1} defaultValue={row.scores[column.id] ?? ""} onBlur={(event) => savePrimary(column, row.student_id, event.target.value, row.primaryLevels[column.id] ?? "")} className="w-full rounded border border-canvas-300 px-1 py-1 text-center text-xs" /></div>;
  }

  return <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <select value={subjectId ?? ""} onChange={(event) => navigate({ subject: event.target.value || null })} className={selectClass} aria-label="Môn học"><option value="">Tất cả môn (chung)</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name_vi}</option>)}</select>
        <select value={term} onChange={(event) => navigate({ term: event.target.value })} className={selectClass} aria-label={isPrimary ? "Giai đoạn" : "Học kỳ"}>{TERMS.map((item) => <option key={item.value} value={item.value}>{isPrimary && item.value === "CN" ? "Tổng hợp năm" : item.label}</option>)}</select>
        <div className="ml-auto flex flex-wrap gap-2"><Button variant="secondary" disabled={readOnlyView} title={readOnlyView ? "Chọn một môn học và một học kỳ để nhập điểm." : undefined} onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" /> {isPrimary ? "Nhập đánh giá" : "Import điểm"}</Button><Button variant="secondary" onClick={exportCsv}><Download className="h-4 w-4" /> Xuất CSV</Button>{canAddAssessment ? <Button onClick={() => setAddingColumn((value) => !value)}>+ Thêm đánh giá TX</Button> : null}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500"><span>{selectedSubjectLabel} · {isPrimary ? "Đánh giá Tiểu học" : isRemarkOnly ? "Nhận xét Đạt/Chưa đạt" : "Đánh giá bằng điểm số"}</span><span className="rounded-full bg-canvas-100 px-2 py-0.5">Policy {gb.policy_version}</span>{gb.reviewRequiredCount > 0 ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">{gb.reviewRequiredCount} cột cũ cần rà soát</span> : null}</div>
      {readOnlyView ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Bảng đang ở chế độ xem tổng hợp. Chọn một môn học và một học kỳ (Học kỳ 1 hoặc Học kỳ 2) để nhập điểm.</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
      {addingColumn ? <Card className="flex flex-wrap items-end gap-3"><label className="flex flex-col gap-1 text-sm"><span>Nguồn đánh giá TX</span><select value={sourceType} onChange={(event) => setSourceType(event.target.value)} className={selectClass}>{ASSESSMENT_SOURCES.filter(([value]) => !(value === "SPECIALIZED_TOPIC" && gb.education_level !== "UPPER_SECONDARY")).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><Button onClick={addAssessment}>Thêm TX</Button><p className="basis-full text-xs text-ink-500">Cột TX luôn theo policy: hệ số ×1 ở môn numeric; môn nhận xét không dùng hệ số.</p></Card> : null}
      {gb.rows.length === 0 ? <Card><p className="py-8 text-center text-sm text-ink-500">Lớp chưa có học sinh để nhập đánh giá.</p></Card> : <Card className="overflow-x-auto p-0"><table className="min-w-full border-collapse text-sm"><thead className="sticky top-0 z-10 bg-canvas-100"><tr><th className="sticky left-0 z-20 min-w-[170px] bg-canvas-100 px-3 py-2 text-left font-medium text-ink-600">Học sinh</th>{gb.columns.map((column) => <th key={column.id} className="min-w-[100px] px-2 py-2 text-center font-medium text-ink-600"><span className="inline-flex items-center gap-1">{column.name}<button type="button" onClick={() => setColumnToDelete({ id: column.id, name: column.name })} aria-label={`Xóa cột ${column.name}`} className="text-ink-300 hover:text-rose-500"><X className="h-3.5 w-3.5" /></button></span><br /><span className="text-xs font-normal text-ink-400">{isNumeric && column.kind === "MIDTERM" ? "Hệ số ×2" : isNumeric && column.kind === "FINAL" ? "Hệ số ×3" : isNumeric && column.kind === "REGULAR" ? "Hệ số ×1" : isPrimary ? "Mức + điểm nếu có" : "Đạt / Chưa đạt"}</span></th>)}{isNumeric ? <th className="px-3 py-2 text-center font-medium text-ink-600">{averageLabel}</th> : <th className="px-3 py-2 text-center font-medium text-ink-600">{isPrimary ? "Kết quả môn" : "Kết quả HK"}</th>}</tr></thead><tbody>{gb.rows.map((row) => <tr key={row.student_id} className="border-t border-canvas-200"><td className="sticky left-0 z-[1] bg-canvas-50 px-3 py-1.5 text-ink-800">{row.full_name}</td>{gb.columns.map((column) => <td key={column.id} className="px-1 py-1 text-center">{isNumeric ? renderNumericCell(column, row) : isRemarkOnly ? renderRemarkCell(column, row) : renderPrimaryCell(column, row)}</td>)}<td className="px-3 py-1.5 text-center font-medium text-ink-900">{isNumeric ? formatAverage(row.average) : row.result === "EXCELLENT_COMPLETE" ? "Hoàn thành tốt" : row.result === "COMPLETE" ? "Hoàn thành" : row.result === "NOT_COMPLETE" ? "Chưa hoàn thành" : row.result === "PASS" ? "Đạt" : row.result === "NOT_PASS" ? "Chưa đạt" : "Chưa đánh giá"}{isNumeric && row.provisional && row.average !== null ? <span title="Chưa đủ dữ liệu" className="ml-0.5 text-amber-500">*</span> : null}</td></tr>)}</tbody></table></Card>}
      {isNumeric ? <p className="text-xs text-ink-400">* {isAnnual ? "ĐTB cả năm = (ĐTB HKI + 2 × ĐTB HKII) ÷ 3." : "Chưa đủ dữ liệu bắt buộc để tính ĐTB; ô trống không được coi là 0."}</p> : null}
    </div>
    <div className="flex flex-col gap-4"><Card><h2 className="text-base font-semibold text-ink-900">{isNumeric ? "Phân nhóm điểm" : "Phân bố kết quả"}</h2><p className="mt-1 text-xs text-ink-500">{isNumeric ? "Phục vụ phân tích, không phải xếp loại học tập chính thức." : isPrimary ? "Mức môn học theo TT27." : "Đạt / Chưa đạt / Chưa đánh giá."}</p><ul className="mt-3 space-y-2">{gb.distribution.map((bucket) => <li key={bucket.label} className="flex items-center justify-between text-sm"><span className="text-ink-600">{bucket.label}</span><Chip tone="neutral">{bucket.count}</Chip></li>)}</ul>{gb.missingAssessmentCount > 0 ? <p className="mt-3 text-xs text-amber-700">{gb.missingAssessmentCount} học sinh chưa đủ dữ liệu bắt buộc.</p> : null}</Card><Card><h2 className="text-base font-semibold text-ink-900">Học sinh nổi bật / cần hỗ trợ</h2>{(() => { const ranked = gb.rows.filter((row) => row.average !== null).sort((a, b) => (b.average as number) - (a.average as number)); if (!isNumeric || ranked.length === 0) return <p className="mt-3 text-sm text-ink-500">Xếp hạng điểm chỉ áp dụng cho môn numeric.</p>; const high = ranked.slice(0, 3); const low = ranked.slice(Math.max(high.length, ranked.length - 3)).reverse(); return <div className="mt-3 space-y-4"><RankList title="Top điểm cao" rows={high} tone="emerald" emptyLabel="Chưa đủ dữ liệu." /><RankList title="Cần hỗ trợ" rows={low} tone="rose" emptyLabel="Chưa có học sinh xếp cuối riêng." /></div>; })()}</Card><Card className="border-violet-200 bg-violet-50/40"><div className="flex items-center justify-between"><h2 className="flex items-center gap-2 text-base font-semibold text-ink-900"><Sparkles className="h-4 w-4 text-violet-500" aria-hidden="true" /> AI nhận định</h2>{insightState !== "loading" ? <Button variant="secondary" onClick={loadInsight}>Phân tích</Button> : null}</div>{insightState === "loading" ? <p className="mt-3 text-sm text-ink-500">Đang phân tích…</p> : null}{insightState === "error" ? <AiFailureNote planBlock={insightPlanBlock} fallback="Không phân tích được. Thử lại sau." className="mt-3 text-sm text-rose-600" /> : null}{insight ? <div className="mt-3 space-y-2 text-sm"><ul className="list-disc space-y-1 pl-5 text-ink-700">{insight.insights.map((item, index) => <li key={index}>{item}</li>)}</ul>{insight.suggested_teaching_actions?.length ? <><p className="font-medium text-ink-700">Gợi ý giảng dạy</p><ul className="list-disc space-y-1 pl-5 text-ink-600">{insight.suggested_teaching_actions.map((item, index) => <li key={index}>{item}</li>)}</ul></> : null}<p className="text-xs text-ink-400">AI chỉ phân tích đúng semantics của engine, không thay đổi đánh giá.</p></div> : null}</Card></div>
    {importOpen ? <div className="fixed inset-0 z-40 flex items-center justify-center p-4" role="dialog" aria-label="Import điểm"><button className="absolute inset-0 bg-ink-900/40" aria-label="Đóng" onClick={() => { setImportOpen(false); setImportNote(null); }} /><Card className="relative z-10 w-full max-w-lg"><div className="flex items-center justify-between"><h2 className="text-base font-semibold text-ink-900">Import điểm</h2><button onClick={() => { setImportOpen(false); setImportNote(null); }} aria-label="Đóng"><X className="h-5 w-5 text-ink-500" /></button></div>{!isNumeric ? <p className="mt-3 text-sm text-ink-600">Import điểm chỉ dành cho môn numeric. Với môn nhận xét/Tiểu học, nhập mức hoặc kết quả trực tiếp trên bảng.</p> : <><p className="mt-2 text-sm text-ink-600">Dán dữ liệu theo thứ tự: <b>Mã HS, Họ tên, {gb.columns.map((column) => column.name).join(", ")}</b>.</p><button type="button" onClick={downloadTemplate} className="mt-2 inline-flex items-center gap-1 text-sm text-brand-600 hover:underline"><Download className="h-4 w-4" /> Tải mẫu</button><textarea value={importText} onChange={(event) => setImportText(event.target.value)} rows={8} placeholder={`MS001, Nguyễn Văn A, ${gb.columns.map(() => "8").join(", ")}`} className="mt-2 w-full rounded-lg border border-canvas-300 px-3 py-2 font-mono text-xs" />{importNote ? <p className="mt-2 text-sm text-ink-600" role="status">{importNote}</p> : null}<div className="mt-3 flex justify-end gap-2"><Button variant="secondary" onClick={() => { setImportOpen(false); setImportNote(null); }}>Đóng</Button><Button onClick={runImport} disabled={!importText.trim()}>Nhập điểm</Button></div></>}</Card></div> : null}
    {columnToDelete ? <ConfirmDialog
      title="Xóa cột đánh giá?"
      message={<>Cột <strong>“{columnToDelete.name}”</strong> và toàn bộ điểm/đánh giá đã nhập trong cột này sẽ bị xóa. Thao tác không thể hoàn tác.</>}
      confirmLabel="Xóa cột"
      busy={deletingColumn}
      onConfirm={() => deleteColumn(columnToDelete.id)}
      onCancel={() => setColumnToDelete(null)}
    /> : null}
  </div>;
}

function RankList({ title, rows, tone, emptyLabel }: { title: string; rows: Array<{ student_id: string; full_name: string; average: number | null }>; tone: "emerald" | "rose"; emptyLabel: string }) {
  const titleTone = tone === "emerald" ? "text-emerald-700" : "text-rose-700";
  const badgeTone = tone === "emerald" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-rose-50 text-rose-700 ring-rose-200";
  return (
    <div>
      <p className={`text-xs font-semibold uppercase tracking-wide ${titleTone}`}>{title}</p>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-ink-500">{emptyLabel}</p>
      ) : (
        <ol className="mt-2 space-y-1.5">
          {rows.map((row, index) => (
            <li key={row.student_id} className="flex items-center gap-2 rounded-lg bg-canvas-100/70 px-2.5 py-1.5">
              <span className="w-4 shrink-0 text-xs font-semibold text-ink-400">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink-800" title={row.full_name}>{row.full_name}</span>
              <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums ring-1 ring-inset ${badgeTone}`}>{formatAverage(row.average)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const selectClass = "rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900";

/** Cùng phép tính với máy chủ: TX theo sequence_no, GK ×2, CK ×3. */
function semesterAverageOf(row: GradebookStudentRow, columns: GradebookColumn[], txCount: number): number | null {
  const tx = columns
    .filter((column) => column.kind === "REGULAR")
    .sort((a, b) => (a.sequence_no ?? a.sort_order) - (b.sequence_no ?? b.sort_order))
    .slice(0, txCount)
    .map((column) => row.scores[column.id] ?? null);
  const midterm = columns.find((column) => column.kind === "MIDTERM");
  const final = columns.find((column) => column.kind === "FINAL");
  return calculateSecondarySemesterAverage({
    tx,
    midterm: midterm ? row.scores[midterm.id] ?? null : null,
    final: final ? row.scores[final.id] ?? null : null,
  });
}
