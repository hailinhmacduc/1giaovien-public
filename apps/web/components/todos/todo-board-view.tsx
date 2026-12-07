"use client";

import React, { useState } from "react";
import { TODO_CATEGORY_LABELS, TODO_STATUS_LABELS, type TeacherTodo, type TodoStatus } from "@soanday/domain";
import { Plus } from "../ui/icons.js";
import { CATEGORY_PILL_CLASS, STATUS_PILL_CLASS, todoLinkText } from "../../lib/todos/model.js";
import { DueChip, PriorityFlag, SessionChip, useTodoUi } from "./todo-ui.js";

const COLUMNS: TodoStatus[] = ["todo", "doing", "done"];

/**
 * Bảng kéo thả theo trạng thái. Kéo thả chỉ là lối tắt cho chuột — đổi trạng
 * thái bằng bàn phím vẫn làm được trong bảng chi tiết (bấm tên việc).
 */
export function TodoBoardView({ todos }: { todos: TeacherTodo[] }) {
  const ui = useTodoUi();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<TodoStatus | null>(null);

  const ordered = (status: TodoStatus) => todos
    .filter((todo) => todo.status === status)
    .sort((left, right) => (left.dueDate ?? "9999").localeCompare(right.dueDate ?? "9999") || (left.dueTime ?? "99").localeCompare(right.dueTime ?? "99"));

  return (
    <div className="grid grid-flow-col auto-cols-[minmax(260px,1fr)] gap-4 overflow-x-auto pb-2">
      {COLUMNS.map((status) => {
        const items = ordered(status);
        return (
          <section
            key={status}
            aria-label={TODO_STATUS_LABELS[status]}
            onDragOver={(event) => { if (dragging) { event.preventDefault(); setOver(status); } }}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null); }}
            onDrop={(event) => {
              event.preventDefault();
              setOver(null);
              const id = event.dataTransfer.getData("text/plain");
              const todo = todos.find((item) => item.id === id);
              setDragging(null);
              if (todo && todo.status !== status) void ui.update(todo.id, { status }, `Đã chuyển sang “${TODO_STATUS_LABELS[status]}”`);
            }}
            className={`min-h-72 rounded-2xl p-2.5 transition ${over === status ? "bg-brand-50 outline-dashed outline-2 outline-brand-200" : "bg-canvas-200"}`}
          >
            <div className="flex items-center gap-2 px-1 pb-2.5">
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_PILL_CLASS[status]}`}>{TODO_STATUS_LABELS[status]}</span>
              <span className="text-sm font-semibold tabular-nums text-ink-500">{items.length}</span>
              {status !== "done" ? (
                <button type="button" aria-label="Thêm việc" onClick={() => document.getElementById("todo-page-quick-add")?.focus()} className="ml-auto rounded-md p-1 text-ink-500 hover:bg-white hover:text-ink-900">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <ul className="flex flex-col gap-2">
              {items.map((todo) => {
                const linkText = todoLinkText(todo, ui.entries);
                const done = todo.subtasks.filter((item) => item.done).length;
                return (
                  <li
                    key={todo.id}
                    draggable
                    onDragStart={(event) => { event.dataTransfer.setData("text/plain", todo.id); event.dataTransfer.effectAllowed = "move"; setDragging(todo.id); }}
                    onDragEnd={() => { setDragging(null); setOver(null); }}
                    className={`cursor-grab rounded-xl border border-soft bg-white p-3 shadow-card active:cursor-grabbing ${dragging === todo.id ? "opacity-50" : ""}`}
                  >
                    <button type="button" onClick={() => ui.openPeek(todo.id)}
                      className={`block text-left text-[13.5px] leading-snug hover:underline ${todo.status === "done" ? "text-ink-500 line-through" : "font-semibold text-ink-900"}`}>
                      {todo.title}
                    </button>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <DueChip todo={todo} today={ui.today} />
                      {linkText ? <SessionChip text={linkText} homeroom={todo.timetableEntryId ? ui.entries[todo.timetableEntryId]?.kind === "homeroom" : false} /> : null}
                      {!linkText && todo.classLabel ? <span className="rounded-md bg-ink-100 px-1.5 py-0.5 text-[11.5px] font-semibold text-ink-700">{todo.classLabel}</span> : null}
                    </div>
                    <div className="mt-2.5 flex items-center gap-2 text-xs text-ink-500">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${CATEGORY_PILL_CLASS[todo.category]}`}>{TODO_CATEGORY_LABELS[todo.category]}</span>
                      {todo.subtasks.length > 0 ? (
                        <>
                          <span className="h-1 flex-1 overflow-hidden rounded-full bg-canvas-200">
                            <span className="block h-full rounded-full bg-jade-600" style={{ width: `${(done / todo.subtasks.length) * 100}%` }} />
                          </span>
                          <span className="tabular-nums">{done}/{todo.subtasks.length}</span>
                        </>
                      ) : <span className="flex-1" />}
                      <PriorityFlag todo={todo} />
                    </div>
                  </li>
                );
              })}
              {items.length === 0 ? <li className="rounded-xl border border-dashed border-canvas-300 px-3 py-6 text-center text-xs text-ink-500">Kéo việc vào đây</li> : null}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
