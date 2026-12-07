import type { SupabaseClient } from "@supabase/supabase-js";
import type { EntryPatch, EntryWriteOp, TimetableEntry, TimetablePeriod } from "@soanday/domain";
import { patchToEntryColumns, patchToOverrideColumns } from "./serialize.js";

export interface CreateEntryInput {
  termId: string;
  dayOfWeek: number;
  periodId: string;
  /** Số tiết liền nhau; thiếu = 1 (đường nhập Excel chưa có cột này). */
  periodSpan?: number;
  kind: string;
  title: string;
  subjectId?: string | null;
  subjectLabel?: string | null;
  classLabel?: string | null;
  room?: string | null;
  note?: string | null;
  effectiveFrom: string;
  effectiveTo: string;
}

export async function createEntry(
  db: SupabaseClient, userId: string, input: CreateEntryInput,
): Promise<string> {
  const result = await db.from("timetable_entries").insert({
    owner_user_id: userId,
    term_id: input.termId,
    day_of_week: input.dayOfWeek,
    period_id: input.periodId,
    period_span: input.periodSpan ?? 1,
    kind: input.kind,
    title: input.title,
    subject_id: input.subjectId ?? null,
    subject_label: input.subjectLabel ?? null,
    class_label: input.classLabel ?? null,
    room: input.room ?? null,
    note: input.note ?? null,
    effective_from: input.effectiveFrom,
    effective_to: input.effectiveTo,
  }).select("id").single();
  if (result.error) throw result.error;
  return String(result.data.id);
}

/**
 * Executes the ops from `planEntryEdit` / `planEntryDelete` in order.
 *
 * Order matters: `insert-entry` must run before `reassign-overrides`, because
 * the overrides need somewhere to go.
 */
export async function applyEntryWritePlan(
  db: SupabaseClient, userId: string, entry: TimetableEntry, ops: EntryWriteOp[],
): Promise<void> {
  let newEntryId: string | null = null;

  for (const op of ops) {
    if (op.op === "update-entry") {
      const columns = patchToEntryColumns(op.patch);
      if (Object.keys(columns).length === 0) continue;
      const result = await db.from("timetable_entries")
        .update({ ...columns, updated_at: new Date().toISOString() })
        .eq("owner_user_id", userId).eq("id", op.entryId);
      if (result.error) throw result.error;
      continue;
    }

    if (op.op === "insert-entry") {
      const base: Record<string, unknown> = {
        owner_user_id: userId,
        term_id: entry.termId,
        day_of_week: entry.dayOfWeek,
        period_id: entry.periodId,
        period_span: entry.periodSpan,
        kind: entry.kind,
        title: entry.title,
        subject_id: entry.subjectId,
        subject_label: entry.subjectLabel,
        class_label: entry.classLabel,
        room: entry.room,
        note: entry.note,
        effective_from: entry.effectiveFrom,
        effective_to: entry.effectiveTo,
      };
      const result = await db.from("timetable_entries")
        .insert({ ...base, ...patchToEntryColumns(op.patch) }).select("id").single();
      if (result.error) throw result.error;
      newEntryId = String(result.data.id);
      continue;
    }

    if (op.op === "delete-entry") {
      const result = await db.from("timetable_entries")
        .delete().eq("owner_user_id", userId).eq("id", op.entryId);
      if (result.error) throw result.error;
      continue;
    }

    if (op.op === "upsert-override") {
      const result = await db.from("timetable_overrides").upsert({
        owner_user_id: userId,
        entry_id: op.entryId,
        occurs_on: op.occursOn,
        action: op.action,
        ...clearMoveTargetWhenCancelled(op.action, patchToOverrideColumns(op.patch)),
        updated_at: new Date().toISOString(),
      }, { onConflict: "entry_id,occurs_on" });
      if (result.error) throw result.error;
      continue;
    }

    if (op.op === "reassign-overrides") {
      if (!newEntryId) throw new Error("reassign_before_insert");
      const result = await db.from("timetable_overrides")
        .update({ entry_id: newEntryId })
        .eq("owner_user_id", userId).eq("entry_id", op.fromEntryId).gte("occurs_on", op.onOrAfter);
      if (result.error) throw result.error;
      continue;
    }

    // op.op === "drop-overrides"
    const result = await db.from("timetable_overrides")
      .delete().eq("owner_user_id", userId).eq("entry_id", op.entryId).gte("occurs_on", op.onOrAfter);
    if (result.error) throw result.error;
  }
}

/** A cancelled occurrence carrying a move target violates the table's check constraint. */
function clearMoveTargetWhenCancelled(
  action: "cancelled" | "modified" | "moved", columns: Record<string, unknown>,
): Record<string, unknown> {
  if (action !== "cancelled") return columns;
  return { ...columns, moved_to_date: null, moved_to_period_id: null };
}

/**
 * Rewrites the period set **without destroying period row identity**.
 *
 * `timetable_entries.period_id` and `timetable_overrides.moved_to_period_id`
 * both reference `timetable_periods(id)` with **ON DELETE CASCADE**. A naive
 * delete-all-then-insert would therefore erase the teacher's entire timetable
 * as a side effect of nudging one period's start time — silently, with no
 * error. So: update the rows that survive, insert only genuinely new
 * positions, and delete only positions the teacher actually removed.
 */
export async function replacePeriods(
  db: SupabaseClient, userId: string, periods: Array<Omit<TimetablePeriod, "id">>,
): Promise<{ removedPositions: number[] }> {
  const existing = await db.from("timetable_periods")
    .select("id, position").eq("owner_user_id", userId);
  if (existing.error) throw existing.error;

  const idByPosition = new Map<number, string>();
  for (const row of existing.data ?? []) {
    idByPosition.set(Number((row as { position: unknown }).position), String((row as { id: unknown }).id));
  }

  const keptPositions = new Set(periods.map((period) => period.position));
  const removedPositions = [...idByPosition.keys()].filter((position) => !keptPositions.has(position));

  for (const period of periods) {
    const columns = {
      session: period.session,
      label: period.label,
      start_time: period.startTime,
      end_time: period.endTime,
      updated_at: new Date().toISOString(),
    };
    const existingId = idByPosition.get(period.position);
    if (existingId) {
      const updated = await db.from("timetable_periods")
        .update(columns).eq("owner_user_id", userId).eq("id", existingId);
      if (updated.error) throw updated.error;
    } else {
      const inserted = await db.from("timetable_periods")
        .insert({ owner_user_id: userId, position: period.position, ...columns });
      if (inserted.error) throw inserted.error;
    }
  }

  if (removedPositions.length > 0) {
    const removal = await db.from("timetable_periods")
      .delete().eq("owner_user_id", userId).in("position", removedPositions);
    if (removal.error) throw removal.error;
  }

  // Caller reports this to the teacher: removing a period cascades away every
  // lesson scheduled in it, and that has to be said out loud before it happens.
  return { removedPositions };
}

/** How many entries would be destroyed by dropping these positions. */
export async function countEntriesInPositions(
  db: SupabaseClient, userId: string, positions: number[],
): Promise<number> {
  if (positions.length === 0) return 0;
  const periodRows = await db.from("timetable_periods")
    .select("id").eq("owner_user_id", userId).in("position", positions);
  if (periodRows.error) throw periodRows.error;
  const ids = (periodRows.data ?? []).map((row) => String((row as { id: unknown }).id));
  if (ids.length === 0) return 0;
  const entryRows = await db.from("timetable_entries")
    .select("id", { count: "exact", head: true }).eq("owner_user_id", userId).in("period_id", ids);
  if (entryRows.error) throw entryRows.error;
  return entryRows.count ?? 0;
}

export interface TermInput {
  name: string;
  schoolYear?: string | null;
  startDate: string;
  endDate: string;
  isCurrent?: boolean;
}

export async function createTerm(db: SupabaseClient, userId: string, input: TermInput): Promise<string> {
  if (input.isCurrent) await clearCurrentTerm(db, userId);
  const result = await db.from("timetable_terms").insert({
    owner_user_id: userId,
    name: input.name,
    school_year: input.schoolYear ?? null,
    start_date: input.startDate,
    end_date: input.endDate,
    is_current: input.isCurrent ?? false,
  }).select("id").single();
  if (result.error) throw result.error;
  return String(result.data.id);
}

export async function updateTerm(
  db: SupabaseClient, userId: string, termId: string, input: Partial<TermInput>,
): Promise<void> {
  // Chỉ số duy nhất một-học-kỳ-đang-chọn sẽ từ chối nếu không gỡ cờ cũ trước.
  if (input.isCurrent) await clearCurrentTerm(db, userId);
  const columns: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) columns.name = input.name;
  if (input.schoolYear !== undefined) columns.school_year = input.schoolYear;
  if (input.startDate !== undefined) columns.start_date = input.startDate;
  if (input.endDate !== undefined) columns.end_date = input.endDate;
  if (input.isCurrent !== undefined) columns.is_current = input.isCurrent;
  const result = await db.from("timetable_terms")
    .update(columns).eq("owner_user_id", userId).eq("id", termId);
  if (result.error) throw result.error;
}

export async function deleteTerm(db: SupabaseClient, userId: string, termId: string): Promise<void> {
  const result = await db.from("timetable_terms")
    .delete().eq("owner_user_id", userId).eq("id", termId);
  if (result.error) throw result.error;
}

async function clearCurrentTerm(db: SupabaseClient, userId: string): Promise<void> {
  const result = await db.from("timetable_terms")
    .update({ is_current: false }).eq("owner_user_id", userId).eq("is_current", true);
  if (result.error) throw result.error;
}

/**
 * Removes whole recurring entries by id, always scoped to their owner.
 *
 * Used by the Excel importer when the teacher ticks "Đè lên" for a slot that
 * already holds a lesson. `timetable_overrides.entry_id` references this
 * table **ON DELETE CASCADE**, so every one-off exception attached to the
 * replaced entry (a cancelled session, a moved session, a one-day edit) goes
 * with it. That is deliberate: those exceptions describe a lesson the teacher
 * has just chosen to replace, so keeping them would leave exceptions pointing
 * at a schedule that no longer exists.
 */
export async function deleteEntriesByIds(
  db: SupabaseClient, userId: string, ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  const result = await db.from("timetable_entries")
    .delete().eq("owner_user_id", userId).in("id", ids);
  if (result.error) throw result.error;
}
