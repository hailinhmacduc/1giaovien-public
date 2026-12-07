"use client";

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import type { LessonSuggestion, TeachingContext, TeachingSuggestions } from "../../lib/dashboard/teaching-suggestions.js";

export type { LessonSuggestion, TeachingContext, TeachingSuggestions };

async function fetchTeachingSuggestions(): Promise<TeachingSuggestions> {
  const response = await fetch("/api/dashboard/suggestions", { cache: "no-store" });
  if (!response.ok) throw new Error("teaching_suggestions_load_failed");
  return response.json() as Promise<TeachingSuggestions>;
}

/**
 * One shared query for both sidebar cards ("Trợ lý 1giaovien" prefills its
 * links from the same teaching context the suggestions are built from), so the
 * dashboard issues a single request no matter how many cards consume it.
 */
export function useTeachingSuggestions() {
  // No custom staleTime: the app-wide 90s default is what makes the card
  // catch up right after the teacher saves a new default subject or grade.
  return useQuery({ queryKey: queryKeys.dashboardSuggestions, queryFn: fetchTeachingSuggestions });
}

/** Deep-link into the create-lesson wizard with whatever context we know. */
export function lessonWizardHref(context: TeachingContext | null | undefined, title?: string): string {
  const params = new URLSearchParams();
  if (title) params.set("title", title);
  if (context) {
    params.set("gradeId", String(context.gradeId));
    params.set("subjectId", context.subjectId);
    params.set("educationLevelCode", context.educationLevelCode);
  }
  const query = params.toString();
  return query ? `/lessons/new?${query}` : "/lessons/new";
}
