import Link from "next/link";
import {
  Users, CalendarCheck, GraduationCap, Trophy, Bell, UserMinus, ClipboardList,
  TriangleAlert, TrendingUp, Award, Flag, MessageSquare, Activity, ChevronRight,
} from "../../../../../components/ui/icons.js";
import type { LucideIcon } from "../../../../../components/ui/icons.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getClassOverview, type TodayTask, type AttentionCaseView, type RecentActivity } from "../../../../../lib/homeroom/overview.js";
import { Card } from "../../../../../components/ui/card.js";
import { StatStrip } from "../../../../../components/homeroom/stat-strip.js";
import { Chip } from "../../../../../components/homeroom/chips.js";
import { EmptyState } from "../../../../../components/homeroom/empty-state.js";
import { buttonClassName } from "../../../../../components/ui/button.js";
import { WeeklySummaryCard } from "../../../../../components/homeroom/weekly-summary-card.js";
import { StudentAvatar } from "../../../../../components/homeroom/student-avatar.js";

export const dynamic = "force-dynamic";

export default async function OverviewPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const data = await getClassOverview(supabase, classId);
  const base = `/so-chu-nhiem/${classId}`;

  if (data.studentCount === 0) {
    return (
      <EmptyState
        icon={<Users className="h-6 w-6" aria-hidden="true" />}
        title="Lớp chưa có học sinh"
        description="Thêm hoặc import học sinh để bắt đầu theo dõi chuyên cần, điểm số và thi đua."
        action={<Link href={`${base}/hoc-sinh`} className={buttonClassName("primary")}>Thêm học sinh</Link>}
      />
    );
  }

  const att = data.attendanceToday;
  const attTrend = data.attendanceTrendPct;

  return (
    <div className="flex flex-col gap-4">
      <StatStrip
        items={[
          {
            label: "Sĩ số",
            value: data.studentCount,
            hint: "Đang học",
            icon: <Users aria-hidden="true" />,
          },
          {
            // Con số chính là tỉ lệ 7 ngày, không phải riêng hôm nay: sáng nào
            // chưa điểm danh mà ô này trống thì nó vô dụng đúng lúc cần nhất.
            label: "Chuyên cần",
            value: data.attendanceHeadline.value,
            hint: `${data.attendanceHeadline.hint} · ${data.attendanceHeadline.todayLine}`,
            trend: attTrend === null || attTrend === 0 ? undefined : attTrend > 0 ? "up" : "down",
            icon: <CalendarCheck aria-hidden="true" />,
          },
          {
            label: "Điểm TB lớp",
            value: data.classAverage !== null ? data.classAverage.toFixed(1) : "—",
            hint: data.classAverageNote,
            icon: <GraduationCap aria-hidden="true" />,
          },
          {
            label: "Điểm thi đua",
            value: data.competitionTotal,
            hint: data.competitionTrend !== 0
              ? `${Math.abs(data.competitionTrend)} điểm trong tuần`
              : "Tổng điểm lớp",
            trend: data.competitionTrend === 0 ? undefined : data.competitionTrend > 0 ? "up" : "down",
            icon: <Trophy aria-hidden="true" />,
          },
        ]}
      />

      {/* Row 2 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Hôm nay cần chú ý */}
        <Card className="hr-panel-accent">
          <h2 className="flex items-center gap-2 text-base font-semibold text-ink-900">
            <Bell className="h-4 w-4 text-brand-500" aria-hidden="true" /> Hôm nay cần chú ý
          </h2>
          {data.todayTasks.length > 0 ? (
            <ul className="hr-rows mt-3">
              {data.todayTasks.map((t) => <TaskRow key={t.key} task={t} base={base} />)}
            </ul>
          ) : (
            // Câu này chỉ được nói khi thật sự không còn hồ sơ nào đang mở —
            // trước đây nó hiện cả khi ba em đang bị gắn cờ và chưa ai xử lý.
            <p className="mt-4 text-sm text-ink-500">
              Không còn hồ sơ nào đang mở và không có học sinh nghỉ hôm nay.
            </p>
          )}
          {data.goodNews.length > 0 ? (
            <ul className="hr-rows mt-3 border-t border-canvas-200 pt-3">
              {data.goodNews.map((t) => <TaskRow key={t.key} task={t} base={base} />)}
            </ul>
          ) : null}
        </Card>

        {/* Điểm danh hôm nay */}
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-ink-900">Điểm danh hôm nay</h2>
            <Link href={`${base}/diem-danh`} className="text-sm text-brand-600 hover:underline">Xem chi tiết</Link>
          </div>
          {att ? (
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <AttBlock n={att.present} label="Có mặt" pct={att.presentRate} tone="emerald" />
              <AttBlock n={att.absent} label="Nghỉ" pct={att.absentRate} tone="rose" />
              <AttBlock n={att.late} label="Đi muộn" pct={att.lateRate} tone="amber" />
            </div>
          ) : (
            <p className="mt-4 text-sm text-ink-500">Chưa điểm danh hôm nay. <Link href={`${base}/diem-danh`} className="text-brand-600 hover:underline">Điểm danh ngay</Link></p>
          )}
        </Card>

        {/* Học sinh cần hỗ trợ */}
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-ink-900">Học sinh cần hỗ trợ</h2>
            <Link href={`${base}/can-chu-y`} className="text-sm text-brand-600 hover:underline">Xem tất cả</Link>
          </div>
          {data.attentionCases.length > 0 ? (
            <ul className="hr-rows mt-3">
              {data.attentionCases.map((c) => <AttentionRow key={c.id} c={c} base={base} />)}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-ink-500">Không có học sinh nào cần chú ý.</p>
          )}
        </Card>
      </div>

      {/* Row 3 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Thi đua các tổ */}
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-ink-900">Thi đua các tổ</h2>
            <Link href={`${base}/thi-dua`} className="text-sm text-brand-600 hover:underline">Xem bảng điểm</Link>
          </div>
          {data.groupRanking.length > 0 ? (
            <ol className="hr-race mt-3">
              {data.groupRanking.map((g, i) => (
                <li key={g.id} className="hr-race-row">
                  <RankBadge rank={i + 1} />
                  <div className="min-w-0">
                    <div className="hr-race-name">
                      <span className="truncate">{g.name}</span>
                      <span>{g.total} điểm</span>
                    </div>
                    <div className="hr-bar">
                      <i style={{ width: `${Math.max(4, (Math.abs(g.total) / data.groupMaxTotal) * 100)}%` }} />
                    </div>
                  </div>
                  {i === 0 && g.total > 0 ? <Chip tone="success">Dẫn đầu</Chip> : <span />}
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-4 text-sm text-ink-500">Chưa có dữ liệu thi đua.</p>
          )}
        </Card>

        {/* Hoạt động gần đây */}
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-ink-900">Hoạt động gần đây</h2>
            <Link href={`${base}/ren-luyen`} className="text-sm text-brand-600 hover:underline">Xem tất cả</Link>
          </div>
          {data.recentEvents.length > 0 ? (
            <ul className="hr-rows mt-3">
              {data.recentEvents.map((e) => <ActivityRow key={e.id} e={e} />)}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-ink-500">Chưa có hoạt động nào được ghi nhận.</p>
          )}
        </Card>

        {/* AI tóm tắt tuần */}
        <WeeklySummaryCard classId={classId} initialInsights={data.insights} />
      </div>
    </div>
  );
}

const TASK_ICON: Record<TodayTask["tone"], LucideIcon> = {
  danger: UserMinus,
  warning: ClipboardList,
  success: TrendingUp,
  info: TriangleAlert,
};
const TASK_TONE: Record<TodayTask["tone"], string> = {
  danger: "hr-row-ico-bad",
  warning: "hr-row-ico-warn",
  success: "hr-row-ico-good",
  info: "",
};
function TaskRow({ task, base }: { task: TodayTask; base: string }) {
  const Icon = TASK_ICON[task.tone];
  return (
    <li>
      {/* Mỗi việc tự mang đường dẫn tới chỗ xử lý nó, kể cả tới đúng một hồ sơ
          học sinh — bảng tra theo `key` cố định không làm được điều đó. */}
      <Link href={`${base}/${task.href}`} className="hr-row">
        <span className={`hr-row-ico ${TASK_TONE[task.tone]}`}>
          <Icon aria-hidden="true" />
        </span>
        <span className="hr-row-body">
          <span className="hr-row-main">{task.label}</span>
          <span className="hr-row-sub">{task.detail}</span>
        </span>
        <span className="hr-row-num">{task.count}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-300" aria-hidden="true" />
      </Link>
    </li>
  );
}

const ATT_TONE: Record<string, { bg: string; text: string }> = {
  emerald: { bg: "bg-emerald-50", text: "text-emerald-600" },
  rose: { bg: "bg-rose-50", text: "text-rose-600" },
  amber: { bg: "bg-amber-50", text: "text-amber-600" },
};
function AttBlock({ n, label, pct, tone }: { n: number; label: string; pct: number; tone: string }) {
  const t = ATT_TONE[tone] ?? ATT_TONE.emerald!;
  return (
    <div className={`rounded-xl ${t.bg} p-3`}>
      <p className={`text-2xl font-semibold ${t.text}`}>{n}</p>
      <p className="text-xs font-medium text-ink-600">{label}</p>
      <p className="text-[11px] text-ink-400">{(pct * 100).toFixed(1)}%</p>
    </div>
  );
}

function AttentionRow({ c, base }: { c: AttentionCaseView; base: string }) {
  return (
    <li className="hr-row">
      <StudentAvatar seed={c.student_id} name={c.student_name} gender={c.gender} size="md" />
      <span className="hr-row-body">
        <Link href={`${base}/hoc-sinh/${c.student_id}`} className="hr-row-main hover:underline">{c.student_name}</Link>
        <span className="hr-row-sub">{c.reason}</span>
      </span>
      <Chip tone={c.categoryTone}>{c.categoryLabel}</Chip>
    </li>
  );
}

/** Huy chương vẽ tay để đổi màu theo tông của lớp; icon dựng sẵn thì không. */
function RankBadge({ rank }: { rank: number }) {
  const disc = ["#e3b53f", "#c3ccd4", "#d8a879"][rank - 1];
  const ink = ["#5a3f06", "#4a535a", "#5c3b1c"][rank - 1];
  if (!disc) {
    return (
      <svg className="hr-medal" viewBox="0 0 40 40" role="img" aria-label={`Hạng ${rank}`}>
        <circle cx="20" cy="24" r="11.5" fill="none" stroke="var(--hr-line)" strokeWidth="2.5" />
        <text x="20" y="28.5" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--hr-ink-faint)">{rank}</text>
      </svg>
    );
  }
  return (
    <svg className="hr-medal" viewBox="0 0 40 40" role="img" aria-label={`Hạng ${rank}`}>
      <path d="M13 4h14l-4 11h-6z" fill="var(--hr-accent)" opacity={rank === 1 ? 1 : rank === 2 ? 0.7 : 0.55} />
      <circle cx="20" cy="24" r="13" fill={disc} />
      <circle cx="20" cy="24" r="9.5" fill="none" stroke="#ffffff" strokeOpacity=".55" strokeWidth="2" />
      <text x="20" y="28.5" textAnchor="middle" fontSize="13" fontWeight="700" fill={ink}>{rank}</text>
    </svg>
  );
}

const ACT_ICON: Record<string, LucideIcon> = {
  achievement: Award,
  violation: Flag,
  behavior: Flag,
  reminder: Bell,
  improvement: TrendingUp,
  comment: MessageSquare,
};
function ActivityRow({ e }: { e: RecentActivity }) {
  const Icon = ACT_ICON[e.category] ?? Activity;
  return (
    <li className="hr-row">
      <span className="hr-row-ico">
        <Icon aria-hidden="true" />
      </span>
      <span className="hr-row-body">
        <span className="hr-row-main">{e.title}</span>
        <span className="hr-row-sub">{e.subtitle}</span>
      </span>
      <span className="shrink-0 text-right">
        {e.points_delta ? (
          <span className={`block text-sm font-semibold ${e.points_delta > 0 ? "text-emerald-600" : "text-rose-600"}`}>
            {e.points_delta > 0 ? "+" : ""}{e.points_delta}
          </span>
        ) : null}
        <span className="block text-xs text-ink-400">{e.timeLabel}</span>
      </span>
    </li>
  );
}
