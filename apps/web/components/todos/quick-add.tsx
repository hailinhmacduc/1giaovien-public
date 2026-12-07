"use client";

import React, { useId, useMemo, useRef, useState } from "react";
import { CalendarCheck, Plus, X } from "../ui/icons.js";
import { dayMonth, sessionChipText, shortDay, type LinkableSession } from "../../lib/todos/model.js";
import { useTodoActions } from "./use-todo-actions.js";
import { useTodoUi } from "./todo-ui.js";

/**
 * Ô thêm việc nhanh kiểu Notion: gõ tên rồi Enter. Gõ `@` để gắn việc vào một
 * buổi dạy sắp tới — hạn tự lấy theo giờ vào tiết, lớp tự lấy theo buổi.
 * Truyền `fixedSession` để ô luôn gắn đúng một buổi (popover của tiết).
 */
export function QuickAdd({
  inputId, placeholder = "Thêm việc… gõ @ để gắn vào tiết dạy", fixedSession = null, defaultDueDate = null, onCreated,
}: {
  inputId: string;
  placeholder?: string;
  fixedSession?: LinkableSession | null;
  defaultDueDate?: string | null;
  onCreated?: () => void;
}) {
  const ui = useTodoUi();
  const { create } = useTodoActions();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [picked, setPicked] = useState<LinkableSession | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [saving, setSaving] = useState(false);
  const session = fixedSession ?? picked;

  const mention = useMemo(() => {
    if (fixedSession) return null;
    const at = value.lastIndexOf("@");
    if (at < 0) return null;
    // "@" giữa một từ (email…) không mở menu.
    if (at > 0 && !/\s/.test(value.charAt(at - 1))) return null;
    return { at, query: value.slice(at + 1).trim().toLowerCase() };
  }, [value, fixedSession]);

  const options = useMemo(() => {
    if (!mention) return [];
    return ui.sessions
      .filter((item) => {
        if (!mention.query) return true;
        const haystack = `${item.title} ${item.classLabel ?? ""} ${shortDay(item.date)} ${dayMonth(item.date)}`.toLowerCase();
        return haystack.includes(mention.query);
      })
      .slice(0, 6);
  }, [mention, ui.sessions]);

  const menuOpen = mention !== null && options.length > 0;

  function choose(option: LinkableSession) {
    if (!mention) return;
    setPicked(option);
    setValue(value.slice(0, mention.at).trimEnd());
    setHighlight(0);
    inputRef.current?.focus();
  }

  async function submit() {
    const title = value.trim();
    if (!title || saving) return;
    setSaving(true);
    try {
      await create(session ? {
        title,
        timetableEntryId: session.entryId,
        occursOn: session.occursOn,
        dueDate: session.date,
        dueTime: session.startTime,
        classLabel: session.classLabel,
        category: session.kind === "homeroom" ? "homeroom" : "teaching",
      } : { title, dueDate: defaultDueDate });
      setValue("");
      if (!fixedSession) setPicked(null);
      ui.notify(`Đã thêm “${title}”`);
      onCreated?.();
    } catch (error) {
      ui.notify(error instanceof Error ? error.message : "Chưa thêm được việc.", { tone: "error" });
    } finally {
      setSaving(false);
      inputRef.current?.focus();
    }
  }

  return (
    <div className="relative">
      <div className="flex items-center gap-2 rounded-xl border border-dashed border-canvas-300 bg-canvas-100 px-2.5 py-1.5 focus-within:border-solid focus-within:border-brand-500 focus-within:bg-white">
        <Plus className="h-4 w-4 shrink-0 text-ink-500" aria-hidden="true" />
        {session ? (
          <span className="inline-flex max-w-[55%] shrink-0 items-center gap-1 truncate rounded-md bg-brand-50 px-1.5 py-0.5 text-[11.5px] font-semibold text-brand-700">
            <CalendarCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{sessionChipText({ title: session.title, classLabel: session.classLabel, date: session.date, startTime: session.startTime })}</span>
            {!fixedSession ? (
              <button type="button" aria-label="Bỏ gắn tiết dạy" onClick={() => setPicked(null)} className="ml-0.5 rounded hover:bg-brand-100">
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            ) : null}
          </span>
        ) : null}
        <input
          ref={inputRef}
          id={inputId}
          value={value}
          disabled={saving}
          onChange={(event) => { setValue(event.target.value); setHighlight(0); }}
          onKeyDown={(event) => {
            if (menuOpen && event.key === "ArrowDown") { event.preventDefault(); setHighlight((index) => (index + 1) % options.length); return; }
            if (menuOpen && event.key === "ArrowUp") { event.preventDefault(); setHighlight((index) => (index - 1 + options.length) % options.length); return; }
            if (event.key === "Enter") {
              event.preventDefault();
              const option = options[highlight];
              if (menuOpen && option) choose(option);
              else void submit();
            }
            if (event.key === "Escape" && mention) setValue(value.slice(0, mention.at).trimEnd());
          }}
          placeholder={placeholder}
          aria-label="Tên việc mới"
          aria-autocomplete="list"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? listId : undefined}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent py-1 text-[13.5px] text-ink-900 outline-none placeholder:text-ink-500"
        />
        <kbd className="hidden rounded border border-canvas-300 bg-white px-1.5 text-[11px] text-ink-500 sm:inline">Enter</kbd>
      </div>
      {menuOpen ? (
        <ul id={listId} role="listbox" aria-label="Gắn vào tiết dạy sắp tới" className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 rounded-xl border border-canvas-300 bg-white p-1.5 shadow-soft">
          <li className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-ink-500" aria-hidden="true">Gắn vào tiết dạy sắp tới</li>
          {options.map((option, index) => (
            <li key={option.key} role="option" aria-selected={index === highlight}>
              <button
                type="button"
                onMouseDown={(event) => { event.preventDefault(); choose(option); }}
                onMouseEnter={() => setHighlight(index)}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] ${index === highlight ? "bg-brand-50" : ""}`}
              >
                <CalendarCheck className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
                <span className="font-semibold text-ink-900">{option.classLabel ? `${option.title} · ${option.classLabel}` : option.title}</span>
                <span className="ml-auto whitespace-nowrap text-xs text-ink-500">{shortDay(option.date)} {dayMonth(option.date)} · {option.startTime}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
