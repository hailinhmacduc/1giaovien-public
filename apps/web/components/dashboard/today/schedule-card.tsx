"use client";

import Link from "next/link";
import React, { useState } from "react";
import type { TeacherTodo } from "@soanday/domain";
import { ArrowRight, CalendarCheck, Check, ListChecks, Plus } from "../../ui/icons.js";
import { SessionPopover } from "../../todos/session-popover.js";
import { useTodoUi } from "../../todos/todo-ui.js";
import { phasesFor, type DashboardSession, type DashboardTodayData } from "../../../lib/dashboard/today-model.js";
import { dayMonth } from "../../../lib/todos/model.js";

const WEEKDAY: Record<number, string> = { 1: "Thứ Hai", 2: "Thứ Ba", 3: "Thứ Tư", 4: "Thứ Năm", 5: "Thứ Sáu", 6: "Thứ Bảy", 0: "Chủ Nhật" };
const weekdayOf = (iso: string) => WEEKDAY[new Date(`${iso}T00:00:00Z`).getUTCDay()] ?? "";

/** Chấm trên dòng thời gian: màu theo loại buổi, đặc khi đã dạy, có quầng khi là tiết kế tiếp. */
const DOT_CLASS: Record<string, string> = {
  done: "border-jade-600 bg-jade-600",
  live: "border-brand-600 bg-brand-600 ring-4 ring-brand-100",
  next: "border-brand-600 bg-brand-600 ring-4 ring-brand-100",
  upcoming: "border-ink-300 bg-white",
};

export function ScheduleCard({ data, now, todos }: { data: DashboardTodayData; now: string; todos: TeacherTodo[] }) {
  const ui = useTodoUi();
  const [day, setDay] = useState<"today" | "tomorrow">("today");
  const [popover, setPopover] = useState<{ session: DashboardSession; anchor: HTMLElement } | null>(null);

  const sessions = day === "today" ? data.todaySessions : data.tomorrowSessions;
  const date = day === "today" ? data.today : (data.tomorrowSessions[0]?.date ?? "");
  const phases = day === "today" ? phasesFor(sessions, now) : new Map<string, string>();
  const teachingCount = sessions.filter((session) => session.kind !== "other").reduce((sum, session) => sum + session.periodSpan, 0);
  const nowIndex = day === "today" ? sessions.findIndex((session) => session.endTime > now) : -1;
  const todosOf = (session: DashboardSession) =>
    todos.filter((todo) => todo.timetableEntryId === session.entryId && todo.occursOn === session.occursOn);

  return (
    <section aria-label="Lịch dạy" className="rounded-2xl border border-soft bg-canvas-50 shadow-card">
      <div className="flex items-center gap-2.5 px-5 pb-2 pt-4">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><CalendarCheck className="h-4 w-4" aria-hidden="true" /></span>
        <h2 className="font-display text-base font-bold text-ink-900">Lịch dạy</h2>
        <div role="group" aria-label="Chọn ngày" className="ml-auto inline-flex rounded-lg bg-canvas-200 p-0.5">
          {(["today", "tomorrow"] as const).map((value) => (
            <button key={value} type="button" aria-pressed={day === value} onClick={() => { setDay(value); setPopover(null); }}
              className={`rounded-md px-2.5 py-1 text-[12.5px] font-semibold ${day === value ? "bg-white text-ink-900 shadow-sm" : "text-ink-700"}`}>
              {value === "today" ? "Hôm nay" : "Ngày mai"}
            </button>
          ))}
        </div>
      </div>

      <div className="px-5 pb-4">
        {data.timetableError ? (
          <p role="alert" className="py-6 text-center text-sm text-red-700">Không tải được thời khoá biểu. Vui lòng tải lại trang.</p>
        ) : !data.hasTimetable ? (
          <div className="rounded-xl bg-canvas-100 px-4 py-6 text-center">
            <p className="font-semibold text-ink-900">Thiết lập thời khoá biểu để 1giaovien hỗ trợ công việc hằng ngày</p>
            <p className="mt-1 text-sm text-ink-500">Tiết tiếp theo, việc của từng tiết và lịch tuần sẽ hiện ở đây.</p>
            <Link href="/thoi-khoa-bieu" className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700">
              <Plus className="h-4 w-4" aria-hidden="true" />Tạo thời khoá biểu
            </Link>
          </div>
        ) : sessions.length === 0 ? (
          <p className="rounded-xl bg-canvas-100 px-4 py-6 text-center text-sm text-ink-500">
            {day === "today" ? "Hôm nay không có tiết dạy." : "Ngày mai không có tiết dạy."}
          </p>
        ) : (
          <>
            <p className="mb-1 text-[12.5px] text-ink-500">{weekdayOf(date)} {dayMonth(date)} · {teachingCount} tiết dạy</p>
            <ol className="relative">
              {sessions.map((session, index) => {
                const phase = phases.get(session.key) ?? "upcoming";
                const linked = todosOf(session);
                const previous = sessions[index - 1];
                const showSessionBreak = previous && previous.sessionLabel !== session.sessionLabel;
                return (
                  <li key={session.key}>
                    {showSessionBreak ? (
                      <p className="pb-1 pl-[76px] pt-2 text-[11px] font-bold uppercase tracking-wider text-ink-500">Buổi {session.sessionLabel.toLowerCase()}</p>
                    ) : null}
                    {index === nowIndex && phase !== "live" ? (
                      <div className="my-0.5 grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2.5" aria-label={`Bây giờ ${now}`}>
                        <span className="text-right text-[11.5px] font-bold tabular-nums text-red-600">{now}</span>
                        <span className="relative h-0.5 rounded bg-red-600 before:absolute before:-top-1 before:left-1 before:h-2.5 before:w-2.5 before:rounded-full before:bg-red-600" />
                      </div>
                    ) : null}
                    <div className="grid grid-cols-[52px_16px_minmax(0,1fr)] gap-x-2.5">
                      <p className="pt-2.5 text-right text-[12.5px] font-semibold tabular-nums text-ink-700">
                        {session.startTime}<span className="block text-[11.5px] font-medium text-ink-500">{session.endTime}</span>
                      </p>
                      <div className="relative before:absolute before:bottom-0 before:left-[7px] before:top-0 before:w-0.5 before:bg-canvas-200">
                        <span className={`absolute left-[2px] top-3.5 h-3 w-3 rounded-full border-2 ${DOT_CLASS[phase]} ${phase === "upcoming" && session.kind === "homeroom" ? "border-jade-600" : ""} ${phase === "upcoming" && session.kind === "other" ? "border-gold-600" : ""}`} />
                      </div>
                      <div className={`group my-1 min-w-0 rounded-xl border px-3 py-2 ${phase === "next" || phase === "live" ? "border-brand-200 bg-brand-50" : "border-transparent"} ${phase === "done" ? "opacity-60" : ""}`}>
                        <div className="flex items-start gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-ink-900">{session.classLabel ? `${session.title} · ${session.classLabel}` : session.title}</p>
                            <p className="flex flex-wrap gap-x-2.5 text-[12.5px] text-ink-500">
                              <span>{session.periodLabel}</span>
                              {session.room ? <span>P.{session.room}</span> : null}
                              {session.moved ? <span className="font-semibold text-gold-800">Đã dời</span> : null}
                            </p>
                          </div>
                          <span className="ml-auto shrink-0">
                            {phase === "done" ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700"><Check className="h-3 w-3" aria-hidden="true" />Đã dạy</span>
                              : phase === "live" ? <span className="rounded-full bg-brand-600 px-2 py-0.5 text-xs font-semibold text-white">Đang dạy</span>
                              : phase === "next" ? <span className="rounded-full bg-brand-100 px-2 py-0.5 text-xs font-semibold text-brand-700">Tiếp theo</span>
                              : session.kind === "other" ? <span className="rounded-full bg-gold-200 px-2 py-0.5 text-xs font-semibold text-gold-900">Lịch khác</span>
                              : session.kind === "homeroom" ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Chủ nhiệm</span>
                              : null}
                          </span>
                        </div>
                        {linked.length > 0 ? (
                          <ul className="mt-1.5 flex flex-col gap-0.5">
                            {linked.map((todo) => (
                              <li key={todo.id} className="flex items-center gap-1.5 text-[12.5px]">
                                {todo.status === "done"
                                  ? <Check className="h-3.5 w-3.5 shrink-0 text-jade-600" aria-hidden="true" />
                                  : <ListChecks className="h-3.5 w-3.5 shrink-0 text-ink-500" aria-hidden="true" />}
                                <button type="button" onClick={() => ui.openPeek(todo.id)} className={`truncate text-left hover:underline ${todo.status === "done" ? "text-ink-500 line-through" : "text-ink-700"}`}>
                                  {todo.title}
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        <button
                          type="button"
                          onClick={(event) => setPopover({ session, anchor: event.currentTarget })}
                          className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-600 opacity-100 transition hover:text-brand-700 focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />{linked.length > 0 ? "Việc của tiết này" : "Thêm việc cho tiết này"}
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </>
        )}
        <div className="mt-2 flex items-center justify-between gap-3 border-t border-canvas-200 pt-3 text-[12.5px]">
          <span className="text-ink-500">{data.week.cancelled.length > 0 ? `Tuần này nghỉ ${data.week.cancelled.length} tiết` : "Gắn việc vào từng tiết để không quên chuẩn bị"}</span>
          <Link href="/thoi-khoa-bieu" className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-brand-600 hover:text-brand-700">
            Thời khoá biểu <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {popover ? (
        <SessionPopover
          session={popover.session}
          todos={todosOf(popover.session)}
          anchor={popover.anchor}
          onClose={() => setPopover(null)}
        />
      ) : null}
    </section>
  );
}
