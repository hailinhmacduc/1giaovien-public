import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { listCompetitionRules } from "../../../../../lib/homeroom/events.js";
import { DevelopmentBoard, type DevStats, type DevAttentionCase, type DevStudentMeta } from "../../../../../components/homeroom/development-board.js";
import { compareVietnameseStudentName } from "@soanday/domain";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

const FACTOR_META: Record<string, { label: string; tone: string }> = {
  academic: { label: "Học lực", tone: "danger" },
  attendance: { label: "Chuyên cần", tone: "warning" },
  missing: { label: "Bài tập", tone: "info" },
  behavior: { label: "Hành vi", tone: "violet" },
  contact: { label: "Liên hệ", tone: "info" },
};

/** Screen 07 — Rèn luyện & Nhận xét: monthly KPIs + student list + timeline + comment editor. */
export default async function DevelopmentPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString();

  const [studentsRes, groupsRes, rules, eventsRes, casesRes] = await Promise.all([
    supabase.from("homeroom_class_memberships").select("student_id, homeroom_students(id, full_name, gender)").eq("class_id", classId).eq("status", "active"),
    supabase.from("homeroom_groups").select("id, name").eq("class_id", classId).order("sort_order"),
    listCompetitionRules(supabase, classId),
    supabase.from("homeroom_events").select("category, subtype, description, student_id, occurred_at").eq("class_id", classId).gte("occurred_at", prevMonthStart).order("occurred_at", { ascending: false }),
    supabase.from("homeroom_alert_cases").select("id, student_id, risk_level, reasons").eq("class_id", classId).neq("status", "resolved").order("risk_score", { ascending: false }).limit(6),
  ]);

  const studentRows = (studentsRes.data ?? [])
    .map((m: Record<string, unknown>) => {
      const s = m.homeroom_students as { id?: string; full_name?: string; gender?: string | null } | null;
      return s?.id ? { id: s.id, label: s.full_name ?? "Học sinh", gender: s.gender ?? null } : null;
    })
    .filter((x): x is { id: string; label: string; gender: string | null } => x !== null)
    .sort((a, b) => compareVietnameseStudentName(a.label, b.label));
  const students = studentRows.map(({ id, label }) => ({ id, label }));
  // Giới tính đi kèm để màn này vẽ cùng bộ ảnh với Học sinh, Thi đua, Chỗ ngồi
  // — một em phải trông giống nhau ở mọi màn.
  const studentGenders = Object.fromEntries(studentRows.map((s) => [s.id, s.gender]));
  const groups = (groupsRes.data ?? []).map((g) => ({ id: g.id as string, label: g.name as string }));
  const nameById = new Map(students.map((s) => [s.id, s.label]));

  // Monthly KPI counts (this month vs previous).
  const events = eventsRes.data ?? [];
  const inThisMonth = (iso: string) => iso >= monthStart;
  const countCat = (cat: string, thisMonth: boolean) => events.filter((e) => e.category === cat && (thisMonth ? inThisMonth(e.occurred_at as string) : !inThisMonth(e.occurred_at as string))).length;
  const achievements = countCat("achievement", true);
  const achievementsPrev = countCat("achievement", false);
  const violations = countCat("violation", true);
  const violationsPrev = countCat("violation", false);
  const comments = countCat("comment", true);
  const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);
  const attentionCount = casesRes.data?.length ?? 0;

  const stats: DevStats = {
    achievements,
    achievementsTrend: pct(achievements, achievementsPrev),
    violations,
    violationsTrend: pct(violations, violationsPrev),
    attentionCount,
    comments,
    commentCompletionPct: students.length > 0 ? Math.round((comments / students.length) * 100) : 0,
  };

  // Latest event per student (for the list subtitle + chip).
  const studentMeta: Record<string, DevStudentMeta> = {};
  for (const e of events) {
    const sid = e.student_id as string | null;
    if (!sid || studentMeta[sid]) continue;
    studentMeta[sid] = { latestCategory: e.category as string, latestText: (e.description as string) || (e.subtype as string) || null };
  }

  const attentionCases: DevAttentionCase[] = (casesRes.data ?? []).map((c) => {
    const reasons = (c.reasons as Array<{ factor?: string; detail?: string }>) ?? [];
    const top = reasons[0] ?? {};
    const meta = FACTOR_META[top.factor ?? ""] ?? { label: "Cần hỗ trợ", tone: "warning" };
    return {
      id: c.id as string,
      student_id: c.student_id as string,
      student_name: nameById.get(c.student_id as string) ?? "Học sinh",
      reason: top.detail ?? "Cần theo dõi thêm",
      categoryLabel: meta.label,
      categoryTone: meta.tone,
    };
  });

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-conduct" title="Rèn luyện" description="Ghi nhận việc tốt và vi phạm, nhận xét gửi gia đình" />
      <DevelopmentBoard
        classId={classId}
        students={students}
        studentGenders={studentGenders}
        groups={groups}
        rules={rules.map((r) => ({ id: r.id, name: r.name, category: r.category, allowed_scope: r.allowed_scope, default_points: r.default_points, min_points: r.min_points, max_points: r.max_points }))}
        stats={stats}
        attentionCases={attentionCases}
        studentMeta={studentMeta}
      />
    </div>
  );
}
