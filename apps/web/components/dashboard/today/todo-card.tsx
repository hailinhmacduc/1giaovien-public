"use client";

import Link from "next/link";
import React from "react";
import type { TeacherTodo } from "@soanday/domain";
import { ArrowRight, ListChecks, TriangleAlert } from "../../ui/icons.js";
import { QuickAdd } from "../../todos/quick-add.js";
import { TodoRow } from "../../todos/todo-ui.js";
import type { DashboardTodayData } from "../../../lib/dashboard/today-model.js";

export function TodoCard({ data, todos }: { data: DashboardTodayData; todos: TeacherTodo[] }) {
  const byId = new Map(todos.map((todo) => [todo.id, todo]));
  const top = data.topTodoIds.map((id) => byId.get(id)).filter((todo): todo is TeacherTodo => Boolean(todo));
  const overdue = top.filter((todo) => todo.dueDate !== null && todo.dueDate < data.today && todo.status !== "done");
  const rest = top.filter((todo) => !overdue.includes(todo));
  const remaining = data.todoCounts.overdue + data.todoCounts.today - top.filter((todo) => todo.status !== "done").length;

  return (
    <section aria-label="Việc cần làm" className="rounded-2xl border border-soft bg-canvas-50 shadow-card">
      <div className="flex items-center gap-2.5 px-5 pb-2 pt-4">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gold-200 text-gold-800"><ListChecks className="h-4 w-4" aria-hidden="true" /></span>
        <h2 className="font-display text-base font-bold text-ink-900">Việc cần làm</h2>
        {data.todoCounts.open > 0 ? <span className="rounded-full bg-canvas-200 px-2 py-0.5 text-xs font-semibold tabular-nums text-ink-700">{data.todoCounts.open}</span> : null}
        <Link href="/viec-can-lam" className="ml-auto inline-flex items-center gap-1 text-[13px] font-semibold text-brand-600 hover:text-brand-700">
          Tất cả <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
      <div className="px-5 pb-4">
        <QuickAdd inputId="dashboard-quick-add" defaultDueDate={data.today} />
        {data.todosError ? (
          <p role="alert" className="py-6 text-center text-sm text-red-700">Không tải được việc cần làm. Vui lòng tải lại trang.</p>
        ) : top.length === 0 ? (
          <div className="py-6 text-center">
            <p className="font-semibold text-ink-900">{data.todoCounts.open > 0 ? "Hôm nay không có việc đến hạn" : "Chưa có việc nào"}</p>
            <p className="mt-1 text-sm text-ink-500">
              {data.todoCounts.open > 0
                ? `Còn ${data.todoCounts.upcoming + data.todoCounts.nodate} việc cho những ngày tới.`
                : "Gõ tên việc ở ô trên rồi Enter. Gõ @ để gắn vào một tiết dạy."}
            </p>
          </div>
        ) : (
          <div className="mt-2">
            {overdue.length > 0 ? (
              <>
                <p className="flex items-center gap-1.5 px-1 pb-0.5 pt-2 text-[11.5px] font-bold uppercase tracking-wider text-red-600">
                  <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />Quá hạn · {data.todoCounts.overdue}
                </p>
                {overdue.map((todo) => <TodoRow key={todo.id} todo={todo} />)}
              </>
            ) : null}
            {rest.length > 0 ? (
              <>
                <p className="px-1 pb-0.5 pt-2 text-[11.5px] font-bold uppercase tracking-wider text-ink-500">Hôm nay · {data.todoCounts.today}</p>
                {rest.map((todo) => <TodoRow key={todo.id} todo={todo} />)}
              </>
            ) : null}
          </div>
        )}
        <div className="mt-2 flex items-center justify-between gap-3 border-t border-canvas-200 pt-3 text-[12.5px] text-ink-500">
          <span>
            {data.todoCounts.doneToday} việc đã xong hôm nay
            {remaining > 0 ? ` · còn ${remaining} việc nữa` : ""}
            {data.todoCounts.upcoming > 0 ? ` · ${data.todoCounts.upcoming} việc sắp tới` : ""}
          </span>
          <Link href="/viec-can-lam" className="whitespace-nowrap font-semibold text-brand-600 hover:text-brand-700">Xem tất cả</Link>
        </div>
      </div>
    </section>
  );
}
