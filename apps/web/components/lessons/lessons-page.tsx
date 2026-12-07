"use client";

import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Card } from "../ui/card.js";
import { buttonClassName } from "../ui/button.js";
import { PageLoadingSkeleton } from "../ui/page-loading-skeleton.js";
import { formatLessonStatus, formatUpdatedAt } from "../../lib/lesson-format.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { LessonLibrary, type LessonLibraryItem } from "./lesson-library.js";

type LessonResponse = { items: Array<{ id: string; title: string; status: string; updated_at: string }> };

async function fetchLessons(): Promise<LessonResponse> {
  const response = await fetch("/api/lesson-plans", { cache: "no-store" });
  if (!response.ok) throw new Error("lessons_load_failed");
  return response.json() as Promise<LessonResponse>;
}

export function LessonsPage() {
  const { data, error, isPending } = useQuery({ queryKey: queryKeys.lessons, queryFn: fetchLessons });
  const lessons: LessonLibraryItem[] = (data?.items ?? []).map((lesson) => ({
    id: lesson.id,
    title: lesson.title,
    status: formatLessonStatus(lesson.status),
    updatedAt: formatUpdatedAt(lesson.updated_at),
  }));

  return <div className="flex flex-col gap-6">
    <div className="flex items-center justify-between gap-4">
      <div><h1 className="text-2xl font-semibold text-ink-900">Kho giáo án</h1><p className="mt-1 text-sm text-ink-500">Toàn bộ giáo án trong không gian làm việc của bạn.</p></div>
      <Link href="/lessons/new" className={buttonClassName("primary")}>Tạo giáo án mới</Link>
    </div>
    {isPending ? <PageLoadingSkeleton layout="list" label="Đang tải danh sách giáo án" /> : null}
    {error ? <Card><p className="py-6 text-center text-sm text-red-600" role="alert">Không tải được danh sách giáo án. Vui lòng tải lại trang.</p></Card> : null}
    {!isPending && !error ? <LessonLibrary lessons={lessons} /> : null}
  </div>;
}
