import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  MAX_TODO_NOTES, MAX_TODO_SUBTASKS, MAX_TODO_TITLE, TODO_CATEGORIES, TODO_PRIORITIES, TODO_STATUSES,
  coveredPeriods, normalizeSubtasks, occurrenceMatchesEntry, periodRangeLabel,
  type TeacherTodo, type TodoCategory, type TodoPriority, type TodoStatus, type TodoSubtask,
} from "@soanday/domain";
import { ISO_DATE_SCHEMA } from "../timetable/http.js";
import { loadEntry } from "../timetable/queries.js";
import { toEntry, toPeriod } from "../timetable/serialize.js";
import type { TodoEntryLabel } from "./model.js";

/**
 * Việc cần làm — điểm giao duy nhất giữa cột snake_case của `teacher_todos`
 * và kiểu camelCase của miền. Mọi truy vấn chạy bằng client theo phiên, nên
 * RLS (owner_user_id = auth.uid()) mới là nguồn quyền; `.eq("owner_user_id")`
 * chỉ để truy vấn dùng đúng index.
 */

type Row = Record<string, unknown>;

const TIME_SCHEMA = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "invalid_time");

const SUBTASKS_SCHEMA = z.array(z.object({
  id: z.string().max(64).nullish(),
  title: z.string().max(MAX_TODO_TITLE),
  done: z.boolean().nullish(),
})).max(MAX_TODO_SUBTASKS * 2);

export const TODO_CREATE_SCHEMA = z.object({
  title: z.string().trim().min(1).max(MAX_TODO_TITLE),
  notes: z.string().max(MAX_TODO_NOTES).nullish(),
  status: z.enum(TODO_STATUSES).default("todo"),
  priority: z.enum(TODO_PRIORITIES).default("medium"),
  category: z.enum(TODO_CATEGORIES).default("other"),
  dueDate: ISO_DATE_SCHEMA.nullish(),
  dueTime: TIME_SCHEMA.nullish(),
  classLabel: z.string().trim().max(60).nullish(),
  timetableEntryId: z.string().uuid().nullish(),
  occursOn: ISO_DATE_SCHEMA.nullish(),
  subtasks: SUBTASKS_SCHEMA.optional(),
}).strict();

export const TODO_PATCH_SCHEMA = z.object({
  // Khai lại, KHÔNG dùng TODO_CREATE_SCHEMA.partial(): partial() giữ nguyên
  // `.default()` nên một PATCH chỉ đổi tên sẽ âm thầm reset trạng thái về "todo".
  title: z.string().trim().min(1).max(MAX_TODO_TITLE).optional(),
  notes: z.string().max(MAX_TODO_NOTES).nullish(),
  status: z.enum(TODO_STATUSES).optional(),
  priority: z.enum(TODO_PRIORITIES).optional(),
  category: z.enum(TODO_CATEGORIES).optional(),
  dueDate: ISO_DATE_SCHEMA.nullish(),
  dueTime: TIME_SCHEMA.nullish(),
  classLabel: z.string().trim().max(60).nullish(),
  timetableEntryId: z.string().uuid().nullish(),
  occursOn: ISO_DATE_SCHEMA.nullish(),
  subtasks: SUBTASKS_SCHEMA.optional(),
}).strict();

export type TodoCreateInput = z.infer<typeof TODO_CREATE_SCHEMA>;
export type TodoPatchInput = z.infer<typeof TODO_PATCH_SCHEMA>;

export type TodoInputErrorCode =
  | "occurrence_mismatch" | "occurrence_required" | "due_time_requires_date"
  | "entry_not_found" | "not_found" | "empty_patch";

/** Lỗi có mã ổn định để route dịch thành HTTP, không lộ chi tiết Postgres. */
export class TodoInputError extends Error {
  constructor(readonly code: TodoInputErrorCode) {
    super(code);
  }
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const nullableStr = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

function toSubtasks(value: unknown): TodoSubtask[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Record<string, unknown>;
    if (typeof raw.title !== "string") return [];
    return [{ id: str(raw.id), title: raw.title, done: raw.done === true }];
  });
}

export function toTodo(row: Row): TeacherTodo {
  return {
    id: str(row.id),
    title: str(row.title),
    notes: nullableStr(row.notes),
    status: str(row.status) as TodoStatus,
    priority: str(row.priority) as TodoPriority,
    category: str(row.category) as TodoCategory,
    dueDate: nullableStr(row.due_date),
    // Postgres `time` trả về "08:45:00".
    dueTime: nullableStr(row.due_time)?.slice(0, 5) ?? null,
    classLabel: nullableStr(row.class_label),
    timetableEntryId: nullableStr(row.timetable_entry_id),
    occursOn: nullableStr(row.occurs_on),
    subtasks: toSubtasks(row.subtasks),
    completedAt: nullableStr(row.completed_at),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

const DONE_RETENTION_DAYS = 30;

/** Mọi việc chưa xong + việc đã xong trong 30 ngày gần nhất. */
export async function listTodos(db: SupabaseClient, userId: string, now: Date = new Date()): Promise<TeacherTodo[]> {
  const since = new Date(now.getTime() - DONE_RETENTION_DAYS * 86_400_000).toISOString();
  const result = await db
    .from("teacher_todos").select("*")
    .eq("owner_user_id", userId)
    .or(`status.neq.done,completed_at.gte.${since}`)
    .order("due_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true })
    .limit(500);
  if (result.error) throw result.error;
  return (result.data ?? []).map((row) => toTodo(row as Row));
}

/**
 * Buổi dạy phải là của chính giáo viên và ngày phải là một buổi thật của mẫu
 * lặp. Trigger ở DB chặn chủ sở hữu chéo; bước này trả về lỗi dễ hiểu và chặn
 * cả trường hợp ngày lệch thứ — thứ DB không biết.
 */
async function assertOccurrence(db: SupabaseClient, userId: string, entryId: string, occursOn: string): Promise<void> {
  const entry = await loadEntry(db, userId, entryId);
  if (!entry) throw new TodoInputError("entry_not_found");
  if (!occurrenceMatchesEntry(entry, occursOn)) throw new TodoInputError("occurrence_mismatch");
}

function toColumns(input: TodoPatchInput): Row {
  const columns: Row = {};
  if (input.title !== undefined) columns.title = input.title;
  if (input.notes !== undefined) columns.notes = input.notes?.trim() ? input.notes : null;
  if (input.status !== undefined) columns.status = input.status;
  if (input.priority !== undefined) columns.priority = input.priority;
  if (input.category !== undefined) columns.category = input.category;
  if (input.dueDate !== undefined) columns.due_date = input.dueDate ?? null;
  if (input.dueTime !== undefined) columns.due_time = input.dueTime ?? null;
  if (input.classLabel !== undefined) columns.class_label = input.classLabel?.trim() ? input.classLabel.trim() : null;
  if (input.timetableEntryId !== undefined) columns.timetable_entry_id = input.timetableEntryId ?? null;
  if (input.occursOn !== undefined) columns.occurs_on = input.occursOn ?? null;
  if (input.subtasks !== undefined) columns.subtasks = normalizeSubtasks(input.subtasks);
  return columns;
}

export async function createTodo(db: SupabaseClient, userId: string, input: TodoCreateInput): Promise<TeacherTodo> {
  if (input.dueTime && !input.dueDate) throw new TodoInputError("due_time_requires_date");
  if (input.timetableEntryId) {
    if (!input.occursOn) throw new TodoInputError("occurrence_required");
    await assertOccurrence(db, userId, input.timetableEntryId, input.occursOn);
  }
  const columns = toColumns({
    ...input,
    // Không gắn buổi thì occurs_on vô nghĩa — đừng lưu một ngày mồ côi.
    occursOn: input.timetableEntryId ? input.occursOn : null,
  });
  const result = await db.from("teacher_todos")
    .insert({ ...columns, owner_user_id: userId })
    .select("*").single();
  if (result.error) throw result.error;
  return toTodo(result.data as Row);
}

export async function updateTodo(
  db: SupabaseClient, userId: string, id: string, patch: TodoPatchInput,
): Promise<TeacherTodo> {
  if (Object.keys(patch).length === 0) throw new TodoInputError("empty_patch");

  const touchesLink = patch.timetableEntryId !== undefined || patch.occursOn !== undefined;
  const touchesDue = patch.dueDate !== undefined || patch.dueTime !== undefined;
  const normalized: TodoPatchInput = { ...patch };

  if (touchesLink || touchesDue) {
    const current = await db.from("teacher_todos")
      .select("due_date, due_time, timetable_entry_id, occurs_on")
      .eq("owner_user_id", userId).eq("id", id).maybeSingle();
    if (current.error) throw current.error;
    if (!current.data) throw new TodoInputError("not_found");
    const row = current.data as Row;

    if (touchesLink) {
      const entryId = patch.timetableEntryId !== undefined ? patch.timetableEntryId ?? null : nullableStr(row.timetable_entry_id);
      const occursOn = patch.occursOn !== undefined ? patch.occursOn ?? null : nullableStr(row.occurs_on);
      if (entryId) {
        if (!occursOn) throw new TodoInputError("occurrence_required");
        await assertOccurrence(db, userId, entryId, occursOn);
      } else {
        normalized.occursOn = null;
      }
    }
    if (touchesDue) {
      const dueDate = patch.dueDate !== undefined ? patch.dueDate ?? null : nullableStr(row.due_date);
      const dueTime = patch.dueTime !== undefined ? patch.dueTime ?? null : nullableStr(row.due_time);
      if (!dueDate && dueTime) {
        // Chủ động đặt giờ mà không có ngày: từ chối. Xoá ngày hạn: kéo theo xoá giờ,
        // thay vì để check ở DB từ chối cả lượt sửa.
        if (patch.dueTime) throw new TodoInputError("due_time_requires_date");
        normalized.dueTime = null;
      }
    }
  }

  const result = await db.from("teacher_todos")
    .update(toColumns(normalized))
    .eq("owner_user_id", userId).eq("id", id)
    .select("*").maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) throw new TodoInputError("not_found");
  return toTodo(result.data as Row);
}

export async function deleteTodo(db: SupabaseClient, userId: string, id: string): Promise<void> {
  const result = await db.from("teacher_todos")
    .delete().eq("owner_user_id", userId).eq("id", id)
    .select("id");
  if (result.error) throw result.error;
  if (!result.data || result.data.length === 0) throw new TodoInputError("not_found");
}

/**
 * Nhãn buổi dạy cho những việc đã gắn TKB — một lượt đọc cho mọi entry, không
 * N+1. Entry đã bị xoá thì không có nhãn (chip biến mất, việc vẫn còn).
 */
export async function loadEntryLabels(
  db: SupabaseClient, userId: string, todos: readonly TeacherTodo[],
): Promise<Record<string, TodoEntryLabel>> {
  const ids = [...new Set(todos.map((todo) => todo.timetableEntryId).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return {};
  const [entryRows, periodRows] = await Promise.all([
    db.from("timetable_entries").select("*").eq("owner_user_id", userId).in("id", ids),
    db.from("timetable_periods").select("*").eq("owner_user_id", userId).order("position", { ascending: true }),
  ]);
  if (entryRows.error) throw entryRows.error;
  if (periodRows.error) throw periodRows.error;
  const periods = (periodRows.data ?? []).map(toPeriod);
  const labels: Record<string, TodoEntryLabel> = {};
  for (const raw of entryRows.data ?? []) {
    const entry = toEntry(raw as Row);
    const covered = coveredPeriods(periods, entry.periodId, entry.periodSpan);
    labels[entry.id] = {
      entryId: entry.id,
      title: entry.title,
      classLabel: entry.classLabel,
      kind: entry.kind,
      room: entry.room,
      startTime: covered[0]?.startTime ?? null,
      periodLabel: covered.length > 0 ? periodRangeLabel(covered) : null,
    };
  }
  return labels;
}
