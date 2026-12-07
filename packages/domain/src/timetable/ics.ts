import { coveredPeriods } from "./period-span.js";
import { resolveOccurrenceRange } from "./range.js";
import type { TimetableEntry, TimetableOverride, TimetablePeriod, TimetableTerm, WeekCell } from "./types.js";

export interface BuildTimetableIcsInput {
  periods: TimetablePeriod[];
  entries: TimetableEntry[];
  overrides: TimetableOverride[];
  term: TimetableTerm;
  /** X-WR-CALNAME — what the calendar app shows as the subscription's name. */
  calendarName: string;
  /** Clock for DTSTAMP. Defaults to the real current time; tests pin it. */
  now?: Date;
}

const ICS_LINE_BREAK = "\r\n";
/** RFC 5545 §3.1: content lines fold at 75 octets, continued by CRLF + a single space. */
const FOLD_LIMIT_OCTETS = 75;

/**
 * Expands the term's recurring pattern into concrete occurrences and renders
 * them as a complete RFC 5545 .ics document.
 *
 * Expansion — rather than emitting RRULE/EXDATE — reuses `resolveWeek`, one
 * week at a time across the term, via the shared `resolveOccurrenceRange`
 * walker (also used by `resolveMonth`). That is deliberate: `resolveWeek`
 * already encodes every recurrence rule this schema has (pattern range,
 * cancelled / modified / moved overrides, an override moving an occurrence
 * across a week boundary in either direction), and week-by-week expansion is
 * exactly what the grid page already does. Duplicating those rules here —
 * e.g. building RRULE/EXDATE strings by hand — would be a second place they
 * can drift out of sync.
 *
 * Vietnam is a fixed UTC+7 with no daylight saving, so every local time is
 * shifted to UTC by a constant 7-hour subtraction and emitted as `...Z` —
 * no VTIMEZONE block, which is the part of ICS calendar clients most often
 * disagree about.
 */
export function buildTimetableIcs(input: BuildTimetableIcsInput): string {
  const { periods, entries, overrides, term, calendarName, now = new Date() } = input;
  const periodById = new Map(periods.map((period) => [period.id, period]));
  const positionById = new Map(periods.map((period) => [period.id, period.position]));

  // A moved occurrence whose destination date lands in a week outside
  // [term.startDate, term.endDate] drops from the feed silently: that week's
  // resolveWeek call, which is the only place that would ever emit it, never
  // runs. This matches the grid UI's own ‹ › navigation bound (TimetableScreen
  // keeps week paging inside the term), so it is intentional — not a gap to
  // "fix" into emitting it anyway.
  const cells = resolveOccurrenceRange({
    periods, entries, overrides, rangeStart: term.startDate, rangeEnd: term.endDate,
  });

  cells.sort((left, right) => {
    if (left.renderedOn !== right.renderedOn) return left.renderedOn.localeCompare(right.renderedOn);
    return (positionById.get(left.periodId) ?? 0) - (positionById.get(right.periodId) ?? 0);
  });

  const dtstamp = formatUtcStamp(now);
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//1giaovien//Thoi khoa bieu//VI",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    foldContentLine(`X-WR-CALNAME:${escapeText(calendarName)}`),
  ];

  for (const cell of cells) {
    const period = periodById.get(cell.periodId);
    // resolveWeek only ever emits a cell whose periodId is in `periods` — see
    // its own `periodIds.has(periodId)` guard — so this is unreachable in
    // practice; kept defensive rather than asserted, matching the rest of
    // this package's style.
    if (!period) continue;
    // Tiết đôi là MỘT sự kiện kéo tới hết tiết cuối, không phải hai sự kiện
    // sát nhau — lịch điện thoại mới hiện đúng một khối liền.
    const lastPeriod = coveredPeriods(periods, cell.periodId, cell.periodSpan).at(-1) ?? period;

    lines.push("BEGIN:VEVENT");
    lines.push(foldContentLine(`UID:${cell.entryId}-${cell.occursOn}@1giaovien.example`));
    lines.push(foldContentLine(`DTSTAMP:${dtstamp}`));
    lines.push(foldContentLine(`DTSTART:${localToUtcStamp(cell.renderedOn, period.startTime)}`));
    lines.push(foldContentLine(`DTEND:${localToUtcStamp(cell.renderedOn, lastPeriod.endTime)}`));
    lines.push(foldContentLine(`SUMMARY:${escapeText(summaryOf(cell))}`));
    if (cell.room) lines.push(foldContentLine(`LOCATION:${escapeText(cell.room)}`));
    if (cell.note) lines.push(foldContentLine(`DESCRIPTION:${escapeText(cell.note)}`));
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  return lines.join(ICS_LINE_BREAK) + ICS_LINE_BREAK;
}

function summaryOf(cell: WeekCell): string {
  return cell.classLabel ? `${cell.title}, ${cell.classLabel}` : cell.title;
}

/** Local `HH:MM` on `renderedOn` (Vietnam, UTC+7) to an ICS UTC timestamp. */
function localToUtcStamp(renderedOn: string, hhmm: string): string {
  const year = Number(renderedOn.slice(0, 4));
  const month = Number(renderedOn.slice(5, 7));
  const day = Number(renderedOn.slice(8, 10));
  const hour = Number(hhmm.slice(0, 2));
  const minute = Number(hhmm.slice(3, 5));
  // Date.UTC normalises an hour that goes negative (e.g. a 06:xx period)
  // into the previous UTC day, which is exactly the rollover we want.
  return formatUtcStamp(new Date(Date.UTC(year, month - 1, day, hour - 7, minute, 0)));
}

function formatUtcStamp(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  return `${y}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

/** Escapes TEXT-value special characters per RFC 5545 §3.3.11. Backslash first, or a
 *  later escape's own backslash would itself get escaped again. */
function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/**
 * Folds one content line to 75-octet physical lines, continuation lines
 * prefixed by a single space (RFC 5545 §3.1).
 *
 * Vietnamese text is multi-byte in UTF-8, so this folds on OCTETS, not
 * characters, and never splits a multi-byte sequence — a plain
 * `line.slice(0, 75)` would cut a Vietnamese character in half and hand
 * calendar clients invalid UTF-8.
 */
function foldContentLine(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= FOLD_LIMIT_OCTETS) return line;

  const decoder = new TextDecoder("utf-8");
  const parts: string[] = [];
  let start = 0;
  // The first physical line gets the full 75 octets; every continuation
  // line loses 1 octet to its leading space, so it gets 74.
  let limit = FOLD_LIMIT_OCTETS;
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    // Back off while `end` lands mid-sequence (a UTF-8 continuation byte
    // has its top two bits set to 10).
    while (end > start && isUtf8Continuation(bytes, end)) end--;
    parts.push(decoder.decode(bytes.subarray(start, end)));
    start = end;
    limit = FOLD_LIMIT_OCTETS - 1;
  }
  return parts.join(`${ICS_LINE_BREAK} `);
}

function isUtf8Continuation(bytes: Uint8Array, index: number): boolean {
  if (index >= bytes.length) return false;
  const byte = bytes[index];
  return byte !== undefined && (byte & 0xc0) === 0x80;
}
