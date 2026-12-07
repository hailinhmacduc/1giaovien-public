import { CalendarCheck, GraduationCap, Trophy, Award, Bell } from "../../../../../components/ui/icons.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getWeeklyClassSummary, getOrCreateMeeting, weekStartOf, weekEndOf } from "../../../../../lib/homeroom/weekly-meeting.js";
import { Card } from "../../../../../components/ui/card.js";
import { KpiCard } from "../../../../../components/homeroom/kpi-card.js";
import { WeeklyMeetingEditor } from "../../../../../components/homeroom/weekly-meeting-editor.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

interface AgendaSection { title: string; duration_minutes: number; bullets: string[] }
interface ChecklistItem { text: string; done: boolean }

export default async function WeeklyMeetingPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ week?: string }>;
}) {
  const { classId } = await params;
  const { week: weekParam } = await searchParams;
  const week = weekParam || weekStartOf();
  const supabase = await createServerSupabase();

  const [summary, meeting] = await Promise.all([
    getWeeklyClassSummary(supabase, classId, week),
    getOrCreateMeeting(supabase, classId, week),
  ]);

  const agenda = (meeting.agenda_content as { sections?: AgendaSection[] })?.sections ?? [];
  const checklist = (meeting.checklist as ChecklistItem[]) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader
        spot="spot-meeting"
        title="Sinh hoạt lớp"
        description={`Tuần ${week} – ${weekEndOf(week)}`}
      />

      {/* KPI row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard icon={<CalendarCheck className="h-5 w-5" />} label="Chuyên cần" value={summary.attendance ? `${(summary.attendance.presentRate * 100).toFixed(1)}%` : "—"} hint={summary.attendance ? `${summary.attendance.present}/${summary.attendance.total} có mặt` : "Chưa có dữ liệu"} />
        <KpiCard icon={<GraduationCap className="h-5 w-5" />} label="Học tập (TB)" value={summary.studyAverage ?? "—"} hint="Điểm trung bình" />
        <KpiCard icon={<Trophy className="h-5 w-5" />} label="Thi đua tuần" value={summary.competitionDelta} hint="Điểm cộng/trừ trong tuần" />
        <KpiCard icon={<Award className="h-5 w-5" />} label="Sự kiện" value={summary.events.length} hint="Trong tuần" />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Weekly summary */}
        <Card className="lg:col-span-1">
          <h2 className="text-base font-semibold text-ink-900">Tổng kết tuần</h2>
          <SummaryBlock icon={<Award className="h-4 w-4 text-emerald-600" />} title="Khen thưởng" items={summary.highlights} empty="Chưa có thành tích ghi nhận" />
          <SummaryBlock icon={<Bell className="h-4 w-4 text-amber-600" />} title="Nhắc nhở" items={summary.reminders} empty="Không có nhắc nhở" />
        </Card>

        {/* Agenda editor */}
        <div className="lg:col-span-2">
          <WeeklyMeetingEditor
            classId={classId}
            week={week}
            initialAgenda={agenda}
            initialChecklist={checklist}
            initialStatus={meeting.status}
          />
        </div>
      </div>

      {/* Recent activity */}
      <Card>
        <h2 className="text-base font-semibold text-ink-900">Hoạt động lớp trong tuần</h2>
        {summary.events.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {summary.events.map((e) => (
              <li key={e.id} className="flex items-center justify-between text-sm">
                <span className="text-ink-700">{e.description ?? e.category}{e.who ? <span className="text-ink-500"> — {e.who}</span> : null}</span>
                <span className="text-ink-400">{new Date(e.occurred_at).toLocaleDateString("vi-VN")}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-ink-500">Chưa có hoạt động nào trong tuần.</p>
        )}
      </Card>
    </div>
  );
}

function SummaryBlock({ icon, title, items, empty }: { icon: React.ReactNode; title: string; items: string[]; empty: string }) {
  return (
    <div className="mt-3">
      <p className="flex items-center gap-2 text-sm font-medium text-ink-800">{icon} {title}</p>
      {items.length > 0 ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-6 text-sm text-ink-600">
          {items.map((it, i) => <li key={i}>{it}</li>)}
        </ul>
      ) : (
        <p className="mt-1 pl-6 text-sm text-ink-400">{empty}</p>
      )}
    </div>
  );
}
