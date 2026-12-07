"use client";

import Link from "next/link";
import React from "react";
import type { TeacherTodo } from "@soanday/domain";
import { CalendarCheck, Clock, ListChecks, Sparkles, Users } from "../../ui/icons.js";
import { DongSonDrum } from "../../ui/culture.js";
import { TodoRow } from "../../todos/todo-ui.js";
import {
  countdownLabel, minutesBetween, spotlightSession,
  type DashboardTodayData,
} from "../../../lib/dashboard/today-model.js";
import { dayMonth } from "../../../lib/todos/model.js";

export type Gender = "male" | "female" | "other" | null;

function honorificFor(gender: Gender): string {
  if (gender === "male") return "Thầy";
  if (gender === "female") return "Cô";
  return "Thầy/Cô";
}

function greetingFor(name: string, gender: Gender): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "bạn") return "Chào bạn";
  return `Chào ${honorificFor(gender)} ${trimmed}`;
}

const WEEKDAY: Record<number, string> = { 1: "Thứ Hai", 2: "Thứ Ba", 3: "Thứ Tư", 4: "Thứ Năm", 5: "Thứ Sáu", 6: "Thứ Bảy", 0: "Chủ Nhật" };

function dateLabel(iso: string): string {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return `${WEEKDAY[day] ?? ""}, ${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** Câu tóm tắt ngày — chỉ nêu những con số có thật, bỏ hẳn vế bằng 0. */
function summaryParts(data: DashboardTodayData, pronoun: string): React.ReactNode {
  const teaching = data.todaySessions.filter((session) => session.kind !== "other")
    .reduce((sum, session) => sum + session.periodSpan, 0);
  const parts: React.ReactNode[] = [];
  if (data.hasTimetable) parts.push(teaching > 0 ? <b className="text-white">{teaching} tiết dạy</b> : "không có tiết dạy");
  if (data.todoCounts.today > 0) parts.push(<b className="text-white">{data.todoCounts.today} việc đến hạn</b>);
  if (data.todoCounts.overdue > 0) parts.push(<b className="text-white">{data.todoCounts.overdue} việc quá hạn</b>);
  const absent = data.homeroom?.attendance ? data.homeroom.attendance.excusedAbsent + data.homeroom.attendance.unexcusedAbsent : 0;
  const sentences: React.ReactNode[] = [];
  if (parts.length > 0) {
    sentences.push(<React.Fragment key="a">Hôm nay {pronoun} có {parts.map((part, index) => (
      <React.Fragment key={index}>{index > 0 ? (index === parts.length - 1 ? " và " : ", ") : ""}{part}</React.Fragment>
    ))}.</React.Fragment>);
  } else {
    sentences.push(<React.Fragment key="a">Chúc {pronoun} một ngày dạy thật nhiều cảm hứng.</React.Fragment>);
  }
  if (data.homeroom && absent > 0) sentences.push(<React.Fragment key="b"> Lớp chủ nhiệm {data.homeroom.name} vắng <b className="text-white">{absent} em</b>.</React.Fragment>);
  return sentences;
}

export function TodayHero({
  greetingName, gender, data, now, todos,
}: {
  greetingName: string;
  gender: Gender;
  data: DashboardTodayData;
  now: string;
  todos: TeacherTodo[];
}) {
  const pronoun = gender === "male" ? "thầy" : gender === "female" ? "cô" : "thầy cô";
  const spotlight = spotlightSession(data, now);
  const session = spotlight?.session ?? null;
  const sessionTodos = session
    ? todos.filter((todo) => todo.timetableEntryId === session.entryId && todo.occursOn === session.occursOn)
    : [];
  const doneCount = sessionTodos.filter((todo) => todo.status === "done").length;

  return (
    <section aria-label="Hôm nay" className="relative grid gap-5 overflow-hidden rounded-2xl bg-hero-gradient px-6 py-6 text-white shadow-soft md:px-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)] lg:items-center">
      <DongSonDrum aria-hidden="true" className="pointer-events-none absolute -top-28 right-[18rem] hidden h-[22rem] w-[22rem] text-[rgba(255,226,150,0.12)] lg:block" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_120%_at_85%_-20%,rgba(242,197,104,0.18),transparent_55%)]" />

      <div className="relative">
        <p className="text-[12.5px] font-medium text-[rgba(214,226,255,0.95)]">
          {dateLabel(data.today)} · Tuần {data.weekNumber}
        </p>
        <h1 className="mt-1.5 font-display text-2xl font-extrabold tracking-tight md:text-[1.9rem]">
          {greetingFor(greetingName, gender)}!
        </h1>
        <p className="mt-2 max-w-xl text-sm text-[rgba(227,234,255,0.95)] md:text-[15px]">{summaryParts(data, pronoun)}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            href="/lessons/new"
            className="inline-flex items-center gap-2 rounded-xl bg-gold-gradient px-4 py-2.5 text-sm font-bold text-[#5a3208] shadow-[0_6px_18px_rgba(180,120,20,0.35)] ring-1 ring-white/30 transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />Tạo giáo án bằng AI
          </Link>
          <Link
            href="/viec-can-lam"
            className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <ListChecks className="h-4 w-4" aria-hidden="true" />Mở việc cần làm
          </Link>
        </div>
      </div>

      <article aria-label="Tiết tiếp theo" className="relative rounded-2xl bg-white p-4 text-ink-900 shadow-[0_12px_30px_rgba(6,20,70,0.3)]">
        {session ? (
          <>
            <div className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-brand-700">
              {spotlight?.phase === "live" ? "Đang dạy" : spotlight?.phase === "tomorrow" ? "Tiết đầu ngày mai" : "Tiết tiếp theo"}
              {spotlight?.phase !== "tomorrow" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-gold-200 px-2.5 py-0.5 text-xs normal-case tracking-normal text-gold-900">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gold-600 motion-reduce:animate-none" aria-hidden="true" />
                  {countdownLabel(minutesBetween(now, session.startTime))}
                </span>
              ) : <span className="text-xs normal-case tracking-normal text-ink-500">{dayMonth(session.date)}</span>}
            </div>
            <p className="mt-1.5 font-display text-[26px] font-extrabold tabular-nums tracking-tight">{session.startTime} – {session.endTime}</p>
            <p className="text-[15px] font-bold">{session.classLabel ? `${session.title} · ${session.classLabel}` : session.title}</p>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px] text-ink-500">
              <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" aria-hidden="true" />{session.periodLabel} {session.sessionLabel.toLowerCase()}</span>
              {session.room ? <span>P.{session.room}</span> : null}
              {session.moved ? <span className="font-semibold text-gold-800">Đã dời lịch</span> : null}
            </p>
            <div className="mt-3 border-t border-dashed border-canvas-300 pt-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-500">
                Việc của tiết này{sessionTodos.length > 0 ? ` · ${doneCount}/${sessionTodos.length} xong` : ""}
              </p>
              {sessionTodos.length > 0
                ? <div className="mt-1">{sessionTodos.slice(0, 3).map((todo) => <TodoRow key={todo.id} todo={todo} showSession={false} compact />)}</div>
                : <p className="mt-1 text-[13px] text-ink-500">Chưa có việc nào cho tiết này.</p>}
            </div>
            <div className="mt-3 flex gap-2">
              <Link href="/thoi-khoa-bieu" className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-canvas-300 px-3 py-1.5 text-[12.5px] font-semibold text-ink-700 hover:border-ink-300">
                <CalendarCheck className="h-4 w-4" aria-hidden="true" />Thời khoá biểu
              </Link>
              <Link href="/lessons/new" className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-brand-700">
                <Sparkles className="h-4 w-4" aria-hidden="true" />Soạn giáo án
              </Link>
            </div>
          </>
        ) : (
          <div className="py-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-700">Lịch dạy</p>
            <p className="mt-2 font-display text-lg font-bold">
              {data.hasTimetable ? "Hôm nay và ngày mai không còn tiết dạy" : "Chưa có thời khoá biểu"}
            </p>
            <p className="mt-1 text-sm text-ink-500">
              {data.hasTimetable
                ? "Tận dụng thời gian để hoàn thành việc cần làm."
                : "Nhập lịch dạy để 1giaovien nhắc tiết tiếp theo và gắn việc vào từng tiết."}
            </p>
            <Link href="/thoi-khoa-bieu" className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-[13px] font-semibold text-white hover:bg-brand-700">
              <CalendarCheck className="h-4 w-4" aria-hidden="true" />{data.hasTimetable ? "Mở thời khoá biểu" : "Tạo thời khoá biểu"}
            </Link>
          </div>
        )}
        {data.homeroom && session?.classLabel === data.homeroom.name ? (
          <p className="mt-2 inline-flex items-center gap-1 text-xs text-ink-500"><Users className="h-3.5 w-3.5" aria-hidden="true" />Lớp chủ nhiệm · sĩ số {data.homeroom.studentCount}</p>
        ) : null}
      </article>
    </section>
  );
}
