"use client";

import React from "react";
import { ageLabel } from "../../lib/preschool/workspace.js";
import type { PreschoolPlan } from "../../lib/preschool/plans.js";
import { eventTypeLabel, type PreschoolCalendarEvent } from "../../lib/preschool/events.js";
import { CalendarBlank, ChevronLeft, ChevronRight, Clock3, PlusCircle } from "../ui/icons.js";

export type PreschoolCalendarMode = "day" | "week" | "month";

const DAY_NAMES = ["Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy", "Chủ nhật"] as const;
const SHORT_DAY_NAMES = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] as const;

function parseIso(value: string) {
  return new Date(`${value}T12:00:00Z`);
}

function iso(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function addCalendarDays(value: string, amount: number) {
  const date = parseIso(value);
  date.setUTCDate(date.getUTCDate() + amount);
  return iso(date);
}

function weekStart(value: string) {
  const date = parseIso(value);
  const day = date.getUTCDay() || 7;
  return addCalendarDays(value, 1 - day);
}

function monthStart(value: string) {
  return `${value.slice(0, 7)}-01`;
}

function monthEnd(value: string) {
  const date = parseIso(monthStart(value));
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return iso(date);
}

export function calendarRange(mode: PreschoolCalendarMode, cursor: string) {
  if (mode === "day") return { from: cursor, to: cursor };
  if (mode === "week") {
    const from = weekStart(cursor);
    return { from, to: addCalendarDays(from, 6) };
  }
  const from = weekStart(monthStart(cursor));
  const last = monthEnd(cursor);
  const lastDay = parseIso(last).getUTCDay() || 7;
  return { from, to: addCalendarDays(last, 7 - lastDay) };
}

function dates(from: string, to: string) {
  const result: string[] = [];
  for (let current = from; current <= to; current = addCalendarDays(current, 1)) result.push(current);
  return result;
}

function shortDate(value: string) {
  return `${value.slice(8, 10)}/${value.slice(5, 7)}`;
}

function fullDate(value: string) {
  return `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;
}

function dayName(value: string) {
  const index = (parseIso(value).getUTCDay() + 6) % 7;
  return DAY_NAMES[index] ?? "";
}

function kindLabel(kind: PreschoolPlan["kind"]) {
  if (kind === "theme") return "Chủ đề";
  if (kind === "week") return "Tuần";
  if (kind === "day") return "Ngày";
  return "Hoạt động";
}

function PlanCard({ plan, onOpen, compact = false }: { plan: PreschoolPlan; onOpen: (plan: PreschoolPlan) => void; compact?: boolean }) {
  return (
    <button type="button" className={`ps-calendar-card ps-calendar-plan domain-${plan.content.domain}${compact ? " compact" : ""}`} aria-label={`Mở giáo án ${plan.title}`} onClick={() => onOpen(plan)}>
      <strong>{plan.title}</strong>
      {!compact ? <small><Clock3 size={13} /> {plan.scheduledTime ?? "Chưa đặt giờ"} · {ageLabel(plan.ageGroup)}</small> : null}
      {!compact ? <span>Giáo án{plan.kind !== "activity" ? ` · ${kindLabel(plan.kind)}` : ""}</span> : null}
    </button>
  );
}

function EventCard({ event, onOpen, compact = false }: { event: PreschoolCalendarEvent; onOpen: (event: PreschoolCalendarEvent) => void; compact?: boolean }) {
  return <button type="button" className={`ps-calendar-card ps-calendar-event color-${event.color}${compact ? " compact" : ""}`} aria-label={`Mở sự kiện ${event.title}`} onClick={() => onOpen(event)}>
    <strong>{event.title}</strong>
    {!compact ? <small><Clock3 size={13} /> {event.startTime ?? "Cả ngày"}{event.location ? ` · ${event.location}` : ""}</small> : null}
    {!compact ? <span>{eventTypeLabel(event.type)}</span> : null}
  </button>;
}

function plansFor(plans: PreschoolPlan[], date: string, part?: "morning" | "afternoon" | "unscheduled") {
  return plans.filter((plan) => {
    if (plan.scheduledDate !== date) return false;
    if (!part) return true;
    if (!plan.scheduledTime) return part === "unscheduled";
    return part === (plan.scheduledTime < "12:00" ? "morning" : "afternoon");
  });
}

function eventsFor(events: PreschoolCalendarEvent[], date: string, part?: "morning" | "afternoon" | "unscheduled") {
  return events.filter((event) => {
    if (event.eventDate !== date) return false;
    if (!part) return true;
    if (!event.startTime) return part === "unscheduled";
    return part === (event.startTime < "12:00" ? "morning" : "afternoon");
  });
}

function moveCursor(mode: PreschoolCalendarMode, cursor: string, direction: -1 | 1) {
  if (mode === "day") return addCalendarDays(cursor, direction);
  if (mode === "week") return addCalendarDays(cursor, direction * 7);
  const date = parseIso(monthStart(cursor));
  date.setUTCMonth(date.getUTCMonth() + direction);
  return iso(date);
}

export function PreschoolCalendar({ plans, events, today, cursor, mode, onModeChange, onCursorChange, onOpenPlan, onOpenEvent, onCreateEvent }: {
  plans: PreschoolPlan[];
  events: PreschoolCalendarEvent[];
  today: string;
  cursor: string;
  mode: PreschoolCalendarMode;
  onModeChange: (mode: PreschoolCalendarMode) => void;
  onCursorChange: (date: string) => void;
  onOpenPlan: (plan: PreschoolPlan) => void;
  onOpenEvent: (event: PreschoolCalendarEvent) => void;
  onCreateEvent: (date: string, time: string | null) => void;
}) {
  const range = calendarRange(mode, cursor);
  const visibleDates = dates(range.from, range.to);
  const label = mode === "day"
    ? `${dayName(cursor)}, ${fullDate(cursor)}`
    : mode === "week"
      ? `${shortDate(range.from)} – ${fullDate(range.to)}`
      : `Tháng ${Number(cursor.slice(5, 7))}/${cursor.slice(0, 4)}`;

  return (
    <div className="ps-calendar">
      <div className="ps-calendar-toolbar">
        <div className="ps-calendar-nav">
          <button type="button" className="ps-secondary" onClick={() => onCursorChange(today)}>Hôm nay</button>
          <button type="button" className="ps-icon-button" aria-label="Khoảng trước" onClick={() => onCursorChange(moveCursor(mode, cursor, -1))}><ChevronLeft /></button>
          <button type="button" className="ps-icon-button" aria-label="Khoảng sau" onClick={() => onCursorChange(moveCursor(mode, cursor, 1))}><ChevronRight /></button>
          <strong><CalendarBlank size={18} /> {label}</strong>
        </div>
        <div className="ps-calendar-modes" aria-label="Chế độ xem lịch">
          {(["day", "week", "month"] as const).map((value) => (
            <button key={value} type="button" aria-pressed={mode === value} onClick={() => onModeChange(value)}>
              {value === "day" ? "Ngày" : value === "week" ? "Tuần" : "Tháng"}
            </button>
          ))}
        </div>
      </div>

      {mode === "week" ? (
        <div className="ps-calendar-scroll">
          <div className="ps-calendar-week-grid">
            <div className="ps-calendar-corner" />
            {visibleDates.map((date, index) => <div key={date} className={`ps-calendar-day-head${date === today ? " today" : ""}`}><span>{DAY_NAMES[index]}</span><strong>{shortDate(date)}</strong></div>)}
            {(["morning", "afternoon", "unscheduled"] as const).map((part) => (
              <React.Fragment key={part}>
                <div className="ps-calendar-part">{part === "morning" ? "Buổi sáng" : part === "afternoon" ? "Buổi chiều" : "Chưa đặt giờ"}</div>
                {visibleDates.map((date) => {
                  const planEntries = plansFor(plans, date, part);
                  const eventEntries = eventsFor(events, date, part);
                  const defaultTime = part === "morning" ? "08:00" : part === "afternoon" ? "14:00" : null;
                  return <div key={`${part}-${date}`} className={`ps-calendar-slot${date === today ? " today" : ""}`}>
                    {eventEntries.map((event) => <EventCard key={event.id} event={event} onOpen={onOpenEvent} />)}
                    {planEntries.map((plan) => <PlanCard key={plan.id} plan={plan} onOpen={onOpenPlan} />)}
                    <button type="button" className="ps-calendar-add" aria-label={`Thêm sự kiện ${part === "morning" ? "buổi sáng" : part === "afternoon" ? "buổi chiều" : "chưa đặt giờ"} ${dayName(date)} ${shortDate(date)}`} onClick={() => onCreateEvent(date, defaultTime)}><PlusCircle size={15} /> Thêm sự kiện</button>
                  </div>;
                })}
              </React.Fragment>
            ))}
          </div>
        </div>
      ) : mode === "day" ? (
        <div className="ps-calendar-day-view">
          {(["morning", "afternoon", "unscheduled"] as const).map((part) => <section key={part}>
            <div><h3>{part === "morning" ? "Buổi sáng" : part === "afternoon" ? "Buổi chiều" : "Chưa đặt giờ"}</h3><button type="button" onClick={() => onCreateEvent(cursor, part === "morning" ? "08:00" : part === "afternoon" ? "14:00" : null)}><PlusCircle size={16} /> Thêm sự kiện</button></div>
            {eventsFor(events, cursor, part).map((event) => <EventCard key={event.id} event={event} onOpen={onOpenEvent} />)}
            {plansFor(plans, cursor, part).map((plan) => <PlanCard key={plan.id} plan={plan} onOpen={onOpenPlan} />)}
            {!plansFor(plans, cursor, part).length && !eventsFor(events, cursor, part).length ? <p>Chưa có sự kiện hoặc giáo án.</p> : null}
          </section>)}
        </div>
      ) : (
        <div className="ps-calendar-month-grid">
          {SHORT_DAY_NAMES.map((name) => <strong className="ps-calendar-month-head" key={name}>{name}</strong>)}
          {visibleDates.map((date) => {
            const planEntries = plansFor(plans, date);
            const eventEntries = eventsFor(events, date);
            const entryCount = planEntries.length + eventEntries.length;
            return <div key={date} className={`ps-calendar-month-day${date.slice(0, 7) !== cursor.slice(0, 7) ? " outside" : ""}${date === today ? " today" : ""}`}>
              <button type="button" className="ps-calendar-month-date" aria-label={`Xem ${dayName(date)} ${fullDate(date)}`} onClick={() => { onCursorChange(date); onModeChange("day"); }}>{Number(date.slice(8, 10))}</button>
              {eventEntries.slice(0, 3).map((event) => <EventCard key={event.id} event={event} onOpen={onOpenEvent} compact />)}
              {planEntries.slice(0, Math.max(0, 3 - eventEntries.length)).map((plan) => <PlanCard key={plan.id} plan={plan} onOpen={onOpenPlan} compact />)}
              {entryCount > 3 ? <button type="button" className="ps-calendar-more" onClick={() => { onCursorChange(date); onModeChange("day"); }}>+{entryCount - 3} mục</button> : null}
              {!entryCount ? <button type="button" className="ps-calendar-month-add" aria-label={`Thêm sự kiện ${dayName(date)} ${shortDate(date)}`} onClick={() => onCreateEvent(date, "08:00")}><PlusCircle size={14} /></button> : null}
            </div>;
          })}
        </div>
      )}
    </div>
  );
}
