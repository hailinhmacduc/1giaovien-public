"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FileBarChart, Download, Printer, CalendarCheck, Trophy, Award, TriangleAlert } from "../../../../../components/ui/icons.js";
import { Card } from "../../../../../components/ui/card.js";
import { Button } from "../../../../../components/ui/button.js";
import { EmptyState } from "../../../../../components/homeroom/empty-state.js";
import { KpiCard } from "../../../../../components/homeroom/kpi-card.js";
import { BarChart, Donut } from "../../../../../components/homeroom/report-charts.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

type PeriodType = "week" | "month" | "term" | "year";

interface SnapshotData {
  class: { period_start: string; period_end: string; report_type: PeriodType };
  attendance: { present: number; excusedAbsent: number; unexcusedAbsent: number; late: number; earlyLeave?: number; total: number; presentRate: number };
  competition: { total: number; group_ranking: Array<{ group_id: string; total: number }> };
  events: { achievements: number; violations: number; total: number };
  attention: { open_cases: number };
  journal: { ratingCounts: { A: number; B: number; C: number }; ratedPeriods: number; averagePoints: number | null } | null;
  student_count: number;
}
interface SnapshotResult { id: string; snapshot_data: SnapshotData }
interface ListItem { id: string; report_type: string; period_start: string; period_end: string; created_at: string }

const PERIODS: Array<{ value: PeriodType; label: string }> = [
  { value: "week", label: "Tuần" },
  { value: "month", label: "Tháng" },
  { value: "term", label: "Học kỳ" },
  { value: "year", label: "Năm học" },
];

/** Default [start,end] for a period type ending today. */
function defaultRange(type: PeriodType): [string, string] {
  const end = new Date();
  const start = new Date(end);
  if (type === "week") start.setDate(end.getDate() - 6);
  else if (type === "month") start.setMonth(end.getMonth() - 1);
  else if (type === "term") start.setMonth(end.getMonth() - 4);
  else start.setMonth(end.getMonth() - 9);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return [iso(start), iso(end)];
}

export default function ReportsPage({ params }: { params: Promise<{ classId: string }> }) {
  const [classId, setClassId] = useState<string>("");
  const [type, setType] = useState<PeriodType>("month");
  const [range, setRange] = useState<[string, string]>(defaultRange("month"));
  const [snapshot, setSnapshot] = useState<SnapshotResult | null>(null);
  const [list, setList] = useState<ListItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { params.then((p) => setClassId(p.classId)); }, [params]);
  useEffect(() => {
    if (!classId) return;
    fetch(`/api/homeroom/reports/${classId}`).then((r) => r.json()).then((b) => setList(b.items ?? [])).catch(() => {});
  }, [classId]);

  function onTypeChange(t: PeriodType) {
    setType(t);
    setRange(defaultRange(t));
  }

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/homeroom/reports/${classId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, periodStart: range[0], periodEnd: range[1] }),
      });
      if (!res.ok) throw new Error("fail");
      const body = (await res.json()) as SnapshotResult;
      setSnapshot(body);
      const l = await fetch(`/api/homeroom/reports/${classId}`).then((r) => r.json());
      setList(l.items ?? []);
    } catch {
      setError("Không tạo được báo cáo. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  /** Mở lại một ảnh chụp đã lưu, giữ nguyên số liệu của kỳ đó. */
  async function openSaved(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/homeroom/reports/${classId}?id=${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error("fail");
      setSnapshot((await res.json()) as SnapshotResult);
    } catch {
      setError("Không mở được báo cáo đã lưu. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    if (!snapshot) return;
    const d = snapshot.snapshot_data;
    const rows = [
      ["Chỉ số", "Giá trị"],
      ["Kỳ", `${d.class.period_start} → ${d.class.period_end}`],
      ["Sĩ số", String(d.student_count)],
      ["Tỉ lệ chuyên cần", `${(d.attendance.presentRate * 100).toFixed(1)}%`],
      ["Có mặt", String(d.attendance.present)],
      ["Nghỉ có phép", String(d.attendance.excusedAbsent)],
      ["Nghỉ không phép", String(d.attendance.unexcusedAbsent)],
      ["Đi muộn", String(d.attendance.late)],
      ["Điểm thi đua", String(d.competition.total)],
      ["Thành tích", String(d.events.achievements)],
      ["Vi phạm", String(d.events.violations)],
      ["HS cần chú ý", String(d.attention.open_cases)],
      ["Tiết đã xếp loại (sổ đầu bài)", d.journal ? String(d.journal.ratedPeriods) : "Chưa ghi"],
      ["Điểm nề nếp TB", d.journal?.averagePoints != null ? `${d.journal.averagePoints}/10` : ""],
    ];
    const csv = "﻿" + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `bao-cao_${type}_${range[1]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const inputClass = "rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm";

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-report" title="Báo cáo & Giấy tờ" description="Lấy thẳng từ số liệu đã nhập, không phải gõ lại" />
      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Kỳ báo cáo</span>
            <select value={type} onChange={(e) => onTypeChange(e.target.value as PeriodType)} className={inputClass}>
              {PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Từ ngày</span>
            <input type="date" value={range[0]} onChange={(e) => setRange([e.target.value, range[1]])} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Đến ngày</span>
            <input type="date" value={range[1]} onChange={(e) => setRange([range[0], e.target.value])} className={inputClass} />
          </label>
          <Button onClick={generate} disabled={busy || !classId}>{busy ? "Đang tạo..." : "Tạo báo cáo"}</Button>
          {snapshot ? (
            <Button variant="secondary" onClick={exportCsv}><Download className="h-4 w-4" aria-hidden="true" /> Xuất CSV</Button>
          ) : null}
          {classId ? (
            <Link
              href={`/so-chu-nhiem/${classId}/in`}
              className="inline-flex items-center gap-2 rounded-lg border border-canvas-300 px-3 py-2 text-sm font-medium text-ink-700"
            >
              <Printer className="h-4 w-4" aria-hidden="true" /> Bản in
            </Link>
          ) : null}
        </div>
        <p className="text-xs text-ink-400">“Bản in” mở biểu mẫu A4 (danh sách lớp, bảng xếp loại) — in thẳng, lưu PDF từ hộp thoại In, hoặc tải bản Word để sửa/ký.</p>
        {error ? <p role="alert" className="text-sm text-rose-600">{error}</p> : null}
      </Card>

      {snapshot ? (
        <ReportBody d={snapshot.snapshot_data} />
      ) : (
        <EmptyState
          icon={<FileBarChart className="h-6 w-6" aria-hidden="true" />}
          title="Chưa có báo cáo"
          description="Chọn kỳ báo cáo và bấm “Tạo báo cáo” để tổng hợp dữ liệu lớp (ảnh chụp có thể tái tạo)."
        />
      )}

      {list.length > 0 ? (
        <Card>
          <h2 className="text-base font-semibold text-ink-900">Báo cáo đã lưu</h2>
          <ul className="mt-3 divide-y divide-canvas-200 text-sm">
            {list.map((r) => (
              <li key={r.id}>
                {/* Mở lại được, chứ không phải một dòng chữ chết: báo cáo tháng
                    trước chỉ còn ở đây, dựng lại bằng "Tạo báo cáo" là ra số
                    của hôm nay. */}
                <button
                  type="button"
                  onClick={() => openSaved(r.id)}
                  disabled={busy}
                  aria-current={snapshot?.id === r.id ? "true" : undefined}
                  className={`flex w-full items-center justify-between gap-3 py-2 text-left hover:text-brand-700 ${snapshot?.id === r.id ? "font-medium text-brand-700" : "text-ink-700"}`}
                >
                  <span>{PERIODS.find((p) => p.value === r.report_type)?.label ?? r.report_type} · {r.period_start} → {r.period_end}</span>
                  <span className="shrink-0 text-ink-400">{new Date(r.created_at).toLocaleDateString("vi-VN")}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

function ReportBody({ d }: { d: SnapshotData }) {
  const a = d.attendance;
  const early = a.earlyLeave ?? 0;
  const attItems = [
    { label: "Có mặt", value: a.present, className: "fill-emerald-500" },
    { label: "Nghỉ P", value: a.excusedAbsent, className: "fill-amber-500" },
    { label: "Nghỉ KP", value: a.unexcusedAbsent, className: "fill-rose-500" },
    { label: "Đi muộn", value: a.late, className: "fill-amber-400" },
    { label: "Về sớm", value: early, className: "fill-brand-400" },
  ];
  const ranking = [...d.competition.group_ranking].sort((x, y) => y.total - x.total);
  const groupItems = ranking.map((g, i) => ({ label: `Nhóm ${i + 1}`, value: g.total, className: "fill-brand-500" }));
  const eventItems = [
    { label: "Thành tích", value: d.events.achievements, className: "fill-emerald-500" },
    { label: "Vi phạm", value: d.events.violations, className: "fill-rose-500" },
    { label: "Cần chú ý", value: d.attention.open_cases, className: "fill-amber-500" },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* KPI summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard icon={<CalendarCheck className="h-5 w-5" />} label="Chuyên cần" value={`${(a.presentRate * 100).toFixed(1)}%`} hint={`${a.present}/${a.total} lượt có mặt`} />
        <KpiCard icon={<Trophy className="h-5 w-5" />} label="Điểm thi đua" value={d.competition.total} hint={`${d.student_count} học sinh`} />
        <KpiCard icon={<Award className="h-5 w-5" />} label="Thành tích" value={d.events.achievements} hint={`${d.events.violations} vi phạm`} />
        <KpiCard icon={<TriangleAlert className="h-5 w-5" />} label="HS cần chú ý" value={d.attention.open_cases} hint="Đang theo dõi" />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <h2 className="text-base font-semibold text-ink-900">Cơ cấu chuyên cần</h2>
          <div className="mt-3"><Donut pct={a.presentRate} big={`${(a.presentRate * 100).toFixed(1)}%`} caption="Tỉ lệ có mặt" /></div>
          <div className="mt-2"><BarChart items={attItems} ariaLabel="Cơ cấu chuyên cần theo trạng thái" /></div>
        </Card>
        <Card>
          <h2 className="text-base font-semibold text-ink-900">Thi đua theo tổ</h2>
          {groupItems.length > 0 ? (
            <div className="mt-3"><BarChart items={groupItems} ariaLabel="Điểm thi đua theo tổ" /></div>
          ) : (
            <p className="mt-4 text-sm text-ink-500">Chưa có dữ liệu thi đua trong kỳ.</p>
          )}
        </Card>
        <Card>
          <h2 className="text-base font-semibold text-ink-900">Sự kiện & rèn luyện</h2>
          <div className="mt-3"><BarChart items={eventItems} ariaLabel="Sự kiện rèn luyện trong kỳ" /></div>
        </Card>
      </div>

      {/* Summary sections */}
      <Card>
        <h2 className="text-base font-semibold text-ink-900">Tóm tắt kỳ {d.class.period_start} → {d.class.period_end}</h2>
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 text-sm">
          <Section title="1. Chuyên cần" rows={[
            ["Tỉ lệ có mặt", `${(a.presentRate * 100).toFixed(1)}%`],
            ["Nghỉ có phép", String(a.excusedAbsent)],
            ["Nghỉ không phép", String(a.unexcusedAbsent)],
            ["Đi muộn", String(a.late)],
          ]} />
          <Section title="2. Thi đua" rows={[
            ["Tổng điểm", String(d.competition.total)],
            ["Số tổ", String(ranking.length)],
            ["Tổ dẫn đầu", ranking[0] ? `Nhóm 1 (${ranking[0].total} điểm)` : "—"],
          ]} />
          <Section title="3. Rèn luyện" rows={[
            ["Thành tích", String(d.events.achievements)],
            ["Vi phạm", String(d.events.violations)],
            ["HS cần chú ý", String(d.attention.open_cases)],
            ["Tổng sự kiện", String(d.events.total)],
          ]} />
          <Section title="4. Sổ đầu bài" rows={d.journal ? [
            ["Tiết đã xếp loại", String(d.journal.ratedPeriods)],
            ["Tiết loại A", String(d.journal.ratingCounts.A)],
            ["Tiết loại B", String(d.journal.ratingCounts.B)],
            ["Tiết loại C", String(d.journal.ratingCounts.C)],
            ["Điểm nề nếp TB", `${d.journal.averagePoints}/10`],
          ] : [["Tiết đã xếp loại", "Chưa ghi sổ đầu bài"]]} />
        </div>
      </Card>
    </div>
  );
}

function Section({ title, rows }: { title: string; rows: Array<[string, string]> }) {
  return (
    <div className="rounded-xl border border-canvas-200 p-3">
      <p className="font-medium text-ink-800">{title}</p>
      <dl className="mt-2 space-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between">
            <dt className="text-ink-500">{k}</dt>
            <dd className="font-medium text-ink-900">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
