import type { SupabaseClient } from "@supabase/supabase-js";
import {
  urgentCaseTasks,
  attendanceHeadline,
  classAverageNote,
  classAverageAcrossSubjects,
  type ClassAverageSubject,
  filterSubjectsByLevel,
  normalizeEducationLevel,
  ATTENDANCE_SESSION_CODES,
  summarizeAttendance,
  rankGroups,
  resolveTxCount,
  type AttendanceStatus,
  type LedgerEntry,
} from "@soanday/domain";
import { currentTerm } from "./school-year.js";
import { readGradeEntries } from "./paged-read.js";

/**
 * Server-side dashboard aggregate for the overview screen (docs/16, mockup 01).
 * One call gathers every KPI and panel the "Class Command Center" shows —
 * densely, like the mockup — instead of a dozen client requests. Everything is
 * RLS-scoped to the class and derived from real records (no fabricated trends);
 * a brand-new class yields zeros/empties rather than throwing.
 */

const DAY_MS = 86_400_000;

export interface TodayTask {
  key: string;
  label: string;
  detail: string;
  count: number;
  tone: "danger" | "warning" | "success" | "info";
  /** Đường dẫn tương đối tới chỗ xử lý việc này. */
  href: string;
}

export interface AttentionCaseView {
  id: string;
  student_id: string;
  student_name: string;
  /** Để avatar vẽ tay đúng giới tính; cùng một em phải ra cùng một ảnh ở mọi màn. */
  gender: string | null;
  initials: string;
  reason: string;
  categoryLabel: string;
  categoryTone: "danger" | "warning" | "info" | "violet";
  risk_level: string;
  risk_score: number;
}

export interface RecentActivity {
  id: string;
  title: string;
  subtitle: string;
  timeLabel: string;
  category: string;
  points_delta: number | null;
}

export interface OverviewData {
  studentCount: number;
  classAverage: number | null;
  attendanceToday: {
    present: number;
    absent: number;
    late: number;
    total: number;
    presentRate: number;
    attendedRate: number;
    absentRate: number;
    lateRate: number;
  } | null;
  attendanceTrendPct: number | null;
  competitionTotal: number;
  competitionTrend: number;
  todayTasks: TodayTask[];
  /** Tin vui trong tuần — tách khỏi việc cần làm. */
  goodNews: TodayTask[];
  attendanceHeadline: { value: string; hint: string; todayLine: string };
  classAverageNote: string;
  attentionCases: AttentionCaseView[];
  groupRanking: Array<{ id: string; name: string; total: number }>;
  groupMaxTotal: number;
  recentEvents: RecentActivity[];
  insights: string[];
  todayIso: string;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const last = parts[parts.length - 1] ?? "";
  const prev = parts.length > 1 ? parts[parts.length - 2] ?? "" : "";
  return `${prev.charAt(0)}${last.charAt(0)}`.toUpperCase() || last.charAt(0).toUpperCase();
}

const FACTOR_META: Record<string, { label: string; tone: AttentionCaseView["categoryTone"] }> = {
  academic: { label: "Học lực", tone: "danger" },
  attendance: { label: "Chuyên cần", tone: "warning" },
  missing: { label: "Bài tập", tone: "info" },
  behavior: { label: "Hành vi", tone: "violet" },
  contact: { label: "Liên hệ", tone: "info" },
};

function relativeTime(iso: string, today: Date): string {
  const d = new Date(iso);
  const days = Math.floor((today.getTime() - d.getTime()) / DAY_MS);
  if (days <= 0) return "Hôm nay";
  if (days === 1) return "Hôm qua";
  if (days < 7) return `${days} ngày trước`;
  return d.toLocaleDateString("vi-VN");
}

const CATEGORY_LABEL: Record<string, string> = {
  achievement: "Thành tích",
  violation: "Vi phạm",
  reminder: "Nhắc nhở",
  improvement: "Tiến bộ",
  behavior: "Hành vi",
  comment: "Nhận xét",
  // Thiếu khoá này thì dòng hoạt động hiện thẳng chữ "competition" lên màn hình của giáo viên.
  competition: "Thi đua",
};

export async function getClassOverview(db: SupabaseClient, classId: string): Promise<OverviewData> {
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const weekAgoIso = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const twoWeeksAgoIso = new Date(now.getTime() - 14 * DAY_MS).toISOString();
  const twoWeeksAgoDay = twoWeeksAgoIso.slice(0, 10);

  const [membersRes, sessionRes, eventsRes, casesRes, groupsRes, sessions14Res, gradebooksRes] =
    await Promise.all([
      db.from("homeroom_class_memberships").select("student_id").eq("class_id", classId).eq("status", "active"),
      // Mọi mã buổi, không riêng `day`: lớp điểm danh theo tiết thì lọc theo `day` sẽ không bao giờ thấy gì.
      db.from("homeroom_attendance_sessions").select("id, session_code").eq("class_id", classId).eq("attendance_date", todayIso).order("created_at", { ascending: false }),
      db.from("homeroom_events").select("id, description, subtype, category, occurred_at, points_delta, group_id, student_id, target_scope, reversed_event_id, source").eq("class_id", classId).order("occurred_at", { ascending: false }).limit(300),
      db.from("homeroom_alert_cases").select("id, student_id, risk_level, risk_score, reasons, status, first_detected_at").eq("class_id", classId).neq("status", "resolved").order("risk_score", { ascending: false }).limit(3),
      db.from("homeroom_groups").select("id, name").eq("class_id", classId).order("sort_order"),
      db.from("homeroom_attendance_sessions").select("id, attendance_date").eq("class_id", classId).gte("attendance_date", twoWeeksAgoDay),
      // Chỉ học kỳ đang diễn ra. Lấy cả năm thì bảng điểm HK2 (chưa học) luôn
      // trống, và điểm trung bình lớp vĩnh viễn không tính được.
      db.from("homeroom_gradebooks").select("id, subject_id, engine, annual_periods, homeroom_grade_columns(id, kind, sequence_no)").eq("class_id", classId).eq("term", currentTerm()),
    ]);

  const studentIds = (membersRes.data ?? []).map((m) => m.student_id as string);
  const studentCount = studentIds.length;

  // Resolve student names (for attention avatars + names).
  const nameById = new Map<string, string>();
  const genderById = new Map<string, string | null>();
  if (studentIds.length > 0) {
    const { data: students } = await db.from("homeroom_students").select("id, full_name, gender").in("id", studentIds);
    for (const s of students ?? []) {
      nameById.set(s.id as string, s.full_name as string);
      genderById.set(s.id as string, (s.gender as string | null) ?? null);
    }
  }

  // ---- Today's attendance ----
  let attendanceToday: OverviewData["attendanceToday"] = null;
  let todayAbsent = 0;
  // Buổi gần nhất trong ngày đại diện cho "hôm nay"; lớp điểm danh nhiều tiết
  // thì cộng dồn sẽ đếm một em nhiều lần.
  const todaySession = (sessionRes.data ?? [])[0] ?? null;
  const todaySessionLabel = todaySession
    ? ATTENDANCE_SESSION_CODES.find((option) => option.code === todaySession.session_code)?.label ?? null
    : null;
  if (todaySession?.id) {
    const { data: records } = await db.from("homeroom_attendance_records").select("status").eq("session_id", todaySession.id as string);
    if (records && records.length > 0) {
      const s = summarizeAttendance(records.map((r) => r.status as AttendanceStatus));
      const absent = s.excusedAbsent + s.unexcusedAbsent;
      todayAbsent = absent;
      attendanceToday = {
        present: s.present,
        absent,
        late: s.late,
        total: s.total,
        // Hai tỉ lệ khác nhau, và phải khác nhau:
        // `presentRate` đi kèm con số "Có mặt" nên chỉ đếm em có mặt đúng giờ —
        // trước đây ô này ghi "37 · Có mặt · 100,0%" vì nó mượn tỉ lệ đã tính cả
        // em đi muộn. `attendedRate` mới là chuyên cần: đến lớp hay không.
        presentRate: s.total ? s.present / s.total : 0,
        attendedRate: s.presentRate,
        absentRate: s.total ? absent / s.total : 0,
        lateRate: s.total ? s.late / s.total : 0,
      };
    }
  }

  // ---- Attendance trend: present rate this week vs previous week ----
  let attendanceTrendPct: number | null = null;
  // Đi muộn vẫn là có mặt: chuyên cần đo "có đến lớp hay không", không đo đúng giờ.
  let weekPresent = 0;
  let weekTotal = 0;
  let weekSessions = 0;
  const sessions14 = sessions14Res.data ?? [];
  if (sessions14.length > 0) {
    const ids = sessions14.map((s) => s.id as string);
    const { data: recs } = await db.from("homeroom_attendance_records").select("status, session_id").in("session_id", ids);
    const dateBySession = new Map(sessions14.map((s) => [s.id as string, s.attendance_date as string]));
    const cutoff = weekAgoIso.slice(0, 10);
    const thisWeek: AttendanceStatus[] = [];
    const lastWeek: AttendanceStatus[] = [];
    for (const r of recs ?? []) {
      const date = dateBySession.get(r.session_id as string) ?? "";
      (date >= cutoff ? thisWeek : lastWeek).push(r.status as AttendanceStatus);
    }
    if (thisWeek.length && lastWeek.length) {
      const a = summarizeAttendance(thisWeek).presentRate;
      const b = summarizeAttendance(lastWeek).presentRate;
      attendanceTrendPct = Math.round((a - b) * 1000) / 10;
    }
    if (thisWeek.length) {
      const week = summarizeAttendance(thisWeek);
      weekPresent = week.present + week.late;
      weekTotal = week.total;
      weekSessions = sessions14.filter((session) => String(session.attendance_date) >= cutoff).length;
    }
  }

  // ---- Competition ledger ----
  const events = eventsRes.data ?? [];
  const ledger: LedgerEntry[] = events.map((e) => ({
    id: e.id as string,
    targetScope: e.target_scope as "student" | "group" | "class",
    studentId: (e.student_id as string) ?? null,
    groupId: (e.group_id as string) ?? null,
    pointsDelta: (e.points_delta as number) ?? null,
    occurredAt: e.occurred_at as string,
    reversedEventId: (e.reversed_event_id as string) ?? null,
  }));
  const competitionTotal = ledger.reduce((sum, e) => sum + (e.pointsDelta ?? 0), 0);
  const competitionTrend = ledger
    .filter((e) => e.occurredAt >= weekAgoIso)
    .reduce((sum, e) => sum + (e.pointsDelta ?? 0), 0);

  const groupNameById = new Map((groupsRes.data ?? []).map((g) => [g.id as string, g.name as string]));
  const groupRanking = rankGroups(ledger).map((r) => ({ id: r.id, name: groupNameById.get(r.id) ?? "Tổ", total: r.total }));
  const groupMaxTotal = Math.max(1, ...groupRanking.map((g) => Math.abs(g.total)));

  // ---- Numeric class average (policy formula; primary/remark-only are excluded) ----
  // Tính theo TỪNG môn rồi mới gộp — xem `classAverageAcrossSubjects`.
  const averageSubjects: ClassAverageSubject[] = [];
  for (const row of gradebooksRes.data ?? []) {
    const gb = row as Record<string, unknown>;
    if (gb.engine !== "SECONDARY_NUMERIC") continue;
    const subjectId = gb.subject_id ? String(gb.subject_id) : null;
    if (!subjectId) continue;
    const cols = (gb.homeroom_grade_columns as Array<{ id: string; kind: string; sequence_no: number | null }> | null) ?? [];
    averageSubjects.push({
      subjectId,
      // Số cột TX của RIÊNG môn này; dùng chung một con số cho mọi môn là sai,
      // vì môn 35 tiết chỉ có 2 cột TX còn môn 140 tiết có 4.
      txCount: resolveTxCount(gb.annual_periods == null ? null : Number(gb.annual_periods)),
      columns: cols.map((c) => ({ id: c.id, kind: String(c.kind ?? "REGULAR"), sequenceNo: c.sequence_no == null ? null : Number(c.sequence_no) })),
    });
  }

  const scoreByStudent = new Map<string, Map<string, number | null>>();
  const allColumnIds = averageSubjects.flatMap((subject) => subject.columns.map((column) => column.id));
  if (allColumnIds.length > 0 && studentIds.length > 0) {
    // Phải đọc theo trang: 12 môn × 6 cột × 38 em là ~2.200 ô, vượt mức 1.000
    // hàng mà PostgREST trả về trong im lặng. Xem `readGradeEntries`.
    for (const e of await readGradeEntries(db, allColumnIds)) {
      const scores = scoreByStudent.get(e.student_id) ?? new Map<string, number | null>();
      scores.set(e.grade_column_id, e.score);
      scoreByStudent.set(e.student_id, scores);
    }
  }

  const { average: classAverage, incompleteSubjectIds } = classAverageAcrossSubjects({
    studentIds,
    subjects: averageSubjects,
    scoreAt: (studentId, columnId) => scoreByStudent.get(studentId)?.get(columnId) ?? null,
  });

  // ---- "Hôm nay cần chú ý" tasks ----
  // Không còn việc "Bài chưa chấm": chức năng Bài tập & Chấm bài đã gỡ khỏi Sổ
  // chủ nhiệm, nên việc đó sẽ dẫn tới một trang không tồn tại. Bỏ luôn cả truy
  // vấn homeroom_assignments vì nó chỉ phục vụ con số đó.
  // Groups penalized this week (net negative).
  const groupNetWeek = new Map<string, number>();
  for (const e of ledger) {
    if (e.groupId && e.occurredAt >= weekAgoIso) groupNetWeek.set(e.groupId, (groupNetWeek.get(e.groupId) ?? 0) + (e.pointsDelta ?? 0));
  }
  const penalizedGroups = [...groupNetWeek.entries()].filter(([, v]) => v < 0);
  // Students improved this week (distinct students with an improvement/achievement event).
  const improvedStudents = new Set(
    events.filter((e) => e.occurred_at >= weekAgoIso && (e.category === "improvement" || e.category === "achievement") && e.student_id).map((e) => e.student_id as string),
  );

  // ---- Việc cần xử lý ----
  // Hồ sơ đang mở ĐỨNG ĐẦU. Trước đây ô này chỉ gồm học sinh nghỉ trong ngày,
  // nên nó báo "không có việc nào cần xử lý gấp" trong khi ba hồ sơ rủi ro vẫn mở
  // và chưa ai ghi một lần can thiệp nào.
  const caseRows = casesRes.data ?? [];
  const caseIds = caseRows.map((row) => row.id as string);
  const interventionCountByCase = new Map<string, number>();
  if (caseIds.length > 0) {
    const { data: interventions } = await db
      .from("homeroom_interventions").select("case_id").in("case_id", caseIds);
    for (const row of interventions ?? []) {
      const key = row.case_id as string;
      interventionCountByCase.set(key, (interventionCountByCase.get(key) ?? 0) + 1);
    }
  }
  const urgent = urgentCaseTasks(
    caseRows.map((row) => ({
      id: row.id as string,
      studentId: row.student_id as string,
      studentName: nameById.get(row.student_id as string) ?? "Học sinh",
      riskLevel: String(row.risk_level ?? "low"),
      openedAtIso: String(row.first_detected_at ?? now.toISOString()),
      interventionCount: interventionCountByCase.get(row.id as string) ?? 0,
    })),
    now.toISOString(),
  );

  const todayTasks: TodayTask[] = urgent.map((task) => ({
    key: task.key,
    label: task.label,
    detail: task.detail,
    count: task.daysOpen,
    tone: task.tone,
    href: `can-chu-y?case=${task.id}`,
  }));
  if (todayAbsent > 0) todayTasks.push({ key: "absent", label: "Học sinh nghỉ", detail: `Có ${todayAbsent} học sinh nghỉ học hôm nay`, count: todayAbsent, tone: "danger", href: "diem-danh" });
  if (penalizedGroups.length > 0) {
    const [gid, net] = penalizedGroups[0]!;
    todayTasks.push({ key: "penalty", label: "Tổ bị trừ điểm", detail: `${groupNameById.get(gid) ?? "Tổ"} bị trừ ${Math.abs(net)} điểm trong tuần`, count: penalizedGroups.length, tone: "warning", href: "thi-dua" });
  }

  // Tin vui tách hẳn khỏi việc cần làm — "học sinh tiến bộ" không phải việc phải xử lý.
  const goodNews: TodayTask[] = [];
  if (improvedStudents.size > 0) goodNews.push({ key: "improved", label: "Học sinh tiến bộ", detail: `${improvedStudents.size} học sinh có tiến bộ trong tuần`, count: improvedStudents.size, tone: "success", href: "ren-luyen" });

  // ---- Attention cases (avatar + reason + category) ----
  const attentionCases: AttentionCaseView[] = (casesRes.data ?? []).map((c) => {
    const reasons = (c.reasons as Array<{ factor?: string; detail?: string }>) ?? [];
    const top = reasons[0] ?? {};
    const meta = FACTOR_META[top.factor ?? ""] ?? { label: "Cần hỗ trợ", tone: "warning" as const };
    const name = nameById.get(c.student_id as string) ?? "Học sinh";
    return {
      id: c.id as string,
      student_id: c.student_id as string,
      student_name: name,
      gender: genderById.get(c.student_id as string) ?? null,
      initials: initials(name),
      reason: top.detail ?? "Cần theo dõi thêm",
      categoryLabel: meta.label,
      categoryTone: meta.tone,
      risk_level: c.risk_level as string,
      risk_score: c.risk_score as number,
    };
  });

  // ---- Recent activity (icon + subtitle + relative time) ----
  const recentEvents: RecentActivity[] = events.slice(0, 6).map((e) => {
    const cat = e.category as string;
    const studentName = e.student_id ? nameById.get(e.student_id as string) : null;
    const title = (e.description as string) || CATEGORY_LABEL[cat] || cat;
    const subtitleParts = [CATEGORY_LABEL[cat] ?? cat];
    if (studentName) subtitleParts.push(studentName);
    else if (e.subtype) subtitleParts.push(e.subtype as string);
    return {
      id: e.id as string,
      title,
      subtitle: subtitleParts.join(" · "),
      timeLabel: relativeTime(e.occurred_at as string, now),
      category: cat,
      points_delta: (e.points_delta as number) ?? null,
    };
  });

  // ---- Deterministic weekly insights (shown by default; AI is separate) ----
  const insights: string[] = [];
  if (attendanceToday) insights.push(`Chuyên cần hôm nay đạt ${(attendanceToday.attendedRate * 100).toFixed(1)}%${attendanceTrendPct !== null ? `, ${attendanceTrendPct >= 0 ? "tăng" : "giảm"} ${Math.abs(attendanceTrendPct)}% so với tuần trước` : ""}.`);
  if (classAverage !== null) insights.push(`Điểm trung bình lớp hiện ở mức ${classAverage.toFixed(1)}.`);
  if (groupRanking[0]) insights.push(`${groupRanking[0].name} đang dẫn đầu thi đua với ${groupRanking[0].total} điểm.`);
  if (improvedStudents.size > 0 || todayAbsent > 0) insights.push(`Cần quan tâm: ${todayAbsent} học sinh nghỉ hôm nay, ${attentionCases.length} học sinh trong danh sách cần chú ý.`);

  // Tên môn còn trống điểm, để dòng chú thích nói được đi đâu mà sửa.
  const missingSubjectIds = [...new Set(incompleteSubjectIds)];
  let missingSubjects: string[] = [];
  if (missingSubjectIds.length > 0) {
    // Lọc theo cấp học giống hệt màn Xếp loại. Thiếu bước này thì Tổng quan
    // báo thiếu bảy môn còn Xếp loại báo ba — hai màn nói hai con số khác nhau
    // về cùng một lớp, và có môn giáo viên không nhập điểm được.
    const { data: classRow } = await db
      .from("homeroom_classes").select("education_level").eq("id", classId).maybeSingle();
    const { data: subjectRows } = await db.from("subjects").select("name_vi").in("id", missingSubjectIds);
    missingSubjects = filterSubjectsByLevel(
      (subjectRows ?? []).map((row) => ({ name_vi: String(row.name_vi) })),
      normalizeEducationLevel(classRow?.education_level),
    )
      .map((row) => row.name_vi)
      .sort((a, b) => a.localeCompare(b, "vi"));
  }

  return {
    studentCount,
    classAverage,
    classAverageNote: classAverageNote(classAverage, missingSubjects),
    attendanceHeadline: attendanceHeadline({
      weekPresent,
      weekTotal,
      weekSessions,
      todayTaken: attendanceToday !== null,
      todaySessionLabel,
    }),
    goodNews,
    attendanceToday,
    attendanceTrendPct,
    competitionTotal,
    competitionTrend,
    todayTasks,
    attentionCases,
    groupRanking,
    groupMaxTotal,
    recentEvents,
    insights,
    todayIso,
  };
}
