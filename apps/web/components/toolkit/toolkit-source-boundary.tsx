"use client";

import React, { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { Card } from "../ui/card.js";
import { DerivativePage } from "./derivative-page.js";
import type { ToolkitLessonOption } from "./toolkit-lesson-option.js";
import { AiSlideStudio } from "./ai-slides/ai-slide-studio.js";
import { WorksheetStudio } from "./worksheet-studio.js";

interface ToolkitSourceResponse {
  lessons: ToolkitLessonOption[];
  page: number;
  limit: number;
  hasMore: boolean;
}

interface SourceGrade { id: number; name_vi: string }
interface SourceSubject { id: string; name_vi: string }

function resolveSelectedVersionId(lessons: ToolkitLessonOption[], requestedVersionId: string): string {
  if (requestedVersionId && lessons.some((lesson) => lesson.current_version_id === requestedVersionId)) {
    return requestedVersionId;
  }
  return lessons.find((lesson) => lesson.current_version_id)?.current_version_id ?? "";
}

/** Server maximum per request; a larger value is clamped there anyway. */
const SOURCE_PAGE_LIMIT = 50;
/** Safety stop, so a pathological account cannot spin the loop forever. */
const MAX_SOURCE_PAGES = 10;

/**
 * Loads every lesson plan the teacher can pick, following pages until the
 * server reports no more.
 *
 * This used to fetch a single page and rely on a search box above the page
 * title to reach anything past it. That box duplicated the source selector each
 * studio already has, and its results landed in a dropdown far below it — so
 * pressing "Tìm kiếm" changed nothing where the teacher was looking. Loading the
 * whole list removes the need for it, and for almost every teacher this is still
 * a single request because one page already holds fifty plans.
 */
async function fetchToolkitSources(filters: { limit: number; selectedVersionId?: string }): Promise<ToolkitSourceResponse> {
  const collected: ToolkitLessonOption[] = [];
  let hasMore = false;

  for (let page = 1; page <= MAX_SOURCE_PAGES; page += 1) {
    const params = new URLSearchParams({ page: String(page), limit: String(filters.limit) });
    if (filters.selectedVersionId) params.set("selectedVersionId", filters.selectedVersionId);
    const response = await fetch(`/api/toolkit/lessons?${params.toString()}`, { cache: "no-store" });
    const body = await response.json().catch(() => ({})) as Partial<ToolkitSourceResponse>;
    if (!response.ok) throw new Error("toolkit_sources_request_failed");
    collected.push(...(body.lessons ?? []));
    hasMore = body.hasMore ?? false;
    if (!hasMore) break;
  }

  // The selected lesson's versions are prepended to every page, so drop repeats.
  const seen = new Set<string>();
  const lessons = collected.filter((lesson) => {
    const key = lesson.current_version_id ?? lesson.id;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return { lessons, page: 1, limit: filters.limit, hasMore };
}

export function ToolkitSourceBoundary({
  kind,
  initialVersionId,
  generationConfig,
  sourceGrades = [],
  sourceSubjects = [],
  hideHeading = false,
}: {
  kind: "quiz" | "slide" | "worksheet";
  initialVersionId?: string;
  generationConfig?: Record<string, unknown>;
  sourceGrades?: SourceGrade[];
  sourceSubjects?: SourceSubject[];
  /** Màn "Đề kiểm tra" gộp 3 tab đã có tiêu đề riêng, nên tab này không vẽ lại. */
  hideHeading?: boolean;
}) {
  const [selectedVersionId, setSelectedVersionId] = useState(initialVersionId ?? "");
  const filters = { page: 1, limit: SOURCE_PAGE_LIMIT, selectedVersionId: selectedVersionId || undefined };
  const sourceQuery = useQuery({
    queryKey: queryKeys.toolkitLessons(filters),
    queryFn: () => fetchToolkitSources(filters),
    staleTime: 0,
    refetchOnMount: "always",
    meta: { persist: false },
  });
  const lastSuccessfulData = useRef<ToolkitSourceResponse | undefined>(undefined);
  if (sourceQuery.data) lastSuccessfulData.current = sourceQuery.data;
  const displayedData = sourceQuery.data ?? lastSuccessfulData.current;
  const effectiveSelectedVersionId = sourceQuery.data
    ? resolveSelectedVersionId(sourceQuery.data.lessons, selectedVersionId)
    : selectedVersionId;

  useEffect(() => {
    if (!sourceQuery.data || effectiveSelectedVersionId === selectedVersionId) return;
    setSelectedVersionId(effectiveSelectedVersionId);
  }, [effectiveSelectedVersionId, selectedVersionId, sourceQuery.data]);

  // No card for the pending state. The studio below renders straight away with an
  // empty source list and `sourceLoading`, which disables the selector and shows
  // its own inline "Đang cập nhật lựa chọn giáo án…" note. A full-width loading
  // card here meant entering the feature showed a blank page with one line of
  // text until the fetch resolved.
  const status = sourceQuery.isError
    ? <Card><p role="alert" className="py-6 text-center text-sm text-rose-700">Không tải được giáo án nguồn. <button type="button" className="underline" onClick={() => void sourceQuery.refetch()}>Thử lại</button></p></Card>
    : null;

  const lessons = sourceQuery.data?.lessons
    ?? displayedData?.lessons.filter((lesson) => lesson.current_version_id === effectiveSelectedVersionId)
    ?? [];
  // Hidden only when the fetch failed outright and nothing cached is left to show:
  // an empty studio next to "Không tải được giáo án nguồn" reads as "you have no
  // lesson plans", which is a different and wrong message.
  const sourcesUnavailable = sourceQuery.isError && !displayedData;
  const content = sourcesUnavailable ? null : kind === "quiz"
    ? <DerivativePage kind="quiz" lessons={lessons} initialVersionId={effectiveSelectedVersionId || undefined} generationConfig={generationConfig} onVersionChange={setSelectedVersionId} sourceLoading={sourceQuery.isPending} hideHeading={hideHeading} />
    : kind === "slide"
      ? <AiSlideStudio lessons={lessons} initialVersionId={effectiveSelectedVersionId || undefined} sourceLoading={sourceQuery.isPending} />
      : <WorksheetStudio lessons={lessons} initialVersionId={effectiveSelectedVersionId || undefined} sourceGrades={sourceGrades} sourceSubjects={sourceSubjects} onVersionChange={setSelectedVersionId} sourceLoading={sourceQuery.isPending} />;

  return <div className="flex flex-col gap-4">
    {status}
    {content}
  </div>;
}
