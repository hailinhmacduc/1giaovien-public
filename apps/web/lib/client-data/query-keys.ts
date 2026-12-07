export interface LessonTemplateCacheFilters {
  tab: string;
  sort: string;
  limit: number;
  q?: string;
  educationLevel?: string;
  grade?: number;
  subjectId?: string;
  sourceType?: string;
  hasSlide?: boolean;
  durationMin?: number;
  durationMax?: number;
  cursor?: string;
}

export interface ToolkitLessonCacheFilters {
  page: number;
  limit: number;
  q?: string;
  selectedVersionId?: string;
}

export const queryKeys = {
  dashboard: ["dashboard"] as const,
  dashboardSuggestions: ["dashboard", "teaching-suggestions"] as const,
  dashboardActivity: (days: number) => ["dashboard", "activity", days] as const,
  dashboardTodayRoot: ["dashboard", "today"] as const,
  dashboardToday: (homeroomClassId: string | null) => ["dashboard", "today", homeroomClassId ?? "default"] as const,
  todos: ["todos"] as const,
  // Khoá riêng, KHÔNG nằm dưới ["todos"]: cập nhật lạc quan quét mọi truy vấn
  // dưới ["todos"] và mong đợi dạng { todos }, còn lưới tuần không có trường đó.
  todosWeek: (weekStart: string) => ["todos-week", weekStart] as const,
  lessons: ["lesson-plans"] as const,
  materials: ["materials"] as const,
  lessonTemplatesRoot: ["lesson-templates", "library"] as const,
  lessonTemplates: (filters: LessonTemplateCacheFilters) => ["lesson-templates", "library", filters] as const,
  lessonTemplateTaxonomy: ["lesson-templates", "taxonomy"] as const,
  lessonTemplateSaved: ["lesson-templates", "saved"] as const,
  lessonTemplateContributions: ["lesson-template-contributions"] as const,
  toolkitLessonsRoot: ["toolkit", "lessons"] as const,
  toolkitLessons: (filters: ToolkitLessonCacheFilters) => ["toolkit", "lessons", filters] as const,
  homeroomClasses: ["homeroom", "classes"] as const,
  // v2 drops pre-onboarding snapshots that could keep `onboardingRequired=true`
  // after a completed profile was saved by the previous client.
  settings: ["settings", "profile-v2"] as const,
} as const;
