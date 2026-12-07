"use client";

import React, { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { vietnamDateOf, vietnamTimeOf } from "@soanday/domain";
import { queryKeys } from "../../../lib/client-data/query-keys.js";
import type { DashboardTodayData } from "../../../lib/dashboard/today-model.js";
import type { LinkableSession, TodoEntryLabel } from "../../../lib/todos/model.js";
import { TodoUiProvider } from "../../todos/todo-ui.js";
import { RecentLessons, type RecentLesson } from "../recent-lessons.js";
import { HomeroomCard } from "./homeroom-card.js";
import { ScheduleCard } from "./schedule-card.js";
import { TodayHero, type Gender } from "./today-hero.js";
import { TodayStrip } from "./today-strip.js";
import { TodoCard } from "./todo-card.js";
import { WeekCard } from "./week-card.js";

async function fetchToday(classId: string | null): Promise<DashboardTodayData> {
  const url = classId ? `/api/dashboard/today?class=${encodeURIComponent(classId)}` : "/api/dashboard/today";
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("dashboard_today_failed");
  return response.json() as Promise<DashboardTodayData>;
}

/** Giờ Việt Nam, nhảy mỗi 30 giây — để đếm ngược và vạch "bây giờ" tự trôi. */
function useVietnamClock(): { now: string; today: string } {
  const read = () => { const clock = new Date(); return { now: vietnamTimeOf(clock), today: vietnamDateOf(clock) }; };
  const [value, setValue] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => setValue(read()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return value;
}

function SkeletonBlock({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-2xl bg-canvas-200 motion-reduce:animate-none ${className}`} />;
}

export function TodayCenter({
  greetingName, gender, recentLessons, recentLessonsError,
}: {
  greetingName: string;
  gender: Gender;
  recentLessons: RecentLesson[];
  recentLessonsError: boolean;
}) {
  const [classId, setClassId] = useState<string | null>(null);
  const client = useQueryClient();
  const clock = useVietnamClock();
  const query = useQuery({
    queryKey: queryKeys.dashboardToday(classId),
    queryFn: () => fetchToday(classId),
    placeholderData: keepPreviousData,
    // Việc có thể được sửa ở tab khác; làm mới nhẹ mỗi 5 phút.
    refetchInterval: 5 * 60_000,
  });
  const data = query.data;

  // Qua nửa đêm khi tab vẫn mở: "hôm nay" của dữ liệu đã cũ.
  useEffect(() => {
    if (data && data.today !== clock.today) void client.invalidateQueries({ queryKey: queryKeys.dashboardTodayRoot });
  }, [client, clock.today, data]);

  const sessions = useMemo<LinkableSession[]>(() => data?.upcomingSessions ?? [], [data]);
  const entries = useMemo<Record<string, TodoEntryLabel>>(() => {
    if (!data) return {};
    const merged: Record<string, TodoEntryLabel> = { ...data.entries };
    for (const session of [...data.todaySessions, ...data.tomorrowSessions, ...data.upcomingSessions]) {
      merged[session.entryId] ??= {
        entryId: session.entryId, title: session.title, classLabel: session.classLabel, kind: session.kind,
        room: session.room, startTime: session.startTime, periodLabel: session.periodLabel,
      };
    }
    return merged;
  }, [data]);
  const classOptions = useMemo(() => {
    if (!data) return [];
    return [...new Set([...data.teachingClasses.map((klass) => klass.label), ...data.homeroomClasses.map((klass) => klass.name)])];
  }, [data]);

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-5" aria-busy="true" aria-label="Đang tải hôm nay">
        <SkeletonBlock className="h-56" />
        <SkeletonBlock className="h-24" />
        <div className="grid gap-5 lg:grid-cols-2"><SkeletonBlock className="h-80" /><SkeletonBlock className="h-80" /></div>
      </div>
    );
  }

  if (!data) {
    return (
      <div role="alert" className="rounded-2xl border border-soft bg-canvas-50 p-6 text-center shadow-card">
        <p className="font-semibold text-ink-900">Không tải được lịch dạy và việc cần làm hôm nay.</p>
        <button type="button" onClick={() => void query.refetch()} className="mt-3 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
          Thử lại
        </button>
      </div>
    );
  }

  // Dùng giờ đồng hồ trình duyệt khi còn cùng ngày với dữ liệu; lệch ngày thì giữ giờ máy chủ tới lúc tải lại.
  const now = data.today === clock.today ? clock.now : data.now;

  return (
    <TodoUiProvider today={data.today} todos={data.todos} entries={entries} sessions={sessions} classOptions={classOptions}>
      <div className="flex flex-col gap-5">
        <TodayHero greetingName={greetingName} gender={gender} data={data} now={now} todos={data.todos} />
        <TodayStrip data={data} />
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
          <ScheduleCard data={data} now={now} todos={data.todos} />
          <TodoCard data={data} todos={data.todos} />
        </div>
        <HomeroomCard data={data} onSelectClass={setClassId} />
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <WeekCard data={data} />
          <RecentLessons lessons={recentLessons.slice(0, 4)} error={recentLessonsError} />
        </div>
      </div>
    </TodoUiProvider>
  );
}
