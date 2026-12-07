"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LessonPlanCustomV1, LessonPlanV1, LessonPlanV2 } from "@soanday/ai-contracts";

/** A path into a lesson content tree, e.g. `["activities", 0, "teacherActions"]`. */
export type BlockPath = ReadonlyArray<string | number>;

/**
 * Autosaved content can be either schema version. Schema-specific canvas
 * components supply only their approved editable paths to `setBlock`.
 */
export type LessonContent = LessonPlanV1 | LessonPlanV2 | LessonPlanCustomV1;

/**
 * Vietnamese status text shown by the editor's save indicator. "Đã lưu" and
 * "Đang lưu…" are asserted verbatim by the Task 17 E2E suite — do not
 * reword them.
 */
export type AutosaveStatus = "" | "Đang lưu…" | "Đã lưu" | "Xung đột" | "Lỗi lưu";

export interface UseLessonAutosaveParams<T extends LessonContent = LessonContent> {
  lessonPlanId: string;
  initial: T;
  initialRevision: number;
}

export interface UseLessonAutosaveResult<T extends LessonContent = LessonContent> {
  content: T;
  /** Immutably updates `content` at `path` and schedules a debounced autosave. */
  setBlock: (path: BlockPath, value: unknown) => void;
  status: AutosaveStatus;
  /** True once a 409 (stale `expectedRevision`) has been observed. Autosave stops until reload. */
  conflict: boolean;
  /** The latest server-confirmed working-content revision. */
  revision: number;
  /** True when local edits have not yet been confirmed by a successful PATCH. */
  hasPendingChanges: boolean;
}

const DEBOUNCE_MS = 800;

/**
 * Returns a shallow-cloned-along-the-path copy of `target` with `value` set
 * at `path`. Only the objects/arrays on the path are cloned — everything
 * else is shared by reference, so this is cheap even for a large lesson plan.
 */
function setIn(target: unknown, path: BlockPath, value: unknown): unknown {
  if (path.length === 0) return value;
  const key = path[0] as string | number;
  const rest = path.slice(1);

  if (typeof key === "number") {
    const next = Array.isArray(target) ? target.slice() : [];
    next[key] = setIn(next[key], rest, value);
    return next;
  }

  const next: Record<string, unknown> =
    target && typeof target === "object" && !Array.isArray(target) ? { ...(target as Record<string, unknown>) } : {};
  next[key] = setIn(next[key], rest, value);
  return next;
}

/**
 * Debounced autosave for the lesson editor. `setBlock` updates `content` in
 * memory immediately (so the field reflects the keystroke right away) and
 * coalesces a burst of edits into a single `PATCH /api/lesson-plans/[id]`
 * fired ~800ms after the last edit.
 *
 * Saves are strictly serialized: at most one PATCH is ever in flight. A
 * debounce that fires while an earlier save is still on the wire would send
 * the same, already-superseded `expectedRevision` and come back 409 — the
 * editor would then show "Giáo án đã được cập nhật ở nơi khác" even though
 * the teacher is the only person editing. Instead the work is queued and
 * re-run the moment the in-flight save returns the confirmed revision.
 *
 * On 200, the tracked revision advances so the next save's
 * `expectedRevision` is correct. On 409 (someone/something else genuinely
 * moved the revision — another tab, or an AI rewrite), `conflict` is set and
 * no further saves are attempted — silently retrying would risk overwriting
 * the newer content, so the editor is expected to show a reload banner
 * instead.
 */
export function useLessonAutosave<T extends LessonContent>({
  lessonPlanId,
  initial,
  initialRevision,
}: UseLessonAutosaveParams<T>): UseLessonAutosaveResult<T> {
  const [content, setContent] = useState<T>(initial);
  const [status, setStatus] = useState<AutosaveStatus>("");
  const [conflict, setConflict] = useState(false);
  const [revision, setRevision] = useState(initialRevision);
  const [hasPendingChanges, setHasPendingChanges] = useState(false);

  // Refs mirror the latest values for use inside the debounce timer / async
  // save without pulling them into effect/callback dependency arrays (which
  // would otherwise re-create the timer on every keystroke).
  const contentRef = useRef(content);
  contentRef.current = content;
  const revisionRef = useRef(initialRevision);
  const changeVersionRef = useRef(0);
  const conflictRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mountedRef = useRef(true);
  // `savingRef` is the in-flight lock; `pendingRef` records that more edits
  // arrived while it was held, so exactly one follow-up save runs afterwards.
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  // Lets the in-flight save re-enter itself for the queued follow-up without
  // making `save` depend on its own identity.
  const saveRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const save = useCallback(async () => {
    if (conflictRef.current || !mountedRef.current) return;

    // A PATCH is already on the wire. Starting a second one now would reuse
    // the revision the first is about to consume, so the server would answer
    // 409 and the editor would stop saving mid-sentence. Queue instead.
    if (savingRef.current) {
      pendingRef.current = true;
      return;
    }
    savingRef.current = true;

    const expectedRevision = revisionRef.current;
    const payload = contentRef.current;
    const savedChangeVersion = changeVersionRef.current;
    setStatus("Đang lưu…");

    try {
      const response = await fetch(`/api/lesson-plans/${lessonPlanId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision, content: payload }),
      });

      if (!mountedRef.current) return;

      if (response.status === 409) {
        conflictRef.current = true;
        pendingRef.current = false;
        setConflict(true);
        setStatus("Xung đột");
        return;
      }

      if (!response.ok) {
        setStatus("Lỗi lưu");
        return;
      }

      const body = (await response.json()) as { revision: number };
      revisionRef.current = body.revision;
      if (mountedRef.current) {
        setRevision(body.revision);
        if (changeVersionRef.current === savedChangeVersion) setHasPendingChanges(false);
        setStatus("Đã lưu");
      }
    } catch {
      if (mountedRef.current) setStatus("Lỗi lưu");
    } finally {
      savingRef.current = false;
      // Edits that arrived mid-flight now save against the revision the
      // server just confirmed, with the latest content read from `contentRef`.
      if (pendingRef.current && !conflictRef.current && mountedRef.current) {
        pendingRef.current = false;
        void saveRef.current();
      }
    }
  }, [lessonPlanId]);
  saveRef.current = save;

  const setBlock = useCallback(
    (path: BlockPath, value: unknown) => {
      setContent((prev) => setIn(prev, path, value) as T);
      changeVersionRef.current += 1;
      setHasPendingChanges(true);

      // Once a conflict is observed, edits still update local state above
      // (so the field keeps reflecting keystrokes) but no further save is
      // scheduled — never overwrite the newer server-side content.
      if (conflictRef.current) return;

      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = undefined;
        void save();
      }, DEBOUNCE_MS);
    },
    [save],
  );

  return { content, setBlock, status, conflict, revision, hasPendingChanges };
}
