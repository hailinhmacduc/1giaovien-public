import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getCompetitionRanking, listCompetitionRules } from "../../../../../lib/homeroom/events.js";
import { getJournalSummary } from "../../../../../lib/homeroom/journal.js";
import { CompetitionBoard } from "../../../../../components/homeroom/competition-board.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

/** Screen 06 — Tổ & Thi đua: rankings derived from the ledger + record event. */
export default async function CompetitionPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();

  const today = new Date();
  const weekAgo = new Date(today);
  weekAgo.setDate(today.getDate() - 6);
  const iso = (value: Date) => value.toISOString().slice(0, 10);

  const [ranking, rules, studentsRes, groupsRes, journal] = await Promise.all([
    getCompetitionRanking(supabase, classId),
    listCompetitionRules(supabase, classId),
    supabase.from("homeroom_class_memberships").select("student_id, homeroom_students(id, full_name, gender)").eq("class_id", classId).eq("status", "active"),
    supabase.from("homeroom_groups").select("id, name").eq("class_id", classId).order("sort_order"),
    getJournalSummary(supabase, classId, iso(weekAgo), iso(today)),
  ]);

  const students = (studentsRes.data ?? [])
    .map((m: Record<string, unknown>) => {
      const s = m.homeroom_students as { id?: string; full_name?: string; gender?: string | null } | null;
      return s?.id ? { id: s.id, label: s.full_name ?? "Học sinh", gender: s.gender ?? null } : null;
    })
    .filter((x): x is { id: string; label: string; gender: string | null } => x !== null);
  // Bảng vàng cần giới tính để chọn đúng ảnh vẽ; bảng xếp hạng chỉ có id + điểm.
  const studentGenders = Object.fromEntries(students.map((s) => [s.id, s.gender]));
  const groups = (groupsRes.data ?? []).map((g) => ({ id: g.id as string, label: g.name as string }));

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-competition" title="Thi đua & Bảng vàng" description="Cộng trừ điểm theo tổ và theo từng em; sổ ghi không xoá lịch sử" />
      <CompetitionBoard
        classId={classId}
        ranking={ranking}
        students={students}
        studentGenders={studentGenders}
        groups={groups}
        journal={journal}
        rules={rules.map((r) => ({ id: r.id, name: r.name, category: r.category, allowed_scope: r.allowed_scope, default_points: r.default_points, min_points: r.min_points, max_points: r.max_points }))}
      />
    </div>
  );
}
