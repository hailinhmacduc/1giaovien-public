import Link from "next/link";
import React from "react";
import { ArrowRight, Clock, GraduationCap, TriangleAlert, Trophy, Users } from "../../ui/icons.js";
import type { DashboardTodayData } from "../../../lib/dashboard/today-model.js";

const RISK: Record<string, { label: string; className: string }> = {
  high: { label: "Cao", className: "bg-red-50 text-red-700" },
  critical: { label: "Rất cao", className: "bg-red-50 text-red-700" },
  medium: { label: "Vừa", className: "bg-gold-200 text-gold-900" },
  low: { label: "Thấp", className: "bg-ink-100 text-ink-700" },
};

const AVATAR_TINT = ["bg-red-50 text-red-700", "bg-gold-200 text-gold-900", "bg-brand-50 text-brand-700"];

function daysUntil(today: string, date: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** Vòng tròn chuyên cần: một cung cho mỗi trạng thái, cùng một thang 0–100. */
function AttendanceRing({ present, excused, unexcused, total }: { present: number; excused: number; unexcused: number; total: number }) {
  const circumference = 2 * Math.PI * 15.9155; // = 100
  const pct = (value: number) => (total === 0 ? 0 : (value / total) * 100);
  const segments = [
    { value: pct(present), stroke: "var(--jade-600)" },
    { value: pct(excused), stroke: "var(--gold-600)" },
    { value: pct(unexcused), stroke: "#dc2626" },
  ];
  let offset = 25;
  const rate = total === 0 ? 0 : Math.round((present / total) * 100);
  return (
    <svg viewBox="0 0 42 42" className="h-[84px] w-[84px] shrink-0" role="img" aria-label={`${present} trên ${total} học sinh có mặt`}>
      <circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--canvas-200)" strokeWidth="5" />
      {segments.map((segment, index) => {
        const node = segment.value > 0 ? (
          <circle key={index} cx="21" cy="21" r="15.9155" fill="none" stroke={segment.stroke} strokeWidth="5"
            strokeDasharray={`${segment.value} ${circumference - segment.value}`} strokeDashoffset={offset} />
        ) : null;
        offset -= segment.value;
        return node;
      })}
      <text x="21" y="23.6" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="var(--ink-900)">{rate}%</text>
    </svg>
  );
}

export function HomeroomCard({
  data, onSelectClass,
}: {
  data: DashboardTodayData;
  onSelectClass: (classId: string) => void;
}) {
  const summary = data.homeroom;

  if (data.homeroomError) {
    return (
      <section aria-label="Lớp chủ nhiệm" className="rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card">
        <p role="alert" className="text-center text-sm text-red-700">Không tải được thông tin lớp chủ nhiệm. Vui lòng tải lại trang.</p>
      </section>
    );
  }

  if (!summary) {
    return (
      <section aria-label="Lớp chủ nhiệm" className="flex flex-wrap items-center gap-4 rounded-2xl border border-soft bg-canvas-50 px-5 py-4 shadow-card">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><GraduationCap className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-base font-bold text-ink-900">Lớp chủ nhiệm</h2>
          <p className="text-sm text-ink-500">Tạo lớp trong Sổ chủ nhiệm để xem điểm danh, học sinh cần chú ý và lịch họp phụ huynh ngay tại đây.</p>
        </div>
        <Link href="/so-chu-nhiem" className="inline-flex items-center gap-1.5 rounded-lg border border-canvas-300 px-3 py-2 text-sm font-semibold text-ink-700 hover:border-ink-300">
          Mở Sổ chủ nhiệm <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        {data.teachingClasses.length > 0 ? <TeachingClasses data={data} /> : null}
      </section>
    );
  }

  const attendance = summary.attendance;
  const base = `/so-chu-nhiem/${summary.classId}`;
  const meetingIn = summary.nextParentMeeting ? daysUntil(data.today, summary.nextParentMeeting.date) : null;

  return (
    <section aria-label="Lớp chủ nhiệm" className="rounded-2xl border border-soft bg-canvas-50 shadow-card">
      <div className="flex flex-wrap items-center gap-2.5 px-5 pb-2 pt-4">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"><GraduationCap className="h-4 w-4" aria-hidden="true" /></span>
        <h2 className="font-display text-base font-bold text-ink-900">Lớp chủ nhiệm</h2>
        {data.homeroomClasses.length > 1 ? (
          <>
            <label htmlFor="dashboard-homeroom-class" className="sr-only">Chọn lớp chủ nhiệm</label>
            <select id="dashboard-homeroom-class" value={summary.classId} onChange={(event) => onSelectClass(event.target.value)}
              className="rounded-lg border border-canvas-300 bg-white px-2 py-1 text-sm font-bold text-ink-900">
              {data.homeroomClasses.map((klass) => <option key={klass.id} value={klass.id}>{klass.name}</option>)}
            </select>
          </>
        ) : <span className="rounded-lg border border-canvas-300 bg-white px-2 py-0.5 text-sm font-bold text-ink-900">{summary.name}</span>}
        <span className="text-[12.5px] text-ink-500">
          {summary.studentCount} học sinh{summary.room ? ` · P.${summary.room}` : ""}{summary.schoolYear ? ` · ${summary.schoolYear}` : ""}
        </span>
        <Link href={`${base}/tong-quan`} className="ml-auto inline-flex items-center gap-1 text-[13px] font-semibold text-brand-600 hover:text-brand-700">
          Mở sổ chủ nhiệm <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>

      <div className="grid md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="px-5 pb-4 pt-1">
          <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-500"><Users className="h-3.5 w-3.5" aria-hidden="true" />Điểm danh hôm nay</h3>
          {attendance ? (
            <>
              <div className="flex items-center gap-3.5">
                <AttendanceRing present={attendance.present + attendance.late} excused={attendance.excusedAbsent} unexcused={attendance.unexcusedAbsent} total={attendance.total} />
                <ul className="flex flex-1 flex-col gap-1 text-[12.5px]">
                  <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-jade-600" aria-hidden="true" />Có mặt<b className="ml-auto tabular-nums">{attendance.present + attendance.late}</b></li>
                  <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-gold-600" aria-hidden="true" />Vắng có phép<b className="ml-auto tabular-nums">{attendance.excusedAbsent}</b></li>
                  <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-red-600" aria-hidden="true" />Không phép<b className="ml-auto tabular-nums">{attendance.unexcusedAbsent}</b></li>
                </ul>
              </div>
              {attendance.absentees.length > 0 ? (
                <p className="mt-2.5 rounded-lg bg-canvas-100 px-2.5 py-2 text-[12.5px] text-ink-700">
                  <b>Vắng:</b> {attendance.absentees.map((student) => `${student.name} (${student.excused ? "CP" : "KP"})`).join(" · ")}
                </p>
              ) : null}
            </>
          ) : (
            <div className="rounded-xl bg-canvas-100 px-3 py-4 text-center">
              <p className="text-sm text-ink-700">Hôm nay chưa điểm danh.</p>
              <Link href={`${base}/diem-danh`} className="mt-2 inline-flex rounded-lg bg-brand-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-brand-700">Điểm danh ngay</Link>
            </div>
          )}
        </div>

        <div className="border-t border-canvas-200 px-5 pb-4 pt-3 md:border-l md:border-t-0 md:pt-1">
          <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-500">
            <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />Cần chú ý
            {summary.attentionTotal > 0 ? <span className="rounded-full bg-red-50 px-1.5 text-red-700">{summary.attentionTotal}</span> : null}
          </h3>
          {summary.attention.length === 0 ? (
            <p className="py-3 text-sm text-ink-500">Không có học sinh nào cần chú ý.</p>
          ) : (
            <ul className="divide-y divide-canvas-200">
              {summary.attention.map((item, index) => {
                const risk = RISK[item.riskLevel] ?? RISK.low!;
                return (
                  <li key={item.id} className="flex items-center gap-2.5 py-2">
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold ${AVATAR_TINT[index % AVATAR_TINT.length]}`}>{item.initials}</span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-ink-900">{item.studentName}</p>
                      <p className="truncate text-xs text-ink-500">{item.reason}</p>
                    </div>
                    <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${risk.className}`}>{risk.label}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {summary.attentionTotal > summary.attention.length ? (
            <Link href={`${base}/can-chu-y`} className="text-xs font-semibold text-brand-600 hover:text-brand-700">Xem cả {summary.attentionTotal} học sinh</Link>
          ) : null}
        </div>

        <div className="border-t border-canvas-200 px-5 pb-4 pt-3 md:border-l md:border-t-0 md:pt-1">
          <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-500"><Clock className="h-3.5 w-3.5" aria-hidden="true" />Sắp tới & theo dõi</h3>
          <ul className="divide-y divide-canvas-200 text-[13px]">
            <li className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink-900">{summary.nextParentMeeting?.title ?? "Họp phụ huynh"}</p>
                <p className="text-xs text-ink-500">
                  {summary.nextParentMeeting ? `${summary.nextParentMeeting.date.slice(8, 10)}/${summary.nextParentMeeting.date.slice(5, 7)}/${summary.nextParentMeeting.date.slice(0, 4)}` : "Chưa có lịch họp sắp tới"}
                </p>
              </div>
              {meetingIn !== null ? (
                <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">{meetingIn === 0 ? "Hôm nay" : `còn ${meetingIn} ngày`}</span>
              ) : <Link href={`${base}/hop-phu-huynh`} className="shrink-0 text-xs font-semibold text-brand-600">Tạo lịch</Link>}
            </li>
            <li className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink-900">{summary.fund?.name ?? "Quỹ lớp"}</p>
                {summary.fund && summary.fund.total > 0 ? (
                  <>
                    <p className="text-xs text-ink-500">{summary.fund.paid}/{summary.fund.total} học sinh đã nộp đủ</p>
                    <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-canvas-200">
                      <span className="block h-full rounded-full bg-jade-600" style={{ width: `${Math.min(100, (summary.fund.paid / summary.fund.total) * 100)}%` }} />
                    </span>
                  </>
                ) : <p className="text-xs text-ink-500">Chưa có khoản thu nào</p>}
              </div>
              {summary.fund && summary.fund.total > 0 ? <b className="shrink-0 tabular-nums">{Math.round((summary.fund.paid / summary.fund.total) * 100)}%</b> : null}
            </li>
            <li className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink-900">Thi đua tuần này</p>
                <p className="text-xs text-ink-500">{summary.leadingGroup ? `${summary.leadingGroup.name} dẫn đầu` : "Chưa có điểm thi đua tuần này"}</p>
              </div>
              {summary.leadingGroup ? (
                <b className="inline-flex shrink-0 items-center gap-1 tabular-nums text-jade-700"><Trophy className="h-3.5 w-3.5" aria-hidden="true" />{summary.leadingGroup.points > 0 ? "+" : ""}{summary.leadingGroup.points}</b>
              ) : null}
            </li>
          </ul>
        </div>
      </div>
      {data.teachingClasses.length > 0 ? <TeachingClasses data={data} /> : null}
    </section>
  );
}

function TeachingClasses({ data }: { data: DashboardTodayData }) {
  return (
    <div className="flex w-full flex-wrap items-center gap-2 border-t border-canvas-200 px-5 py-3">
      <span className="mr-1 text-[12.5px] text-ink-500">Lớp đang dạy (theo thời khoá biểu):</span>
      {data.teachingClasses.map((klass) => (
        <span key={klass.label} className="inline-flex items-center gap-2 rounded-lg border border-canvas-300 bg-white px-2.5 py-1 text-[12.5px]">
          <b className="text-ink-900">{klass.label}</b>
          <span className="text-ink-500">{klass.subjects.join(", ")} · {klass.periodsPerWeek} tiết/tuần</span>
        </span>
      ))}
    </div>
  );
}
