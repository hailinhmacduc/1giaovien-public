"use client";

import Link from "next/link";
import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  TODO_CATEGORIES, TODO_CATEGORY_LABELS, TODO_PRIORITIES, TODO_PRIORITY_LABELS, summarizeTodos,
  type TeacherTodo, type TodoCategory, type TodoPriority,
} from "@soanday/domain";
import { CalendarCheck, CheckCircle2, Clock, LayoutGrid, ListChecks, Search, TriangleAlert } from "../ui/icons.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import type { TodosPayload } from "../../lib/todos/model.js";
import type { DashboardSession } from "../../lib/dashboard/today-model.js";
import { QuickAdd } from "./quick-add.js";
import { TodoUiProvider } from "./todo-ui.js";
import { TodoListView } from "./todo-list-view.js";
import { TodoBoardView } from "./todo-board-view.js";
import { TodoWeekView, type WeekPayload } from "./todo-week-view.js";

type View = "list" | "board" | "week";

async function fetchTodos(): Promise<TodosPayload> {
  const response = await fetch("/api/todos", { cache: "no-store" });
  if (!response.ok) throw new Error("todos_load_failed");
  return response.json() as Promise<TodosPayload>;
}

const SELECT = "rounded-lg border border-canvas-300 bg-white py-1.5 pl-2.5 pr-7 text-[13px] text-ink-700 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100";

export function TodoScreen({
  initial, upcomingSessions, classOptions, initialWeek,
}: {
  initial: TodosPayload;
  upcomingSessions: DashboardSession[];
  classOptions: string[];
  initialWeek: WeekPayload;
}) {
  const [view, setView] = useState<View>("list");
  const [classFilter, setClassFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<TodoCategory | "">("");
  const [priorityFilter, setPriorityFilter] = useState<TodoPriority | "">("");
  const [search, setSearch] = useState("");

  const query = useQuery({ queryKey: queryKeys.todos, queryFn: fetchTodos, initialData: initial, staleTime: 30_000 });
  const payload = query.data;
  const today = payload.today;

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return payload.todos.filter((todo: TeacherTodo) => {
      if (classFilter && todo.classLabel !== classFilter) return false;
      if (categoryFilter && todo.category !== categoryFilter) return false;
      if (priorityFilter && todo.priority !== priorityFilter) return false;
      if (needle && !`${todo.title} ${todo.notes ?? ""}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [payload.todos, classFilter, categoryFilter, priorityFilter, search]);

  const counts = summarizeTodos(payload.todos, today);
  const linkedOpen = payload.todos.filter((todo) => todo.timetableEntryId && todo.status !== "done").length;
  const doneTotal = payload.todos.filter((todo) => todo.status === "done").length;
  const filtering = Boolean(classFilter || categoryFilter || priorityFilter || search.trim());

  const tabs: Array<{ id: View; label: string; icon: React.ReactNode }> = [
    { id: "list", label: "Danh sách", icon: <ListChecks className="h-4 w-4" aria-hidden="true" /> },
    { id: "board", label: "Bảng", icon: <LayoutGrid className="h-4 w-4" aria-hidden="true" /> },
    { id: "week", label: "Theo thời khoá biểu", icon: <CalendarCheck className="h-4 w-4" aria-hidden="true" /> },
  ];

  return (
    <TodoUiProvider today={today} todos={payload.todos} entries={payload.entries} sessions={upcomingSessions} classOptions={classOptions}>
      <div className="flex flex-col gap-4">
        <header className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div>
            <h1 className="flex items-center gap-3 font-display text-[28px] font-extrabold tracking-tight text-ink-900">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white"><ListChecks className="h-5 w-5" aria-hidden="true" /></span>
              Việc cần làm
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-ink-500">
              Mọi việc của thầy cô ở một chỗ — gắn vào từng tiết dạy trong thời khoá biểu, theo lớp, có hạn chót và việc nhỏ.
            </p>
          </div>
          <Link href="/thoi-khoa-bieu" className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-canvas-300 bg-white px-3.5 py-2 text-sm font-semibold text-ink-700 hover:border-ink-300">
            <CalendarCheck className="h-4 w-4" aria-hidden="true" />Thời khoá biểu
          </Link>
        </header>

        <ul className="flex flex-wrap gap-2" aria-label="Tóm tắt">
          {[
            { label: "quá hạn", value: counts.overdue, icon: <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />, tone: "bg-red-50 text-red-700" },
            { label: "hôm nay", value: counts.today, icon: <Clock className="h-3.5 w-3.5" aria-hidden="true" />, tone: "bg-gold-200 text-gold-900" },
            { label: "sắp tới", value: counts.upcoming + counts.nodate, icon: <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />, tone: "bg-brand-50 text-brand-700" },
            { label: "việc gắn tiết dạy", value: linkedOpen, icon: <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />, tone: "bg-sky-50 text-sky-700" },
            { label: "đã xong (30 ngày)", value: doneTotal, icon: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />, tone: "bg-emerald-50 text-emerald-700" },
          ].map((item) => (
            <li key={item.label} className="inline-flex items-center gap-2 rounded-xl border border-soft bg-canvas-50 px-3 py-1.5 text-[13px] text-ink-700">
              <span className={`flex h-6 w-6 items-center justify-center rounded-md ${item.tone}`}>{item.icon}</span>
              <b className="font-display text-[17px] tabular-nums text-ink-900">{item.value}</b>{item.label}
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-canvas-300">
          <div role="tablist" aria-label="Kiểu xem" className="flex flex-wrap gap-1">
            {tabs.map((tab) => (
              <button key={tab.id} type="button" role="tab" aria-selected={view === tab.id} onClick={() => setView(tab.id)}
                className={`-mb-px inline-flex items-center gap-2 border-b-2 px-2.5 pb-2.5 pt-2 text-sm font-semibold transition ${view === tab.id ? "border-ink-900 text-ink-900" : "border-transparent text-ink-500 hover:text-ink-900"}`}>
                {tab.icon}{tab.label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2 pb-2">
            <label className="relative">
              <span className="sr-only">Tìm việc</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm việc…"
                className="w-40 rounded-lg border border-canvas-300 bg-white py-1.5 pl-8 pr-2 text-[13px] focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100" />
            </label>
            <label>
              <span className="sr-only">Lọc theo lớp</span>
              <select className={SELECT} value={classFilter} onChange={(event) => setClassFilter(event.target.value)}>
                <option value="">Lớp: tất cả</option>
                {classOptions.map((option) => <option key={option} value={option}>Lớp {option}</option>)}
              </select>
            </label>
            <label>
              <span className="sr-only">Lọc theo loại việc</span>
              <select className={SELECT} value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as TodoCategory | "")}>
                <option value="">Loại việc: tất cả</option>
                {TODO_CATEGORIES.map((category) => <option key={category} value={category}>{TODO_CATEGORY_LABELS[category]}</option>)}
              </select>
            </label>
            <label>
              <span className="sr-only">Lọc theo ưu tiên</span>
              <select className={SELECT} value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value as TodoPriority | "")}>
                <option value="">Ưu tiên: tất cả</option>
                {TODO_PRIORITIES.map((priority) => <option key={priority} value={priority}>{TODO_PRIORITY_LABELS[priority]}</option>)}
              </select>
            </label>
            {filtering ? (
              <button type="button" className="text-[13px] font-semibold text-brand-600 hover:text-brand-700"
                onClick={() => { setClassFilter(""); setCategoryFilter(""); setPriorityFilter(""); setSearch(""); }}>
                Bỏ lọc
              </button>
            ) : null}
          </div>
        </div>

        {view !== "week" ? (
          <div className="max-w-2xl">
            <QuickAdd inputId="todo-page-quick-add" placeholder="Việc mới… gõ @ để gắn vào tiết dạy trong thời khoá biểu" defaultDueDate={today} />
          </div>
        ) : null}

        {query.isError ? <p role="alert" className="text-sm text-red-700">Không làm mới được danh sách. Đang hiển thị dữ liệu lần tải trước.</p> : null}

        {view === "list" ? <TodoListView todos={filtered} filtering={filtering} /> : null}
        {view === "board" ? <TodoBoardView todos={filtered} /> : null}
        {view === "week" ? <TodoWeekView initialWeek={initialWeek} todos={filtered} /> : null}
      </div>
    </TodoUiProvider>
  );
}
