"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { TODO_PRIORITY_LABELS, type TeacherTodo } from "@soanday/domain";
import { Check, Clock, Flag, CalendarCheck, Users } from "../ui/icons.js";
import {
  DUE_TONE_CLASS, PRIORITY_FLAG_CLASS, dueDisplay, todoLinkText,
  type LinkableSession, type TodoEntryLabel,
} from "../../lib/todos/model.js";
import { useTodoActions, type TodoPatch } from "./use-todo-actions.js";
import { TodoPeek } from "./todo-peek.js";

interface ToastState { id: number; message: string; undo?: () => void; tone: "info" | "error" }

interface TodoUiValue {
  today: string;
  entries: Record<string, TodoEntryLabel>;
  sessions: LinkableSession[];
  openPeek: (id: string) => void;
  notify: (message: string, options?: { undo?: () => void; tone?: "info" | "error" }) => void;
  /** Tick xong / mở lại, kèm nút Hoàn tác. */
  toggleDone: (todo: TeacherTodo) => void;
  update: (id: string, patch: TodoPatch, successMessage?: string) => Promise<void>;
}

const TodoUiContext = createContext<TodoUiValue | null>(null);

export function useTodoUi(): TodoUiValue {
  const value = useContext(TodoUiContext);
  if (!value) throw new Error("useTodoUi must be used inside <TodoUiProvider>");
  return value;
}

/**
 * Khung dùng chung cho mọi nơi hiện việc cần làm: thông báo (có Hoàn tác) và
 * bảng chi tiết trượt ra. Bảng chi tiết đọc việc từ `todos` truyền vào, nên
 * luôn thấy bản mới nhất sau mỗi lần cache cập nhật.
 */
export function TodoUiProvider({
  today, todos, entries, sessions, classOptions = [], children,
}: {
  today: string;
  todos: TeacherTodo[];
  entries: Record<string, TodoEntryLabel>;
  sessions: LinkableSession[];
  classOptions?: string[];
  children: ReactNode;
}) {
  const actions = useTodoActions();
  const [peekId, setPeekId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback<TodoUiValue["notify"]>((message, options) => {
    if (timer.current) clearTimeout(timer.current);
    const next: ToastState = { id: Date.now(), message, undo: options?.undo, tone: options?.tone ?? "info" };
    setToast(next);
    timer.current = setTimeout(() => setToast((current) => (current?.id === next.id ? null : current)), options?.undo ? 5000 : 3200);
  }, []);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const update = useCallback<TodoUiValue["update"]>(async (id, patch, successMessage) => {
    try {
      await actions.update(id, patch);
      if (successMessage) notify(successMessage);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Chưa lưu được. Vui lòng thử lại.", { tone: "error" });
    }
  }, [actions, notify]);

  const toggleDone = useCallback<TodoUiValue["toggleDone"]>((todo) => {
    const previous = todo.status;
    const next = previous === "done" ? "todo" : "done";
    void actions.update(todo.id, { status: next }).then(
      () => notify(next === "done" ? `Đã xong “${todo.title}”` : "Đã mở lại việc", {
        undo: () => { void update(todo.id, { status: previous }); },
      }),
      (error: unknown) => notify(error instanceof Error ? error.message : "Chưa lưu được.", { tone: "error" }),
    );
  }, [actions, notify, update]);

  const value = useMemo<TodoUiValue>(() => ({
    today, entries, sessions, openPeek: setPeekId, notify, toggleDone, update,
  }), [today, entries, sessions, notify, toggleDone, update]);

  const peekTodo = peekId ? todos.find((todo) => todo.id === peekId) ?? null : null;

  return (
    <TodoUiContext.Provider value={value}>
      {children}
      {peekTodo ? (
        <TodoPeek
          todo={peekTodo}
          today={today}
          entries={entries}
          sessions={sessions}
          classOptions={classOptions}
          onClose={() => setPeekId(null)}
        />
      ) : null}
      {toast && typeof document !== "undefined" ? createPortal(
        <div
          role="status"
          className={`fixed bottom-5 left-1/2 z-[90] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-2.5 text-sm text-white shadow-soft ${toast.tone === "error" ? "bg-red-700" : "bg-ink-900"}`}
        >
          <span>{toast.message}</span>
          {toast.undo ? (
            <button
              type="button"
              className="font-semibold text-gold-400 hover:text-gold-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400"
              onClick={() => { toast.undo?.(); setToast(null); }}
            >
              Hoàn tác
            </button>
          ) : null}
        </div>,
        document.body,
      ) : null}
    </TodoUiContext.Provider>
  );
}

export function TodoCheckbox({ todo, onToggle, size = "md" }: { todo: TeacherTodo; onToggle: () => void; size?: "md" | "lg" }) {
  const done = todo.status === "done";
  const box = size === "lg" ? "h-5 w-5" : "h-[18px] w-[18px]";
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? `Mở lại: ${todo.title}` : `Đánh dấu xong: ${todo.title}`}
      onClick={(event) => { event.stopPropagation(); onToggle(); }}
      className={`mt-0.5 flex ${box} shrink-0 items-center justify-center rounded-[5px] border-[1.8px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
        done
          ? "border-jade-600 bg-jade-600 text-white"
          : todo.status === "doing"
            ? "border-brand-500 bg-brand-100 text-transparent hover:border-brand-600"
            : "border-ink-300 bg-white text-transparent hover:border-brand-500"
      }`}
    >
      <Check className="h-3 w-3" aria-hidden="true" />
    </button>
  );
}

export function DueChip({ todo, today }: { todo: TeacherTodo; today: string }) {
  const due = dueDisplay(todo, today);
  if (due.tone === "none") return null;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold ${DUE_TONE_CLASS[due.tone]}`}>
      <Clock className="h-3 w-3" aria-hidden="true" />
      {due.text}
    </span>
  );
}

export function SessionChip({ text, homeroom = false }: { text: string; homeroom?: boolean }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold ${homeroom ? "bg-emerald-50 text-emerald-700" : "bg-brand-50 text-brand-700"}`}>
      <CalendarCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{text}</span>
    </span>
  );
}

export function PriorityFlag({ todo }: { todo: TeacherTodo }) {
  return (
    <span className={`shrink-0 ${PRIORITY_FLAG_CLASS[todo.priority]}`} title={`Ưu tiên ${TODO_PRIORITY_LABELS[todo.priority].toLowerCase()}`}>
      <Flag className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only">Ưu tiên {TODO_PRIORITY_LABELS[todo.priority]}</span>
    </span>
  );
}

/** Dòng việc gọn: dùng trên dashboard, trong popover buổi dạy và thẻ tiết tiếp theo. */
export function TodoRow({ todo, showSession = true, compact = false }: { todo: TeacherTodo; showSession?: boolean; compact?: boolean }) {
  const ui = useTodoUi();
  const linkText = showSession ? todoLinkText(todo, ui.entries) : null;
  const entryKind = todo.timetableEntryId ? ui.entries[todo.timetableEntryId]?.kind : undefined;
  const done = todo.status === "done";
  return (
    <div className={`group flex items-start gap-2.5 rounded-lg ${compact ? "py-1" : "px-1.5 py-2 hover:bg-canvas-100"}`}>
      <TodoCheckbox todo={todo} onToggle={() => ui.toggleDone(todo)} />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => ui.openPeek(todo.id)}
          className={`block max-w-full text-left text-[13.5px] leading-snug hover:underline hover:decoration-ink-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${done ? "text-ink-500 line-through" : "font-semibold text-ink-900"}`}
        >
          {todo.title}
        </button>
        {!compact ? (
          <div className="mt-1 flex flex-wrap gap-1.5">
            <DueChip todo={todo} today={ui.today} />
            {linkText ? <SessionChip text={linkText} homeroom={entryKind === "homeroom"} /> : null}
            {!linkText && todo.classLabel ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-ink-100 px-1.5 py-0.5 text-[11.5px] font-semibold text-ink-700">
                <Users className="h-3 w-3" aria-hidden="true" />{todo.classLabel}
              </span>
            ) : null}
            {todo.subtasks.length > 0 ? (
              <span className="rounded-md bg-ink-100 px-1.5 py-0.5 text-[11.5px] font-semibold text-ink-700">
                {todo.subtasks.filter((item) => item.done).length}/{todo.subtasks.length}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      {!compact ? <PriorityFlag todo={todo} /> : null}
    </div>
  );
}
