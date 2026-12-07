import type { SupabaseClient } from "@supabase/supabase-js";
import type { HomeroomGuardian } from "@soanday/db";
import { resolveOrganizationId } from "./context.js";

/**
 * Guardian (phụ huynh) contact service, org-scoped (a guardian belongs to a
 * student, shared across a workspace's classes — RLS gates on org membership).
 * Screen 08. No PII leaves the server beyond what the caller renders to an
 * authorized homeroom teacher.
 */

export interface GuardianWithStudent extends HomeroomGuardian {
  student_name: string;
}

/** Lists guardians for every active student in a class. */
export async function listGuardiansForClass(db: SupabaseClient, classId: string): Promise<GuardianWithStudent[]> {
  const { data: memberships, error: mErr } = await db
    .from("homeroom_class_memberships")
    .select("student_id")
    .eq("class_id", classId)
    .eq("status", "active");
  if (mErr) throw mErr;
  const studentIds = (memberships ?? []).map((m) => m.student_id as string);
  if (studentIds.length === 0) return [];

  const [{ data: guardians, error: gErr }, { data: students, error: sErr }] = await Promise.all([
    db.from("homeroom_guardians").select("*").in("student_id", studentIds).order("is_primary", { ascending: false }),
    db.from("homeroom_students").select("id, full_name").in("id", studentIds),
  ]);
  if (gErr) throw gErr;
  if (sErr) throw sErr;
  const nameById = new Map((students ?? []).map((s) => [s.id as string, s.full_name as string]));
  return (guardians ?? []).map((g) => ({ ...(g as HomeroomGuardian), student_name: nameById.get(g.student_id as string) ?? "Học sinh" }));
}

export interface GuardianPatch {
  full_name?: string;
  relationship?: string | null;
  phone?: string | null;
  email?: string | null;
  preferred_channel?: string | null;
  is_primary?: boolean;
  is_emergency?: boolean;
  address?: string | null;
}

/** Insert or update a guardian for a student (org resolved server-side). */
export async function upsertGuardian(
  db: SupabaseClient,
  userId: string,
  studentId: string,
  patch: GuardianPatch,
  guardianId?: string,
): Promise<HomeroomGuardian> {
  if (guardianId) {
    const { data, error } = await db.from("homeroom_guardians").update(patch).eq("id", guardianId).select("*").single();
    if (error) throw error;
    return data as HomeroomGuardian;
  }
  const organizationId = await resolveOrganizationId(db, userId);
  const { data, error } = await db
    .from("homeroom_guardians")
    .insert({ organization_id: organizationId, student_id: studentId, full_name: patch.full_name ?? "", ...patch })
    .select("*")
    .single();
  if (error) throw error;
  return data as HomeroomGuardian;
}

/** Mark a guardian contact as verified. */
export async function verifyGuardian(db: SupabaseClient, guardianId: string): Promise<void> {
  const { error } = await db.from("homeroom_guardians").update({ verified_at: new Date().toISOString() }).eq("id", guardianId);
  if (error) throw error;
}
