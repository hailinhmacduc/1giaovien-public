import type {
  EntryPatch, TimetableEntry, TimetableKind, TimetableOverride, TimetablePeriod, TimetableTerm,
} from "@soanday/domain";
import { sessionFromStartTime, type TimetableSession } from "@soanday/domain";

/**
 * The single crossing point between Postgres snake_case and domain camelCase.
 * Nothing else in the app may know both spellings — when a column is renamed,
 * this file is the only one that has to change.
 */

type Row = Record<string, unknown>;

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const nullableStr = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number => (typeof value === "number" ? value : Number(value ?? 0));

/** Postgres `time` comes back as "07:00:00"; the grid shows "07:00". */
const toHhMm = (value: unknown): string => str(value).slice(0, 5);

export function toTerm(row: Row): TimetableTerm {
  return {
    id: str(row.id),
    name: str(row.name),
    schoolYear: nullableStr(row.school_year),
    startDate: str(row.start_date),
    endDate: str(row.end_date),
    isCurrent: row.is_current === true,
  };
}

export function toPeriod(row: Row): TimetablePeriod {
  return {
    id: str(row.id),
    position: num(row.position),
    // Bộ tiết cũ chưa có cột này; suy từ giờ vào tiết để bản ghi trước
    // migration 0150 vẫn đọc đúng buổi thay vì mặc định về sáng.
    session: row.session ? (str(row.session) as TimetableSession) : sessionFromStartTime(toHhMm(row.start_time)),
    label: str(row.label),
    startTime: toHhMm(row.start_time),
    endTime: toHhMm(row.end_time),
  };
}

export function toEntry(row: Row): TimetableEntry {
  return {
    id: str(row.id),
    termId: str(row.term_id),
    dayOfWeek: num(row.day_of_week),
    periodId: str(row.period_id),
    // Hàng trước migration 0152 không có cột này: một tiết đơn.
    periodSpan: Math.max(1, Number(row.period_span ?? 1) || 1),
    kind: str(row.kind) as TimetableKind,
    title: str(row.title),
    subjectId: nullableStr(row.subject_id),
    subjectLabel: nullableStr(row.subject_label),
    classLabel: nullableStr(row.class_label),
    room: nullableStr(row.room),
    note: nullableStr(row.note),
    effectiveFrom: str(row.effective_from),
    effectiveTo: str(row.effective_to),
  };
}

export function toOverride(row: Row): TimetableOverride {
  return {
    id: str(row.id),
    entryId: str(row.entry_id),
    occursOn: str(row.occurs_on),
    action: str(row.action) as TimetableOverride["action"],
    kind: row.kind === null ? null : (str(row.kind) as TimetableKind),
    title: nullableStr(row.title),
    subjectId: nullableStr(row.subject_id),
    subjectLabel: nullableStr(row.subject_label),
    classLabel: nullableStr(row.class_label),
    room: nullableStr(row.room),
    note: nullableStr(row.note),
    movedToDate: nullableStr(row.moved_to_date),
    movedToPeriodId: nullableStr(row.moved_to_period_id),
    periodSpan: row.period_span === null || row.period_span === undefined ? null : Number(row.period_span),
  };
}

/** Fields shared by both tables. `movedTo*` is deliberately absent, as are
 *  `dayOfWeek`/`periodId` — those exist only on `timetable_entries` (see below). */
const SHARED: ReadonlyArray<[keyof EntryPatch, string]> = [
  ["kind", "kind"],
  ["title", "title"],
  ["subjectId", "subject_id"],
  ["subjectLabel", "subject_label"],
  ["classLabel", "class_label"],
  ["room", "room"],
  ["note", "note"],
  // Có ở CẢ HAI bảng: "chỉ buổi này thành tiết đôi" là một ngoại lệ hợp lệ.
  ["periodSpan", "period_span"],
];

/** Only `timetable_entries` has these columns; `timetable_overrides` has neither. */
const ENTRY_ONLY: ReadonlyArray<[keyof EntryPatch, string]> = [
  ["dayOfWeek", "day_of_week"],
  ["periodId", "period_id"],
];

function pick(patch: EntryPatch, pairs: ReadonlyArray<[keyof EntryPatch, string]>): Row {
  const columns: Row = {};
  for (const [field, column] of pairs) {
    // `in` rather than a truthiness test: `room: null` means "clear the room",
    // which is a different instruction from not mentioning room at all.
    if (field in patch) columns[column] = patch[field];
  }
  return columns;
}

export function patchToEntryColumns(patch: EntryPatch): Row {
  return pick(patch, [...SHARED, ...ENTRY_ONLY, ["effectiveFrom", "effective_from"], ["effectiveTo", "effective_to"]]);
}

/**
 * F2: `dayOfWeek`/`periodId` must not appear here — an upsert into
 * `timetable_overrides` carrying an unknown column comes back from
 * PostgREST as PGRST204, which `errorResponse` has no case for and so
 * surfaces as a 500 for what is really a 400-shaped request. The route
 * rejects those fields outright for scope=one before this is even called;
 * this omission is the second, independent guard.
 */
export function patchToOverrideColumns(patch: EntryPatch): Row {
  return pick(patch, [...SHARED, ["movedToDate", "moved_to_date"], ["movedToPeriodId", "moved_to_period_id"]]);
}
