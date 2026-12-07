/**
 * Competition scoring derived from the event ledger (docs/05 §5, docs/04
 * Screen 06). Totals are always re-derivable from homeroom_events rows — never
 * stored as a mutable running total — so a reversal event simply changes the
 * sum. A reversed event (and the reversal itself) cancel out and are excluded.
 */

export interface LedgerEntry {
  id: string;
  targetScope: "student" | "group" | "class";
  studentId: string | null;
  groupId: string | null;
  pointsDelta: number | null;
  occurredAt: string; // ISO
  reversedEventId: string | null;
}

export interface RankRow {
  id: string;
  total: number;
  eventCount: number;
}

function activeEntries(entries: LedgerEntry[]): LedgerEntry[] {
  const reversed = new Set<string>();
  for (const e of entries) {
    if (e.reversedEventId) {
      reversed.add(e.reversedEventId);
      reversed.add(e.id); // the reversal record itself is not counted
    }
  }
  return entries.filter((e) => !reversed.has(e.id) && e.pointsDelta !== null);
}

function withinWindow(iso: string, since?: string): boolean {
  if (!since) return true;
  return iso >= since;
}

/** Group leaderboard: sum of group-scoped point deltas per group. */
export function rankGroups(entries: LedgerEntry[], since?: string): RankRow[] {
  const totals = new Map<string, RankRow>();
  for (const e of activeEntries(entries)) {
    if (e.groupId === null || !withinWindow(e.occurredAt, since)) continue;
    const row = totals.get(e.groupId) ?? { id: e.groupId, total: 0, eventCount: 0 };
    row.total += e.pointsDelta ?? 0;
    row.eventCount += 1;
    totals.set(e.groupId, row);
  }
  return sortRanking([...totals.values()]);
}

/** Student leaderboard: sum of student-scoped point deltas per student. */
export function rankStudents(entries: LedgerEntry[], since?: string): RankRow[] {
  const totals = new Map<string, RankRow>();
  for (const e of activeEntries(entries)) {
    if (e.studentId === null || !withinWindow(e.occurredAt, since)) continue;
    const row = totals.get(e.studentId) ?? { id: e.studentId, total: 0, eventCount: 0 };
    row.total += e.pointsDelta ?? 0;
    row.eventCount += 1;
    totals.set(e.studentId, row);
  }
  return sortRanking([...totals.values()]);
}

/** Stable descending order by total, then by id so ties are deterministic. */
export function sortRanking(rows: RankRow[]): RankRow[] {
  return rows.sort((a, b) => (b.total - a.total) || a.id.localeCompare(b.id));
}

/** Clamp a rule's points to its configured min/max, if any. */
export function clampRulePoints(points: number, min: number | null, max: number | null): number {
  let value = points;
  if (min !== null) value = Math.max(value, min);
  if (max !== null) value = Math.min(value, max);
  return value;
}
