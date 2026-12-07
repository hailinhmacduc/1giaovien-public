"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TeacherTodo } from "@soanday/domain";
import { X } from "../ui/icons.js";
import { dayMonth, shortDay, type LinkableSession } from "../../lib/todos/model.js";
import { QuickAdd } from "./quick-add.js";
import { TodoRow } from "./todo-ui.js";

const WIDTH = 340;

/**
 * Popover "Việc của tiết này": danh sách việc đã gắn một buổi dạy + ô thêm
 * việc luôn gắn đúng buổi đó. Neo theo phần tử được bấm, tự lật lên trên khi
 * sát đáy màn hình.
 */
export function SessionPopover({
  session, todos, anchor, onClose,
}: {
  session: LinkableSession;
  todos: TeacherTodo[];
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const height = ref.current?.offsetHeight ?? 240;
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - Math.min(WIDTH, window.innerWidth - 16) - 8);
      const below = rect.bottom + 6;
      const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 6) : below;
      setPosition({ top, left });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [anchor, todos.length]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || anchor.contains(target)) return;
      // Bấm vào bảng chi tiết / thông báo mở từ trong popover thì giữ popover.
      if ((target as HTMLElement).closest?.("[role=dialog],[role=status]")) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [anchor, onClose]);

  const title = session.classLabel ? `${session.title} · ${session.classLabel}` : session.title;
  const node = (
    <div
      ref={ref}
      role="region"
      aria-label={`Việc của tiết ${title}`}
      style={{ top: position?.top ?? -9999, left: position?.left ?? -9999, width: `min(${WIDTH}px, calc(100vw - 16px))` }}
      className="fixed z-[70] rounded-2xl border border-canvas-300 bg-white p-3 shadow-soft"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0">
          <p className="font-display text-[15px] font-bold text-ink-900">{title}</p>
          <p className="text-xs text-ink-500">
            {shortDay(session.date)} {dayMonth(session.date)} · {session.startTime}–{session.endTime} · {session.periodLabel} {session.sessionLabel.toLowerCase()}
            {session.room ? ` · P.${session.room}` : ""}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Đóng" className="ml-auto rounded-lg p-1 text-ink-500 hover:bg-canvas-100">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <p className="mt-3 text-[11px] font-bold uppercase tracking-wider text-ink-500">Việc của tiết này · {todos.length}</p>
      <div className="mt-1 max-h-60 overflow-y-auto">
        {todos.length === 0
          ? <p className="py-2 text-sm text-ink-500">Chưa có việc nào.</p>
          : todos.map((todo) => <TodoRow key={todo.id} todo={todo} showSession={false} />)}
      </div>
      <div className="mt-2">
        <QuickAdd inputId={`quick-add-${session.key}`} fixedSession={session} placeholder="Thêm việc cho tiết này…" />
      </div>
    </div>
  );
  return typeof document === "undefined" ? node : createPortal(node, document.body);
}
