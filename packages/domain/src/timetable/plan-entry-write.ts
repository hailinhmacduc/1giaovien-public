import { addIsoDays } from "./week-dates.js";
import type { TimetableEditScope, TimetableEntry, TimetableKind, TimetableOverrideAction } from "./types.js";

/** Fields an edit may change. `movedTo*` are only meaningful for scope="one". */
export interface EntryPatch {
  dayOfWeek?: number;
  periodId?: string;
  periodSpan?: number;
  kind?: TimetableKind;
  title?: string;
  subjectId?: string | null;
  subjectLabel?: string | null;
  classLabel?: string | null;
  room?: string | null;
  note?: string | null;
  effectiveFrom?: string;
  effectiveTo?: string;
  movedToDate?: string;
  movedToPeriodId?: string;
}

export type EntryWriteOp =
  | { op: "update-entry"; entryId: string; patch: EntryPatch }
  | { op: "insert-entry"; from: string; patch: EntryPatch }
  | { op: "delete-entry"; entryId: string }
  | {
      op: "upsert-override";
      entryId: string;
      occursOn: string;
      action: "cancelled" | "modified" | "moved";
      patch: EntryPatch;
    }
  /** Overrides on or after the split date belong to the new pattern. */
  | { op: "reassign-overrides"; fromEntryId: string; onOrAfter: string }
  /** Overrides for occurrences that no longer exist are rubbish. */
  | { op: "drop-overrides"; entryId: string; onOrAfter: string };

/** The override already sitting on the clicked occurrence, if any — just enough
 *  of the row to decide what a scope="one" edit should do with it. */
export interface OccurrenceOverrideState {
  action: TimetableOverrideAction;
  movedToDate: string | null;
  movedToPeriodId: string | null;
}

export interface PlanEntryEditInput {
  entry: TimetableEntry;
  scope: TimetableEditScope;
  /** The occurrence the teacher clicked, `YYYY-MM-DD`. */
  date: string;
  patch: EntryPatch;
  /** Only consulted for scope="one" — see the branch below. */
  existingOverride?: OccurrenceOverrideState | null;
}

export interface PlanEntryDeleteInput {
  entry: TimetableEntry;
  scope: TimetableEditScope;
  date: string;
}

function assertInRange(entry: TimetableEntry, date: string): void {
  if (date < entry.effectiveFrom || date > entry.effectiveTo) {
    throw new Error("date_outside_entry_range");
  }
}

/**
 * Google Calendar's three choices, expressed as writes.
 *
 * The degenerate case matters: "từ buổi này trở đi" starting at the pattern's
 * very first day would truncate it to an empty range and leave an orphan row
 * behind, so it collapses to a plain edit of the whole pattern.
 */
export function planEntryEdit(input: PlanEntryEditInput): EntryWriteOp[] {
  const { entry, scope, date, patch, existingOverride } = input;
  assertInRange(entry, date);
  if (Object.keys(patch).length === 0) throw new Error("empty_patch");

  if (scope === "all") {
    return [{ op: "update-entry", entryId: entry.id, patch }];
  }

  if (scope === "one") {
    const patchIsMove = patch.movedToDate !== undefined || patch.movedToPeriodId !== undefined;

    // F1: the patch alone can't distinguish "plain edit of an occurrence that
    // happens to already be moved" from "undo the move" — both look like a
    // patch with no movedTo* fields. Without knowing the existing override,
    // planEntryEdit would emit action:"modified" and the merge in
    // applyEntryWritePlan would clobber moved_to_date/moved_to_period_id back
    // toward null-ish, silently reverting the teacher's own drag. So: only
    // when the occurrence is already moved and this edit doesn't touch the
    // slot itself, keep it moved and carry the existing target forward.
    const preserveMove = !patchIsMove && existingOverride?.action === "moved";
    const isMove = patchIsMove || preserveMove;
    const carriedPatch: EntryPatch = preserveMove
      ? {
          ...patch,
          ...(existingOverride.movedToDate !== null ? { movedToDate: existingOverride.movedToDate } : {}),
          ...(existingOverride.movedToPeriodId !== null ? { movedToPeriodId: existingOverride.movedToPeriodId } : {}),
        }
      : patch;

    return [{
      op: "upsert-override",
      entryId: entry.id,
      occursOn: date,
      action: isMove ? "moved" : "modified",
      patch: carriedPatch,
    }];
  }

  // scope === "future"
  if (date === entry.effectiveFrom) {
    return [{ op: "update-entry", entryId: entry.id, patch }];
  }

  return [
    { op: "update-entry", entryId: entry.id, patch: { effectiveTo: addIsoDays(date, -1) } },
    {
      op: "insert-entry",
      from: entry.id,
      patch: { ...patch, effectiveFrom: date, effectiveTo: entry.effectiveTo },
    },
    { op: "reassign-overrides", fromEntryId: entry.id, onOrAfter: date },
  ];
}

export function planEntryDelete(input: PlanEntryDeleteInput): EntryWriteOp[] {
  const { entry, scope, date } = input;
  assertInRange(entry, date);

  if (scope === "all") return [{ op: "delete-entry", entryId: entry.id }];

  if (scope === "one") {
    return [{ op: "upsert-override", entryId: entry.id, occursOn: date, action: "cancelled", patch: {} }];
  }

  // scope === "future" — cắt từ ngày đầu tiên thì không còn buổi nào để giữ.
  if (date === entry.effectiveFrom) return [{ op: "delete-entry", entryId: entry.id }];

  return [
    { op: "update-entry", entryId: entry.id, patch: { effectiveTo: addIsoDays(date, -1) } },
    { op: "drop-overrides", entryId: entry.id, onOrAfter: date },
  ];
}
