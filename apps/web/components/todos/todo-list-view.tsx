"use client";

import React, { useState } from "react";
import {
  TODO_BUCKET_LABELS, TODO_BUCKET_ORDER, TODO_CATEGORY_LABELS, TODO_PRIORITY_LABELS, TODO_STATUS_LABELS, todoBucket,
  type TeacherTodo, type TodoBucket,
} from "@soanday/domain";
import { CalendarCheck, ChevronDown, ChevronRight, Clock, Flag, ListChecks, Maximize2, Plus, Tag, TriangleAlert, Users } from "../ui/icons.js";
import { CATEGORY_PILL_CLASS, PRIORITY_PILL_CLASS, STATUS_PILL_CLASS, todoLinkText } from "../../lib/todos/model.js";
import { DueChip, SessionChip, TodoCheckbox, useTodoUi } from "./todo-ui.js";

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;

function sortWithinBucket(left: TeacherTodo, right: TeacherTodo): number {
  return (left.dueDate ?? "9999").localeCompare(right.dueDate ?? "9999")
    || (left.dueTime ?? "99:99").localeCompare(right.dueTime ?? "99:99")
    || PRIORITY_RANK[left.priority] - PRIORITY_RANK[right.priority]
    || left.createdAt.localeCompare(right.createdAt);
}

/** Bảng dữ liệu kiểu Notion, nhóm theo hạn; nhóm "Đã xong" gập sẵn. */
export function TodoListView({ todos, filtering }: { todos: TeacherTodo[]; filtering: boolean }) {
  const ui = useTodoUi();
  const [collapsed, setCollapsed] = useState<Set<TodoBucket>>(() => new Set<TodoBucket>(["done"]));

  const groups = TODO_BUCKET_ORDER
    .map((bucket) => ({ bucket, items: todos.filter((todo) => todoBucket(todo, ui.today) === bucket).sort(sortWithinBucket) }))
    .filter((group) => group.items.length > 0);

  if (groups.length === 0) {
    return (
      <div className="rounded-2xl border border-soft bg-canvas-50 px-6 py-12 text-center shadow-card">
        <ListChecks className="mx-auto h-8 w-8 text-ink-300" aria-hidden="true" />
        <p className="mt-3 font-semibold text-ink-900">{filtering ? "Không có việc nào khớp bộ lọc" : "Chưa có việc nào"}</p>
        <p className="mt-1 text-sm text-ink-500">{filtering ? "Thử bỏ bớt điều kiện lọc." : "Gõ tên việc ở ô phía trên rồi Enter. Gõ @ để gắn vào một tiết dạy."}</p>
      </div>
    );
  }

  const toggleGroup = (bucket: TodoBucket) => setCollapsed((current) => {
    const next = new Set(current);
    if (next.has(bucket)) next.delete(bucket); else next.add(bucket);
    return next;
  });

  return (
    <div className="overflow-x-auto rounded-2xl border border-soft bg-canvas-50 shadow-card">
      <table className="w-full min-w-[960px] border-collapse text-[13px]">
        <thead>
          <tr className="whitespace-nowrap border-b border-canvas-200 text-left text-xs font-semibold text-ink-500">
            <th scope="col" className="w-[36%] px-3 py-2.5"><span className="inline-flex items-center gap-1.5"><Tag className="h-3.5 w-3.5" aria-hidden="true" />Tên việc</span></th>
            <th scope="col" className="px-3 py-2.5"><span className="inline-flex items-center gap-1.5"><ListChecks className="h-3.5 w-3.5" aria-hidden="true" />Trạng thái</span></th>
            <th scope="col" className="px-3 py-2.5"><span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" aria-hidden="true" />Hạn</span></th>
            <th scope="col" className="px-3 py-2.5"><span className="inline-flex items-center gap-1.5"><CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />Tiết dạy liên kết</span></th>
            <th scope="col" className="px-3 py-2.5"><span className="inline-flex items-center gap-1.5"><Users className="h-3.5 w-3.5" aria-hidden="true" />Lớp</span></th>
            <th scope="col" className="px-3 py-2.5"><span className="inline-flex items-center gap-1.5"><Flag className="h-3.5 w-3.5" aria-hidden="true" />Ưu tiên</span></th>
            <th scope="col" className="px-3 py-2.5">Loại</th>
          </tr>
        </thead>
        {groups.map((group) => {
          const isCollapsed = collapsed.has(group.bucket);
          return (
            <tbody key={group.bucket}>
              <tr className="border-b border-canvas-200 bg-canvas-100">
                <td colSpan={7} className="px-3 py-2">
                  <button type="button" aria-expanded={!isCollapsed} onClick={() => toggleGroup(group.bucket)}
                    className={`inline-flex items-center gap-1.5 text-[12.5px] font-bold ${group.bucket === "overdue" ? "text-red-600" : "text-ink-900"}`}>
                    {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
                    {group.bucket === "overdue" ? <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                    {TODO_BUCKET_LABELS[group.bucket]}
                    <span className="font-semibold tabular-nums text-ink-500">{group.items.length}</span>
                  </button>
                </td>
              </tr>
              {isCollapsed ? null : group.items.map((todo) => {
                const linkText = todoLinkText(todo, ui.entries);
                const kind = todo.timetableEntryId ? ui.entries[todo.timetableEntryId]?.kind : undefined;
                const done = todo.status === "done";
                return (
                  <tr key={todo.id} className="group border-b border-canvas-200 hover:bg-[#fdfbf6]">
                    <td className="px-3 py-2">
                      <div className="flex min-w-[260px] items-center gap-2.5">
                        <TodoCheckbox todo={todo} onToggle={() => ui.toggleDone(todo)} />
                        <button type="button" onClick={() => ui.openPeek(todo.id)}
                          className={`text-left hover:underline hover:decoration-ink-300 ${done ? "text-ink-500 line-through" : "font-semibold text-ink-900"}`}>
                          {todo.title}
                        </button>
                        {todo.subtasks.length > 0 ? (
                          <span className="text-xs tabular-nums text-ink-500">{todo.subtasks.filter((item) => item.done).length}/{todo.subtasks.length}</span>
                        ) : null}
                        <button type="button" onClick={() => ui.openPeek(todo.id)}
                          className="ml-auto inline-flex items-center gap-1 rounded-md border border-canvas-300 bg-white px-1.5 py-0.5 text-[11.5px] font-semibold text-ink-700 opacity-0 transition focus:opacity-100 group-hover:opacity-100">
                          <Maximize2 className="h-3 w-3" aria-hidden="true" />Mở
                        </button>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <label className="sr-only" htmlFor={`status-${todo.id}`}>Trạng thái</label>
                      <select id={`status-${todo.id}`} value={todo.status}
                        onChange={(event) => void ui.update(todo.id, { status: event.target.value as TeacherTodo["status"] })}
                        className={`cursor-pointer appearance-none rounded-full border-0 px-2.5 py-0.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-brand-500 ${STATUS_PILL_CLASS[todo.status]}`}>
                        {(["todo", "doing", "done"] as const).map((status) => <option key={status} value={status}>{TODO_STATUS_LABELS[status]}</option>)}
                      </select>
                    </td>
                    <td className="px-3 py-2">{todo.dueDate ? <DueChip todo={todo} today={ui.today} /> : <span className="text-ink-500">—</span>}</td>
                    <td className="max-w-[240px] px-3 py-2">{linkText ? <SessionChip text={linkText} homeroom={kind === "homeroom"} /> : <span className="text-ink-500">—</span>}</td>
                    <td className="px-3 py-2">{todo.classLabel ? <span className="rounded-md bg-ink-100 px-1.5 py-0.5 text-xs font-semibold text-ink-700">{todo.classLabel}</span> : <span className="text-ink-500">—</span>}</td>
                    <td className="px-3 py-2">
                      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${PRIORITY_PILL_CLASS[todo.priority]}`}>
                        <Flag className="h-3 w-3" aria-hidden="true" />{TODO_PRIORITY_LABELS[todo.priority]}
                      </span>
                    </td>
                    <td className="px-3 py-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${CATEGORY_PILL_CLASS[todo.category]}`}>{TODO_CATEGORY_LABELS[todo.category]}</span></td>
                  </tr>
                );
              })}
              {!isCollapsed && group.bucket !== "done" ? (
                <tr className="border-b border-canvas-200">
                  <td colSpan={7} className="px-3 py-1.5">
                    <button type="button" onClick={() => document.getElementById("todo-page-quick-add")?.focus()}
                      className="inline-flex items-center gap-1.5 text-[13px] text-ink-500 hover:text-ink-900">
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />Mới
                    </button>
                  </td>
                </tr>
              ) : null}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
