import type { SupabaseClient } from "@supabase/supabase-js";
import { rankGroups, rankStudents, clampRulePoints, type LedgerEntry } from "@soanday/domain";
import type { HomeroomCompetitionRule } from "@soanday/db";

/**
 * Shared event-ledger service (docs/05 §2, screens 06/07/12). Every point
 * change is an event row created through the transactional RPC; totals are
 * always derived from the ledger via @soanday/domain, never stored as a mutable
 * running total. Corrections are reversal events (homeroom_reverse_event), never
 * silent rewrites.
 */

export interface RecordEventInput {
  class_id: string;
  category: string;
  subtype?: string | null;
  target_scope: "student" | "group" | "class";
  student_id?: string | null;
  group_id?: string | null;
  rule_id?: string | null;
  severity?: string | null;
  points_delta?: number | null;
  description?: string | null;
  occurred_at?: string | null;
}

export async function recordEvent(db: SupabaseClient, input: RecordEventInput): Promise<string> {
  const { data, error } = await db.rpc("homeroom_record_event", { payload: input });
  if (error) throw error;
  return data as string;
}

export async function reverseEvent(db: SupabaseClient, eventId: string, reason: string): Promise<string> {
  const { data, error } = await db.rpc("homeroom_reverse_event", { p_event_id: eventId, p_reason: reason });
  if (error) throw error;
  return data as string;
}

export interface EventFilters {
  studentId?: string;
  groupId?: string;
  category?: string;
  since?: string;
  limit?: number;
}

export interface EventRow {
  id: string;
  category: string;
  subtype: string | null;
  target_scope: string;
  student_id: string | null;
  group_id: string | null;
  severity: string | null;
  points_delta: number | null;
  description: string | null;
  occurred_at: string;
  reversed_event_id: string | null;
}

export async function listEvents(db: SupabaseClient, classId: string, filters: EventFilters = {}): Promise<EventRow[]> {
  let query = db
    .from("homeroom_events")
    .select("id, category, subtype, target_scope, student_id, group_id, severity, points_delta, description, occurred_at, reversed_event_id")
    .eq("class_id", classId)
    .order("occurred_at", { ascending: false })
    .limit(filters.limit ?? 100);
  if (filters.studentId) query = query.eq("student_id", filters.studentId);
  if (filters.groupId) query = query.eq("group_id", filters.groupId);
  if (filters.category) query = query.eq("category", filters.category);
  if (filters.since) query = query.gte("occurred_at", filters.since);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as EventRow[];
}

function toLedger(rows: EventRow[]): LedgerEntry[] {
  return rows.map((e) => ({
    id: e.id,
    targetScope: e.target_scope as "student" | "group" | "class",
    studentId: e.student_id,
    groupId: e.group_id,
    pointsDelta: e.points_delta,
    occurredAt: e.occurred_at,
    reversedEventId: e.reversed_event_id,
  }));
}

export interface CompetitionRanking {
  groups: Array<{ id: string; name: string; total: number; eventCount: number }>;
  students: Array<{ id: string; name: string; total: number; eventCount: number }>;
}

/** Derives group + student rankings from the ledger for a time window. */
export async function getCompetitionRanking(db: SupabaseClient, classId: string, since?: string): Promise<CompetitionRanking> {
  const [{ data: events }, { data: groups }] = await Promise.all([
    db.from("homeroom_events").select("id, target_scope, student_id, group_id, points_delta, occurred_at, reversed_event_id").eq("class_id", classId).limit(2000),
    db.from("homeroom_groups").select("id, name").eq("class_id", classId).order("sort_order"),
  ]);
  const ledger = toLedger((events ?? []) as EventRow[]);
  const groupName = new Map((groups ?? []).map((g) => [g.id as string, g.name as string]));

  const groupRanking = rankGroups(ledger, since).map((r) => ({ id: r.id, name: groupName.get(r.id) ?? "Tổ", total: r.total, eventCount: r.eventCount }));

  const studentRanking = rankStudents(ledger, since);
  const studentIds = studentRanking.map((r) => r.id);
  const nameById = new Map<string, string>();
  if (studentIds.length > 0) {
    const { data: students } = await db.from("homeroom_students").select("id, full_name").in("id", studentIds);
    for (const s of students ?? []) nameById.set(s.id as string, s.full_name as string);
  }
  const students = studentRanking.map((r) => ({ id: r.id, name: nameById.get(r.id) ?? "Học sinh", total: r.total, eventCount: r.eventCount }));

  return { groups: groupRanking, students };
}

export async function listCompetitionRules(db: SupabaseClient, classId: string): Promise<HomeroomCompetitionRule[]> {
  const { data, error } = await db
    .from("homeroom_competition_rules")
    .select("*")
    .or(`class_id.eq.${classId},class_id.is.null`)
    .eq("enabled", true)
    .order("category");
  if (error) throw error;
  return (data ?? []) as HomeroomCompetitionRule[];
}

/** Clamp a proposed points delta to a rule's configured min/max. */
export function applyRuleClamp(rule: Pick<HomeroomCompetitionRule, "default_points" | "min_points" | "max_points">, points: number): number {
  return clampRulePoints(points, rule.min_points, rule.max_points);
}
