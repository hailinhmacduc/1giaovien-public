"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  TODO_CATEGORIES, TODO_CATEGORY_LABELS, TODO_PRIORITIES, TODO_PRIORITY_LABELS, TODO_STATUSES, TODO_STATUS_LABELS,
  type TeacherTodo, type TodoSubtask,
} from "@soanday/domain";
import { CalendarCheck, Clock, Flag, Plus, Tag, Trash2, Users, X, ListChecks, NotebookPen } from "../ui/icons.js";
import {
  CATEGORY_PILL_CLASS, PRIORITY_PILL_CLASS, STATUS_PILL_CLASS, dayMonth, sessionChipText, shortDay,
  type LinkableSession, type TodoEntryLabel,
} from "../../lib/todos/model.js";
import { useTodoActions } from "./use-todo-actions.js";
import { TodoCheckbox, useTodoUi } from "./todo-ui.js";

const PROPERTY_LABEL = "flex items-center gap-2 py-2 text-[13px] text-ink-500";
const PROPERTY_VALUE = "flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg px-1.5 py-1 text-[13px] hover:bg-canvas-100";
const FIELD = "rounded-lg border border-canvas-300 bg-white px-2 py-1 text-[13px] text-ink-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100";

function newSubtaskId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 12) : `s${Date.now()}`;
}

/**
 * Bảng chi tiết trượt từ phải, như "peek" của Notion: sửa tại chỗ, lưu ngay.
 *
 * Portal ra `document.body`: `.page-transition` để lại `transform` trên khung
 * trang, biến nó thành containing block và làm `position: fixed` bên trong gãy.
 */
export function TodoPeek({
  todo, today, entries, sessions, classOptions, onClose,
}: {
  todo: TeacherTodo;
  today: string;
  entries: Record<string, TodoEntryLabel>;
  sessions: LinkableSession[];
  classOptions: string[];
  onClose: () => void;
}) {
  const ui = useTodoUi();
  const { remove } = useTodoActions();
  const panelRef = useRef<HTMLElement>(null);
  const [title, setTitle] = useState(todo.title);
  const [notes, setNotes] = useState(todo.notes ?? "");
  const [classLabel, setClassLabel] = useState(todo.classLabel ?? "");
  const [newSubtask, setNewSubtask] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Việc khác được mở, hoặc máy chủ trả bản mới: đồng bộ lại ô đang sửa.
  useEffect(() => { setTitle(todo.title); }, [todo.id, todo.title]);
  useEffect(() => { setNotes(todo.notes ?? ""); }, [todo.id, todo.notes]);
  useEffect(() => { setClassLabel(todo.classLabel ?? ""); }, [todo.id, todo.classLabel]);
  useEffect(() => { setConfirmingDelete(false); }, [todo.id]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); previous?.focus?.(); };
  }, [onClose]);

  const save = (patch: Parameters<typeof ui.update>[1]) => { void ui.update(todo.id, patch); };

  const saveTitle = () => {
    const trimmed = title.trim();
    if (!trimmed) { setTitle(todo.title); return; }
    if (trimmed !== todo.title) save({ title: trimmed });
  };

  const setSubtasks = (next: TodoSubtask[]) => save({ subtasks: next });

  const linkedEntry = todo.timetableEntryId ? entries[todo.timetableEntryId] : undefined;
  const linkedKey = todo.timetableEntryId && todo.occursOn ? `${todo.timetableEntryId}|${todo.occursOn}` : "";
  const doneSubtasks = todo.subtasks.filter((item) => item.done).length;

  const panel = (
    <div className="fixed inset-0 z-[80]">
      <div className="absolute inset-0 bg-[rgba(30,22,10,0.28)]" onClick={onClose} aria-hidden="true" />
      <aside
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`Chi tiết việc: ${todo.title}`}
        className="absolute bottom-0 right-0 top-0 flex w-full max-w-[480px] flex-col bg-white shadow-soft outline-none"
      >
        <div className="flex items-center gap-2 border-b border-canvas-200 px-4 py-2.5 text-[12.5px] text-ink-500">
          <button type="button" onClick={onClose} aria-label="Đóng" className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <span>Việc cần làm</span>
          <span className="flex-1" />
          {confirmingDelete ? (
            <span className="flex items-center gap-2">
              <span className="text-red-700">Xoá hẳn việc này?</span>
              <button type="button" className="rounded-lg bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700" onClick={() => {
                const snapshot = todo.title;
                onClose();
                void remove(todo.id).then(
                  () => ui.notify(`Đã xoá “${snapshot}”`),
                  (error: unknown) => ui.notify(error instanceof Error ? error.message : "Chưa xoá được.", { tone: "error" }),
                );
              }}>Xoá</button>
              <button type="button" className="rounded-lg px-2 py-1 font-semibold text-ink-700 hover:bg-canvas-100" onClick={() => setConfirmingDelete(false)}>Huỷ</button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmingDelete(true)} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-semibold text-ink-700 hover:bg-red-50 hover:text-red-700">
              <Trash2 className="h-4 w-4" aria-hidden="true" />Xoá
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-6 pb-8 pt-5">
          <div className="flex items-start gap-3">
            <div className="pt-2"><TodoCheckbox todo={todo} onToggle={() => ui.toggleDone(todo)} size="lg" /></div>
            <label className="sr-only" htmlFor="todo-peek-title">Tên việc</label>
            <textarea
              id="todo-peek-title"
              value={title}
              rows={1}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={saveTitle}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); (event.target as HTMLTextAreaElement).blur(); } }}
              className={`w-full resize-none bg-transparent font-display text-[22px] font-bold leading-tight text-ink-900 outline-none [field-sizing:content] ${todo.status === "done" ? "text-ink-500 line-through" : ""}`}
            />
          </div>

          <dl className="mt-4 grid grid-cols-[124px_minmax(0,1fr)] gap-x-2">
            <dt className={PROPERTY_LABEL}><ListChecks className="h-4 w-4" aria-hidden="true" />Trạng thái</dt>
            <dd className={PROPERTY_VALUE}>
              {TODO_STATUSES.map((status) => (
                <button key={status} type="button" aria-pressed={todo.status === status} onClick={() => save({ status })}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition ${todo.status === status ? STATUS_PILL_CLASS[status] : "bg-white text-ink-500 ring-1 ring-canvas-300 hover:text-ink-900"}`}>
                  {TODO_STATUS_LABELS[status]}
                </button>
              ))}
            </dd>

            <dt className={PROPERTY_LABEL}><Clock className="h-4 w-4" aria-hidden="true" />Hạn</dt>
            <dd className={PROPERTY_VALUE}>
              <label className="sr-only" htmlFor="todo-peek-due-date">Ngày hạn</label>
              <input id="todo-peek-due-date" type="date" className={FIELD} value={todo.dueDate ?? ""}
                onChange={(event) => save({ dueDate: event.target.value || null })} />
              <label className="sr-only" htmlFor="todo-peek-due-time">Giờ hạn</label>
              <input id="todo-peek-due-time" type="time" className={FIELD} value={todo.dueTime ?? ""} disabled={!todo.dueDate}
                onChange={(event) => save({ dueTime: event.target.value || null })} />
              {todo.dueDate === today ? <span className="text-xs font-semibold text-gold-800">Hôm nay</span> : null}
            </dd>

            <dt className={PROPERTY_LABEL}><Flag className="h-4 w-4" aria-hidden="true" />Ưu tiên</dt>
            <dd className={PROPERTY_VALUE}>
              {TODO_PRIORITIES.map((priority) => (
                <button key={priority} type="button" aria-pressed={todo.priority === priority} onClick={() => save({ priority })}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition ${todo.priority === priority ? PRIORITY_PILL_CLASS[priority] : "bg-white text-ink-500 ring-1 ring-canvas-300 hover:text-ink-900"}`}>
                  {TODO_PRIORITY_LABELS[priority]}
                </button>
              ))}
            </dd>

            <dt className={PROPERTY_LABEL}><CalendarCheck className="h-4 w-4" aria-hidden="true" />Tiết dạy</dt>
            <dd className={PROPERTY_VALUE}>
              {linkedEntry && todo.occursOn ? (
                <div className="w-full rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-2">
                  <p className="font-semibold text-brand-800">{linkedEntry.classLabel ? `${linkedEntry.title} · ${linkedEntry.classLabel}` : linkedEntry.title}</p>
                  <p className="text-xs text-ink-700">
                    {shortDay(todo.occursOn)} {dayMonth(todo.occursOn)}
                    {linkedEntry.startTime ? ` · ${linkedEntry.startTime}` : ""}
                    {linkedEntry.periodLabel ? ` · ${linkedEntry.periodLabel}` : ""}
                    {linkedEntry.room ? ` · P.${linkedEntry.room}` : ""}
                  </p>
                </div>
              ) : null}
              <label className="sr-only" htmlFor="todo-peek-session">Gắn vào tiết dạy</label>
              <select
                id="todo-peek-session"
                className={`${FIELD} max-w-full`}
                value={sessions.some((item) => item.key === linkedKey) ? linkedKey : ""}
                onChange={(event) => {
                  const choice = sessions.find((item) => item.key === event.target.value);
                  // Ô trống chỉ là nhãn; bỏ gắn đi bằng nút "Bỏ gắn" cho rõ ý.
                  if (!choice) return;
                  save({
                    timetableEntryId: choice.entryId, occursOn: choice.occursOn,
                    dueDate: choice.date, dueTime: choice.startTime,
                    classLabel: choice.classLabel ?? todo.classLabel,
                  });
                }}
              >
                <option value="">{todo.timetableEntryId ? "Đổi sang tiết khác…" : "Chọn tiết dạy sắp tới…"}</option>
                {sessions.map((item) => (
                  <option key={item.key} value={item.key}>
                    {sessionChipText({ title: item.title, classLabel: item.classLabel, date: item.date, startTime: item.startTime })}
                  </option>
                ))}
              </select>
              {todo.timetableEntryId ? (
                <button type="button" className="text-xs font-semibold text-ink-500 hover:text-red-700" onClick={() => save({ timetableEntryId: null })}>
                  Bỏ gắn
                </button>
              ) : null}
            </dd>

            <dt className={PROPERTY_LABEL}><Users className="h-4 w-4" aria-hidden="true" />Lớp</dt>
            <dd className={PROPERTY_VALUE}>
              <label className="sr-only" htmlFor="todo-peek-class">Lớp</label>
              <input id="todo-peek-class" list="todo-peek-class-options" className={`${FIELD} w-32`} value={classLabel} maxLength={60}
                placeholder="VD: 6A1"
                onChange={(event) => setClassLabel(event.target.value)}
                onBlur={() => { if (classLabel.trim() !== (todo.classLabel ?? "")) save({ classLabel: classLabel.trim() || null }); }} />
              <datalist id="todo-peek-class-options">
                {classOptions.map((option) => <option key={option} value={option} />)}
              </datalist>
            </dd>

            <dt className={PROPERTY_LABEL}><Tag className="h-4 w-4" aria-hidden="true" />Loại việc</dt>
            <dd className={PROPERTY_VALUE}>
              {TODO_CATEGORIES.map((category) => (
                <button key={category} type="button" aria-pressed={todo.category === category} onClick={() => save({ category })}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition ${todo.category === category ? CATEGORY_PILL_CLASS[category] : "bg-white text-ink-500 ring-1 ring-canvas-300 hover:text-ink-900"}`}>
                  {TODO_CATEGORY_LABELS[category]}
                </button>
              ))}
            </dd>
          </dl>

          <h3 className="mt-6 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-500">
            Việc nhỏ
            {todo.subtasks.length > 0 ? (
              <>
                <span className="tabular-nums">{doneSubtasks}/{todo.subtasks.length}</span>
                <span className="h-1 w-24 overflow-hidden rounded-full bg-canvas-200">
                  <span className="block h-full rounded-full bg-jade-600" style={{ width: `${(doneSubtasks / todo.subtasks.length) * 100}%` }} />
                </span>
              </>
            ) : null}
          </h3>
          <ul className="mt-2 flex flex-col">
            {todo.subtasks.map((item) => (
              <li key={item.id} className="group flex items-center gap-2.5 py-1">
                <button
                  type="button" role="checkbox" aria-checked={item.done} aria-label={`Xong: ${item.title}`}
                  onClick={() => setSubtasks(todo.subtasks.map((sub) => (sub.id === item.id ? { ...sub, done: !sub.done } : sub)))}
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border-[1.8px] ${item.done ? "border-jade-600 bg-jade-600" : "border-ink-300 bg-white hover:border-brand-500"}`}
                >
                  {item.done ? <span className="block h-1.5 w-1.5 rounded-sm bg-white" /> : null}
                </button>
                <span className={`flex-1 text-[13.5px] ${item.done ? "text-ink-500 line-through" : "text-ink-900"}`}>{item.title}</span>
                <button type="button" aria-label={`Xoá việc nhỏ: ${item.title}`} onClick={() => setSubtasks(todo.subtasks.filter((sub) => sub.id !== item.id))}
                  className="rounded p-1 text-ink-300 opacity-0 hover:text-red-600 focus:opacity-100 group-hover:opacity-100">
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          <form
            className="mt-1 flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const text = newSubtask.trim();
              if (!text || todo.subtasks.length >= 30) return;
              setSubtasks([...todo.subtasks, { id: newSubtaskId(), title: text, done: false }]);
              setNewSubtask("");
            }}
          >
            <Plus className="h-4 w-4 text-ink-500" aria-hidden="true" />
            <label className="sr-only" htmlFor="todo-peek-subtask">Thêm việc nhỏ</label>
            <input id="todo-peek-subtask" value={newSubtask} onChange={(event) => setNewSubtask(event.target.value)} maxLength={200}
              placeholder="Thêm việc nhỏ rồi Enter" className="flex-1 bg-transparent py-1 text-[13.5px] outline-none placeholder:text-ink-500" />
          </form>

          <h3 className="mt-6 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-500">
            <NotebookPen className="h-4 w-4" aria-hidden="true" />Ghi chú
          </h3>
          <label className="sr-only" htmlFor="todo-peek-notes">Ghi chú</label>
          <textarea
            id="todo-peek-notes"
            value={notes}
            maxLength={4000}
            onChange={(event) => setNotes(event.target.value)}
            onBlur={() => { if (notes !== (todo.notes ?? "")) save({ notes: notes.trim() ? notes : null }); }}
            placeholder="Viết ghi chú, dán link tài liệu…"
            rows={4}
            className="mt-2 w-full rounded-xl border border-canvas-300 bg-canvas-100 px-3 py-2 text-[13.5px] text-ink-900 outline-none focus:border-brand-500 focus:bg-white"
          />

          <p className="mt-5 text-xs text-ink-500">
            Tạo lúc {new Date(todo.createdAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" })}
            {todo.completedAt ? ` · Hoàn thành ${new Date(todo.completedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" })}` : ""}
          </p>
        </div>
      </aside>
    </div>
  );

  return typeof document === "undefined" ? panel : createPortal(panel, document.body);
}
