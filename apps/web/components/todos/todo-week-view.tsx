"use client";

import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  TIMETABLE_DAY_LABELS, TIMETABLE_SESSION_LABELS, addIsoDays, dayOfWeekOf, isoWeekNumber, isoWeekStart,
  type TeacherTodo, type TimetablePeriod,
} from "@soanday/domain";
import { CalendarCheck, CheckCircle2, ChevronLeft, ChevronRight, Clock, ListChecks } from "../ui/icons.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import type { DashboardSession } from "../../lib/dashboard/today-model.js";
import { dayMonth } from "../../lib/todos/model.js";
import { SessionPopover } from "./session-popover.js";
import { useTodoUi } from "./todo-ui.js";

export interface WeekPayload {
  today: string;
  weekStart: string;
  periods: TimetablePeriod[];
  sessions: DashboardSession[];
  hasTimetable: boolean;
}

async function fetchWeek(weekStart: string): Promise<WeekPayload> {
  const response = await fetch(`/api/todos/week?week=${weekStart}`, { cache: "no-store" });
  if (!response.ok) throw new Error("week_load_failed");
  return response.json() as Promise<WeekPayload>;
}

/** Class đầy đủ theo loại buổi — bảng màu mặc định vì token var() không có nền nhạt. */
const KIND_CELL: Record<string, string> = {
  lesson: "border-sky-200 bg-sky-50 text-sky-900 hover:border-sky-400",
  homeroom: "border-emerald-200 bg-emerald-50 text-emerald-900 hover:border-emerald-400",
  other: "border-amber-200 bg-amber-50 text-amber-900 hover:border-amber-400",
  exam: "border-orange-200 bg-orange-50 text-orange-900 hover:border-orange-400",
  tutoring: "border-violet-200 bg-violet-50 text-violet-900 hover:border-violet-400",
  review: "border-teal-200 bg-teal-50 text-teal-900 hover:border-teal-400",
};

/**
 * Lưới tuần lấy thẳng từ Thời khoá biểu: mỗi buổi dạy hiện số việc đã gắn,
 * bấm vào để xem/thêm việc cho đúng buổi đó. Hàng trên cùng là việc chỉ có
 * hạn chót (không gắn tiết).
 */
export function TodoWeekView({ initialWeek, todos }: { initialWeek: WeekPayload; todos: TeacherTodo[] }) {
  const ui = useTodoUi();
  const [weekStart, setWeekStart] = useState(initialWeek.weekStart);
  const [popover, setPopover] = useState<{ session: DashboardSession; anchor: HTMLElement } | null>(null);

  const query = useQuery({
    queryKey: queryKeys.todosWeek(weekStart),
    queryFn: () => fetchWeek(weekStart),
    initialData: weekStart === initialWeek.weekStart ? initialWeek : undefined,
    staleTime: 60_000,
  });
  const week = query.data;
  const days = Array.from({ length: 7 }, (_, index) => addIsoDays(weekStart, index));

  // Hàng lưới: tiêu đề (1), hạn chót (2), rồi mỗi tiết một hàng, chèn một hàng
  // tên buổi mỗi khi đổi buổi. Tiết đôi không bao giờ vắt qua hàng tên buổi vì
  // coveredPeriods đã cắt khối ở ranh giới buổi.
  const layout = useMemo(() => {
    const rows: Array<{ type: "session"; label: string; row: number } | { type: "period"; period: TimetablePeriod; row: number }> = [];
    const rowOf = new Map<string, number>();
    let row = 3;
    let session = "";
    for (const period of week?.periods ?? []) {
      if (period.session !== session) {
        session = period.session;
        rows.push({ type: "session", label: TIMETABLE_SESSION_LABELS[period.session], row });
        row += 1;
      }
      rows.push({ type: "period", period, row });
      rowOf.set(period.id, row);
      row += 1;
    }
    // Hàng tên buổi chỉ cao vừa chữ; hàng tiết có chiều cao tối thiểu để đặt thẻ buổi dạy.
    const template = ["auto", "auto", ...rows.map((item) => (item.type === "session" ? "auto" : "minmax(64px, auto)"))].join(" ");
    return { rows, rowOf, template };
  }, [week?.periods]);

  const todosOf = (session: DashboardSession) =>
    todos.filter((todo) => todo.timetableEntryId === session.entryId && todo.occursOn === session.occursOn);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-label="Tuần trước" onClick={() => { setPopover(null); setWeekStart(addIsoDays(weekStart, -7)); }}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-canvas-300 bg-white text-ink-700 hover:border-ink-300">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => { setPopover(null); setWeekStart(isoWeekStart(ui.today)); }}
          className="rounded-lg border border-canvas-300 bg-white px-3 py-1.5 text-sm font-semibold text-ink-700 hover:border-ink-300">
          Tuần này
        </button>
        <button type="button" aria-label="Tuần sau" onClick={() => { setPopover(null); setWeekStart(addIsoDays(weekStart, 7)); }}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-canvas-300 bg-white text-ink-700 hover:border-ink-300">
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
        <p className="text-sm font-semibold text-ink-900">
          Tuần {isoWeekNumber(weekStart)} · {dayMonth(weekStart)} – {dayMonth(addIsoDays(weekStart, 6))}/{addIsoDays(weekStart, 6).slice(0, 4)}
        </p>
        {query.isFetching ? <span className="text-xs text-ink-500">Đang tải…</span> : null}
      </div>

      {query.isError ? (
        <p role="alert" className="rounded-2xl border border-soft bg-canvas-50 p-6 text-center text-sm text-red-700">Không tải được thời khoá biểu tuần này.</p>
      ) : !week ? (
        <div className="h-96 animate-pulse rounded-2xl bg-canvas-200 motion-reduce:animate-none" aria-busy="true" />
      ) : !week.hasTimetable || week.periods.length === 0 ? (
        <div className="rounded-2xl border border-soft bg-canvas-50 px-6 py-10 text-center shadow-card">
          <CalendarCheck className="mx-auto h-8 w-8 text-ink-300" aria-hidden="true" />
          <p className="mt-3 font-semibold text-ink-900">Chưa có thời khoá biểu cho tuần này</p>
          <p className="mt-1 text-sm text-ink-500">Nhập lịch dạy để gắn việc vào từng tiết.</p>
          <a href="/thoi-khoa-bieu" className="mt-3 inline-flex rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700">Mở thời khoá biểu</a>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-soft bg-canvas-50 shadow-card">
          <div
            className="grid min-w-[980px]"
            style={{ gridTemplateColumns: "84px repeat(7, minmax(124px, 1fr))", gridTemplateRows: layout.template }}
          >
            <div className="border-b border-r border-canvas-200 bg-canvas-100" style={{ gridRow: 1, gridColumn: 1 }} />
            {days.map((date, index) => {
              const isToday = date === ui.today;
              return (
                <div key={date} style={{ gridRow: 1, gridColumn: index + 2 }}
                  className={`border-b border-r border-canvas-200 px-2 py-2.5 text-center text-[13px] font-bold ${isToday ? "bg-brand-600 text-white" : "bg-canvas-100 text-ink-900"}`}>
                  {TIMETABLE_DAY_LABELS[dayOfWeekOf(date) - 2]}
                  <span className={`block text-xs font-medium ${isToday ? "text-brand-100" : "text-ink-500"}`}>{dayMonth(date)}</span>
                </div>
              );
            })}

            <div style={{ gridRow: 2, gridColumn: 1 }} className="border-b border-r border-canvas-200 bg-canvas-100 px-2 py-2 text-xs text-ink-500">
              <b className="block text-[12.5px] text-ink-700">Hạn chót</b>không gắn tiết
            </div>
            {days.map((date, index) => {
              const due = todos.filter((todo) => !todo.timetableEntryId && todo.dueDate === date);
              return (
                <div key={`due-${date}`} style={{ gridRow: 2, gridColumn: index + 2 }}
                  className={`flex min-h-10 flex-col gap-1 border-b border-r border-canvas-200 p-1.5 ${date === ui.today ? "bg-brand-50" : "bg-[#fffdf8]"}`}>
                  {due.map((todo) => (
                    <button key={todo.id} type="button" onClick={() => ui.openPeek(todo.id)} title={todo.title}
                      className={`flex w-full items-center gap-1 truncate rounded-md px-1.5 py-1 text-left text-[11.5px] font-semibold ${
                        todo.status === "done" ? "bg-ink-100 text-ink-500 line-through" : date < ui.today ? "bg-red-50 text-red-700" : "bg-gold-200 text-gold-900"}`}>
                      <Clock className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">{todo.title}</span>
                    </button>
                  ))}
                </div>
              );
            })}

            {layout.rows.map((item) => item.type === "session" ? (
              <div key={`s-${item.row}`} style={{ gridRow: item.row, gridColumn: "1 / -1" }}
                className="border-b border-canvas-200 bg-canvas-200 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-ink-500">
                {item.label}
              </div>
            ) : (
              <React.Fragment key={`p-${item.period.id}`}>
                <div style={{ gridRow: item.row, gridColumn: 1 }} className="border-b border-r border-canvas-200 bg-canvas-100 px-2 py-2 text-xs text-ink-500">
                  <b className="block text-[12.5px] text-ink-700">{item.period.label}</b>
                  <span className="tabular-nums">{item.period.startTime}–{item.period.endTime}</span>
                </div>
                {days.map((date, index) => (
                  <div key={`bg-${item.period.id}-${date}`} style={{ gridRow: item.row, gridColumn: index + 2 }}
                    className={`border-b border-r border-canvas-200 ${date === ui.today ? "bg-[rgba(238,242,254,0.45)]" : ""}`} />
                ))}
              </React.Fragment>
            ))}

            {week.sessions.map((session) => {
              const row = layout.rowOf.get(session.periodId);
              const column = days.indexOf(session.date);
              if (!row || column < 0) return null;
              const linked = todosOf(session);
              const open = linked.filter((todo) => todo.status !== "done").length;
              return (
                <button
                  key={session.key}
                  type="button"
                  style={{ gridRow: `${row} / span ${session.periodSpan}`, gridColumn: column + 2 }}
                  onClick={(event) => setPopover({ session, anchor: event.currentTarget })}
                  aria-label={`${session.title}${session.classLabel ? ` lớp ${session.classLabel}` : ""}, ${linked.length} việc`}
                  className={`relative z-10 m-1 flex flex-col items-start rounded-lg border px-2 pb-6 pt-1.5 text-left text-xs transition ${KIND_CELL[session.kind] ?? KIND_CELL.lesson}`}
                >
                  <b className="text-[12.5px]">{session.classLabel ? `${session.title} · ${session.classLabel}` : session.title}</b>
                  <span className="text-[11.5px] opacity-80">{session.room ? `P.${session.room}` : session.periodLabel}{session.periodSpan > 1 ? " · tiết đôi" : ""}</span>
                  {linked.length > 0 ? (
                    <span className={`absolute bottom-1 right-1 inline-flex items-center gap-1 rounded-md px-1.5 py-px text-[11px] font-bold ${open > 0 ? "bg-gold-500 text-gold-900" : "bg-jade-600 text-white"}`}>
                      {open > 0 ? <><ListChecks className="h-3 w-3" aria-hidden="true" />{open} việc</> : <><CheckCircle2 className="h-3 w-3" aria-hidden="true" />Xong</>}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {popover ? (
        <SessionPopover session={popover.session} todos={todosOf(popover.session)} anchor={popover.anchor} onClose={() => setPopover(null)} />
      ) : null}
    </div>
  );
}
