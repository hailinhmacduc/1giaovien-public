"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import type { EducationLevelCode } from "@soanday/db";
import { Card } from "../ui/card.js";
import { PageLoadingSkeleton } from "../ui/page-loading-skeleton.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { TodayCenter } from "./today/today-center.js";
import { AiAssistantCard } from "./ai-assistant-card.js";
import { SuggestionsCard } from "./suggestions-card.js";
import { CurriculumUpdatesCard } from "./curriculum-updates-card.js";
import { CommunityCta } from "./community-cta.js";

type DashboardData = {
  greetingName: string;
  gender: "male" | "female" | "other" | null;
  educationLevels: Array<{ code: EducationLevelCode; name_vi: string }>;
  grades: Array<{ id: number; education_level_code: EducationLevelCode; name_vi: string }>;
  subjects: Array<{ id: string; name_vi: string }>;
  recentLessons: Array<{ id: string; title: string; status: string; updated_at: string }>;
  recentLessonsError: boolean;
  totalLessons: number;
  totalLessonsError: boolean;
};

async function fetchDashboard(): Promise<DashboardData> {
  const response = await fetch("/api/dashboard", { cache: "no-store" });
  if (!response.ok) throw new Error("dashboard_load_failed");
  return response.json() as Promise<DashboardData>;
}

export function DashboardPage() {
  const { data, error, isPending } = useQuery({ queryKey: queryKeys.dashboard, queryFn: fetchDashboard });

  if (isPending) return <PageLoadingSkeleton layout="dashboard" label="Đang tải tổng quan" />;
  if (error || !data) return <Card><p role="alert" className="py-6 text-center text-sm text-red-600">Không tải được tổng quan. Vui lòng tải lại trang.</p></Card>;

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0">
        <TodayCenter
          greetingName={data.greetingName}
          gender={data.gender}
          recentLessons={data.recentLessons}
          recentLessonsError={data.recentLessonsError}
        />
      </div>
      <div className="flex flex-col gap-6">
        <AiAssistantCard />
        <SuggestionsCard />
        <CurriculumUpdatesCard />
        <CommunityCta />
      </div>
    </div>
  );
}
