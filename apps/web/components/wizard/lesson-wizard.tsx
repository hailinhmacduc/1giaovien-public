"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { textbookLessonTitlesMatch } from "@soanday/domain/src/textbooks/lesson-title.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { invalidateToolkitLessons } from "../../lib/client-data/invalidation.js";
import { StepInfo } from "./step-info.js";
import { StepSource } from "./step-source.js";
import { StepConfirm } from "./step-confirm.js";
import { WizardLayout } from "./wizard-layout.js";
import { SummaryRail } from "./summary-rail.js";
import { OperationTimeoutError, withTimeout } from "../../lib/curriculum/with-timeout.js";
export { filterTextbookLessonSuggestions } from "./textbook-lesson-search.js";
export { withTimeout } from "../../lib/curriculum/with-timeout.js";
import { DEFAULT_ADVANCED_SETTINGS } from "./types.js";
import { defaultDurationForLevel, durationOnLevelChange } from "./types.js";
import type {
  CurriculumOutcomeOption,
  EducationLevelOption,
  GradeOption,
  OutcomeSelectionItem,
  SubjectOption,
  TeacherOutcomeOption,
  TextbookEditionOption,
  TextbookLessonOption,
  TextbookScopeSelection,
  WizardFormState,
} from "./types.js";

type WizardStep = 1 | 2 | 3;

const JSON_HEADERS = { "Content-Type": "application/json" } as const;
const TEXTBOOK_SOURCE_ERROR = "Chưa thể chuẩn bị nguồn SGK lúc này, vui lòng thử lại.";
const AI_SUGGEST_TIMEOUT_MS = 180_000;
const AI_SUGGEST_POLL_INTERVAL_MS = 1_000;
const AI_SUGGEST_TIMEOUT_ERROR = "AI đang phản hồi quá lâu. Hệ thống đã dừng chờ sau 3 phút; bạn có thể thử lại sau ít phút.";
const UNREADY_TEXTBOOK_ERROR = "Bài này đã có trong mục lục nhưng nguồn SGK chưa sẵn sàng cho AI. Hãy chọn bài khác hoặc bật chế độ tự soạn.";
const AI_INVALID_OUTPUT_ERROR = "AI vừa trả về kết quả chưa bám đủ nguồn SGK. Bạn thử lại; hệ thống sẽ chỉ giữ các yêu cầu hợp lệ.";
const AI_UNAVAILABLE_ERROR = "AI đang bận hoặc nhà cung cấp tạm thời không phản hồi. Bạn thử lại sau ít phút.";

export function textbookSourceErrorMessage(): string {
  return TEXTBOOK_SOURCE_ERROR;
}

export function suggestionErrorMessage(code: unknown): string {
  if (code === "needs_sgk_source") return UNREADY_TEXTBOOK_ERROR;
  if (code === "invalid_ai_output") return AI_INVALID_OUTPUT_ERROR;
  if (code === "ai_unavailable") return AI_UNAVAILABLE_ERROR;
  return TEXTBOOK_SOURCE_ERROR;
}

interface SuggestionJobResult {
  items: { code: string | null; text_vi: string; sourceRefs: string[] }[];
}

/** Polls short-lived status requests instead of holding one HTTP request open during model generation. */
async function waitForSuggestionJob(jobId: string, controller: AbortController): Promise<SuggestionJobResult> {
  const deadline = Date.now() + AI_SUGGEST_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const response = await fetch(`/api/curriculum/suggest/${encodeURIComponent(jobId)}`, {
      method: "GET",
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({})) as SuggestionJobResult & { error?: string; status?: string };
    if (response.ok && body.status === "completed") return body;
    if (response.status === 202) {
      await new Promise((resolve) => globalThis.setTimeout(resolve, AI_SUGGEST_POLL_INTERVAL_MS));
      continue;
    }
    const error = new Error(body.error ?? "ai_unavailable") as Error & { suggestionCode?: string };
    error.suggestionCode = body.error ?? "ai_unavailable";
    throw error;
  }
  controller.abort();
  throw new OperationTimeoutError();
}

/** Monotonic client-only key generator for freshly added AI/manual outcomes. */
let outcomeKeySeq = 0;
function nextOutcomeKey(prefix: "ai" | "manual"): string {
  outcomeKeySeq += 1;
  return `${prefix}:${outcomeKeySeq}`;
}

/** The API result, not the initially hydrated template preview, owns this route choice. */
export function lessonDraftDestination(id: string, templateContentApplied: boolean | undefined): string {
  return templateContentApplied ? `/lessons/${id}` : `/lessons/${id}/generating`;
}

interface InitialValues {
  title?: string;
  gradeId?: string;
  subjectId?: string;
  educationLevelCode?: string;
  durationMinutes?: string;
  inputConfig?: Record<string, unknown>;
  templateId?: string;
}

function buildInitialForm(initial: InitialValues): WizardFormState {
  const templateConfig = initial.inputConfig ?? {};
  const rawScope = templateConfig.textbookScope;
  const textbookScope = isTextbookScopeSelection(rawScope) ? rawScope : null;
  return {
    educationLevelCode: initial.educationLevelCode ?? "",
    gradeId: initial.gradeId ?? "",
    subjectId: initial.subjectId ?? "",
    title: initial.title ?? "",
    // Falls back to the tiết length of the prefilled level, not a flat 45 —
    // the dashboard quick-create deep-links here with a level already chosen.
    durationMinutes: Number(initial.durationMinutes) || defaultDurationForLevel(initial.educationLevelCode ?? ""),
    difficultyLevel: typeof templateConfig.difficultyLevel === "string" ? templateConfig.difficultyLevel : "",
    additionalRequirements: typeof templateConfig.additionalRequirements === "string" ? templateConfig.additionalRequirements : "",
    freeTopicText: typeof templateConfig.topic === "string" ? templateConfig.topic : "",
    selectedOutcomes: [],
    // Legacy templates may still contain sourceDocumentIds, but the teaching
    // library is storage-only and these IDs are intentionally ignored.
    selectedSourceDocumentIds: [],
    textbookScope,
    // Restore freeform mode only when the draft has no textbook scope but does
    // carry a saved description (i.e. it was authored in freeform mode).
    freeformMode: !textbookScope && typeof templateConfig.description === "string",
    description: typeof templateConfig.description === "string" ? templateConfig.description : "",
    advancedSettings: {
      ...DEFAULT_ADVANCED_SETTINGS,
      ...(typeof templateConfig.advancedSettings === "object" && templateConfig.advancedSettings !== null && !Array.isArray(templateConfig.advancedSettings)
        ? Object.fromEntries(Object.entries(templateConfig.advancedSettings).filter(([key, value]) => key in DEFAULT_ADVANCED_SETTINGS && typeof value === "boolean"))
        : {}),
    } as WizardFormState["advancedSettings"],
  };
}

function isTextbookScopeSelection(value: unknown): value is TextbookScopeSelection {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const scope = value as Record<string, unknown>;
  return Number.isInteger(scope.gradeId)
    && typeof scope.subjectId === "string"
    && typeof scope.editionId === "string"
    && typeof scope.textbookLessonId === "string";
}

function persistedTextbookScope(scope: TextbookScopeSelection) {
  return {
    gradeId: scope.gradeId,
    subjectId: scope.subjectId,
    editionId: scope.editionId,
    textbookLessonId: scope.textbookLessonId,
  };
}

export function applyTextbookLessonSelection(
  current: WizardFormState,
  edition: TextbookEditionOption,
  lesson: TextbookLessonOption,
): WizardFormState {
  const gradeId = Number(current.gradeId);
  if (!Number.isInteger(gradeId) || !current.subjectId || edition.id !== lesson.edition_id) return current;
  const synchronized = {
    ...current,
    title: lesson.lesson_title,
    freeTopicText: "",
    selectedOutcomes: current.selectedOutcomes.filter((item) => item.source !== "ai"),
  };
  if (lesson.grounding_ready === false) {
    return { ...synchronized, textbookScope: null };
  }
  return {
    ...synchronized,
    textbookScope: {
      gradeId,
      subjectId: current.subjectId,
      editionId: edition.id,
      textbookLessonId: lesson.id,
      // Book/edition name only — never the Drive source id (kept out of the UI).
      textbookLabel: edition.textbookTitle,
      lessonTitle: lesson.lesson_title,
      pageStart: lesson.page_start,
      pageEnd: lesson.page_end,
    },
  };
}

export function findTextbookLessonTitleMatch(
  title: string,
  lessons: TextbookLessonOption[],
): TextbookLessonOption | null {
  const matches = lessons.filter((lesson) => textbookLessonTitlesMatch(title, lesson.lesson_title));
  return matches.length === 1 ? matches[0]! : null;
}

/**
 * Three-step create-lesson wizard: thông tin bài dạy → nguồn tham chiếu →
 * xác nhận. On confirm, POSTs the draft and navigates to the generating page.
 *
 * Step 2 (nguồn tham chiếu) unifies three outcome origins into one checklist —
 * `curriculum` (catalog), `manual` (typed), `ai` (suggested) — each tagged with
 * its source. AI/manual outcomes the teacher keeps are saved to
 * `teacher_outcomes` (via /api/teacher-outcomes) for reuse across lessons.
 */
export function LessonWizard({
  educationLevels,
  grades,
  subjects,
  initial,
}: {
  educationLevels: EducationLevelOption[];
  grades: GradeOption[];
  subjects: SubjectOption[];
  initial: InitialValues;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<WizardStep>(1);
  const [form, setForm] = useState<WizardFormState>(() => buildInitialForm(initial));
  const [selectedTextbookEditionId, setSelectedTextbookEditionId] = useState(
    () => buildInitialForm(initial).textbookScope?.editionId ?? "",
  );
  const [textbookEditions, setTextbookEditions] = useState<TextbookEditionOption[]>([]);
  const [textbookCatalogLessons, setTextbookCatalogLessons] = useState<TextbookLessonOption[]>([]);
  const [textbookLessons, setTextbookLessons] = useState<TextbookLessonOption[]>([]);
  const [selectedTextbookLessonId, setSelectedTextbookLessonId] = useState(
    () => buildInitialForm(initial).textbookScope?.textbookLessonId ?? "",
  );
  const [textbookCatalogLoading, setTextbookCatalogLoading] = useState(false);
  const [textbookEditionLoading, setTextbookEditionLoading] = useState(false);
  const [textbookError, setTextbookError] = useState<string | null>(null);
  const textbookCatalogRequestVersion = useRef(0);
  const textbookEditionRequestVersion = useRef(0);
  const textbookLoading = textbookCatalogLoading || textbookEditionLoading;

  const [curriculumOutcomes, setCurriculumOutcomes] = useState<CurriculumOutcomeOption[]>([]);
  const [curriculumLoading, setCurriculumLoading] = useState(false);
  const [curriculumError, setCurriculumError] = useState<string | null>(null);

  const [savedOutcomes, setSavedOutcomes] = useState<TeacherOutcomeOption[]>([]);

  // Fresh AI-suggested / manually typed outcomes not yet saved for reuse.
  const [draftOutcomes, setDraftOutcomes] = useState<OutcomeSelectionItem[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [outcomeError, setOutcomeError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  function setField<K extends keyof WizardFormState>(key: K, value: WizardFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function handleTitleChange(value: string) {
    setSelectedTextbookLessonId("");
    setForm((current) => ({
      ...current,
      title: value,
      textbookScope: current.textbookScope
        && textbookLessonTitlesMatch(value, current.textbookScope.lessonTitle ?? "")
        ? current.textbookScope
        : null,
    }));
  }

  function handleToggleFreeform(next: boolean) {
    // Enabling freeform drops any chosen SGK scope so the lesson is authored
    // from the custom title + description (grounded needs a scope; freeform
    // must not carry one). Disabling just returns to the grounded flow.
    if (next) setSelectedTextbookLessonId("");
    setForm((current) => ({
      ...current,
      freeformMode: next,
      textbookScope: next ? null : current.textbookScope,
    }));
  }

  // Changing grade/subject invalidates the selected outcomes (a curriculum
  // outcome may not exist for the new pair) and any drafts / saved list.
  function resetOutcomeState() {
    setDraftOutcomes([]);
    setSavedOutcomes([]);
    setOutcomeError(null);
  }

  function resetTextbookCatalogState() {
    textbookCatalogRequestVersion.current += 1;
    textbookEditionRequestVersion.current += 1;
    setSelectedTextbookEditionId("");
    setSelectedTextbookLessonId("");
    setTextbookEditions([]);
    setTextbookCatalogLessons([]);
    setTextbookLessons([]);
    setTextbookCatalogLoading(false);
    setTextbookEditionLoading(false);
    setTextbookError(null);
  }

  function handleEducationLevelChange(value: string) {
    resetOutcomeState();
    resetTextbookCatalogState();
    // Changing the level invalidates the grade AND the subject (each level has
    // its own subject catalog — cấp → lớp → môn cascade).
    // Duration follows the level's tiết length (35 phút ở tiểu học, 45 ở trung
    // học) so primary teachers stop correcting 45 → 35 on every lesson — but
    // only while it still holds the previous level's default. A duration the
    // teacher set in Cài đặt, or typed here, survives the change.
    setForm((current) => ({
      ...current,
      educationLevelCode: value,
      gradeId: "",
      subjectId: "",
      durationMinutes: durationOnLevelChange(current.durationMinutes, current.educationLevelCode, value),
      selectedOutcomes: [],
      selectedSourceDocumentIds: [],
      textbookScope: null,
    }));
  }
  function handleGradeChange(value: string) {
    resetOutcomeState();
    resetTextbookCatalogState();
    setForm((current) => ({ ...current, gradeId: value, selectedOutcomes: [], selectedSourceDocumentIds: [], textbookScope: null }));
  }
  function handleSubjectChange(value: string) {
    resetOutcomeState();
    resetTextbookCatalogState();
    setForm((current) => ({ ...current, subjectId: value, selectedOutcomes: [], selectedSourceDocumentIds: [], textbookScope: null }));
  }

  /** Add/remove an outcome from the selection, keyed by its stable `key`. */
  function toggleOutcome(item: Omit<OutcomeSelectionItem, "saved">) {
    setForm((current) => {
      const exists = current.selectedOutcomes.some((s) => s.key === item.key);
      if (exists) {
        return { ...current, selectedOutcomes: current.selectedOutcomes.filter((s) => s.key !== item.key) };
      }
      const saved = item.source !== "curriculum" && item.refId !== null;
      return { ...current, selectedOutcomes: [...current.selectedOutcomes, { ...item, saved }] };
    });
  }

  function addManualOutcome(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const item: OutcomeSelectionItem = {
      key: nextOutcomeKey("manual"),
      text_vi: trimmed.slice(0, 1000),
      code: null,
      source: "manual",
      refId: null,
      saved: false,
    };
    setDraftOutcomes((current) => [...current, item]);
    setForm((current) => ({ ...current, selectedOutcomes: [...current.selectedOutcomes, item] }));
  }

  function selectTextbookEdition(editionId: string) {
    textbookEditionRequestVersion.current += 1;
    setSelectedTextbookEditionId(editionId);
    setSelectedTextbookLessonId("");
    setTextbookLessons([]);
    setTextbookEditionLoading(false);
    setTextbookError(null);
    // Fresh AI suggestions are relative to the previous frozen catalog, so
    // never carry them across an edition change.
    setDraftOutcomes([]);
    setForm((current) => ({
      ...current,
      textbookScope: null,
      selectedOutcomes: current.selectedOutcomes.filter((item) => item.source !== "ai"),
    }));
  }

  function selectTextbookLesson(textbookLessonId: string) {
    const edition = textbookEditions.find((item) => item.id === selectedTextbookEditionId);
    const lesson = textbookLessons.find((item) => item.id === textbookLessonId);
    if (!edition || !lesson) return;

    setSelectedTextbookLessonId(lesson.id);
    setDraftOutcomes([]);
    setOutcomeError(lesson.grounding_ready === false ? UNREADY_TEXTBOOK_ERROR : null);
    setForm((current) => applyTextbookLessonSelection(current, edition, lesson));
  }

  function selectTextbookCatalogLesson(lesson: TextbookLessonOption) {
    const edition = textbookEditions.find((item) => item.id === lesson.edition_id);
    if (!edition) return;
    setSelectedTextbookEditionId(edition.id);
    setSelectedTextbookLessonId(lesson.id);
    setTextbookLessons(textbookCatalogLessons.filter((item) => item.edition_id === edition.id));
    setDraftOutcomes([]);
    setOutcomeError(lesson.grounding_ready === false ? UNREADY_TEXTBOOK_ERROR : null);
    setForm((current) => applyTextbookLessonSelection(current, edition, lesson));
  }

  async function suggestOutcomes() {
    if (aiLoading) return;
    if (!form.textbookScope) {
      setOutcomeError("Hãy chọn đủ bộ SGK và bài SGK trước khi nhờ AI đề xuất.");
      return;
    }
    setAiLoading(true);
    setOutcomeError(null);
    const controller = new AbortController();
    try {
      const response = await fetch("/api/curriculum/suggest", {
        method: "POST",
        headers: JSON_HEADERS,
        signal: controller.signal,
        body: JSON.stringify({
          title: form.title.trim(),
          topic: form.freeTopicText.trim(),
          textbookScope: persistedTextbookScope(form.textbookScope),
        }),
      });
      if (!response.ok) {
        const errorBody = (await response.json().catch(() => ({}))) as { error?: string };
        if (errorBody.error === "lesson_title_mismatch") {
          setOutcomeError("Tên bài dạy chưa khớp bài SGK đã chọn. Hãy chọn lại bài SGK để hệ thống đồng bộ tên bài.");
          return;
        }
        setOutcomeError(errorBody.error === "ai_timeout" ? AI_SUGGEST_TIMEOUT_ERROR : suggestionErrorMessage(errorBody.error));
        return;
      }
      const queued = (await response.json()) as { jobId?: string };
      if (!queued.jobId) throw new Error("suggestion_job_missing");
      const body = await waitForSuggestionJob(queued.jobId, controller);
      const drafts: OutcomeSelectionItem[] = (body.items ?? []).map((it) => ({
        key: nextOutcomeKey("ai"),
        text_vi: it.text_vi,
        code: it.code,
        source: "ai",
        refId: null,
        saved: false,
        sourceRefs: it.sourceRefs,
      }));
      if (drafts.length === 0) {
        setOutcomeError("AI chưa đề xuất được yêu cầu cần đạt. Bạn thử mô tả rõ hơn nhé.");
        return;
      }
      setDraftOutcomes((current) => [...current, ...drafts]);
      setForm((current) => ({ ...current, selectedOutcomes: [...current.selectedOutcomes, ...drafts] }));
    } catch (error) {
      const code = (error as { suggestionCode?: unknown } | null)?.suggestionCode;
      if (code === "lesson_title_mismatch") {
        setOutcomeError("Tên bài dạy chưa khớp bài SGK đã chọn. Hãy chọn lại bài SGK để hệ thống đồng bộ tên bài.");
      } else if (typeof code === "string") {
        setOutcomeError(code === "ai_timeout" ? AI_SUGGEST_TIMEOUT_ERROR : suggestionErrorMessage(code));
      } else {
        setOutcomeError(error instanceof OperationTimeoutError ? AI_SUGGEST_TIMEOUT_ERROR : textbookSourceErrorMessage());
      }
    } finally {
      setAiLoading(false);
    }
  }

  /** Persist a draft (AI/manual) outcome to teacher_outcomes for reuse. */
  async function saveOutcomeForReuse(key: string) {
    const item = draftOutcomes.find((d) => d.key === key);
    if (!item) return;
    setOutcomeError(null);
    try {
      const response = await fetch("/api/teacher-outcomes", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({
          gradeId: Number(form.gradeId),
          subjectId: form.subjectId,
          textVi: item.text_vi,
          code: item.code,
          source: item.source === "ai" ? "ai" : "manual",
        }),
      });
      if (!response.ok) throw new Error(`request failed with status ${response.status}`);
      const body = (await response.json()) as { item: TeacherOutcomeOption };
      const saved = body.item;
      const newKey = `saved:${saved.id}`;
      setSavedOutcomes((current) => (current.some((o) => o.id === saved.id) ? current : [saved, ...current]));
      setDraftOutcomes((current) => current.filter((d) => d.key !== key));
      setForm((current) => ({
        ...current,
        selectedOutcomes: current.selectedOutcomes.map((s) =>
          s.key === key
            ? { key: newKey, text_vi: saved.text_vi, code: saved.code, source: saved.source, refId: saved.id, saved: true }
            : s
        ),
      }));
    } catch {
      setOutcomeError("Không lưu được yêu cầu cần đạt. Vui lòng thử lại.");
    }
  }

  useEffect(() => {
    // Grade/subject changed: drop stale drafts before reloading the catalog.
    setDraftOutcomes([]);
    if (!form.gradeId || !form.subjectId) {
      setCurriculumOutcomes([]);
      return;
    }

    let cancelled = false;
    setCurriculumLoading(true);
    setCurriculumError(null);

    fetch(`/api/curriculum/search?grade=${encodeURIComponent(form.gradeId)}&subjectId=${encodeURIComponent(form.subjectId)}`)
      .then((response) => {
        if (!response.ok) throw new Error(`request failed with status ${response.status}`);
        return response.json();
      })
      .then((body: { items: CurriculumOutcomeOption[] }) => {
        if (!cancelled) setCurriculumOutcomes(body.items ?? []);
      })
      .catch(() => {
        if (!cancelled) {
          setCurriculumOutcomes([]);
          setCurriculumError("Không tải được danh sách yêu cầu cần đạt. Bạn vẫn có thể tự nhập hoặc để AI đề xuất.");
        }
      })
      .finally(() => {
        if (!cancelled) setCurriculumLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [form.gradeId, form.subjectId]);

  useEffect(() => {
    if (!form.gradeId || !form.subjectId) {
      setSavedOutcomes([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/teacher-outcomes?grade=${encodeURIComponent(form.gradeId)}&subjectId=${encodeURIComponent(form.subjectId)}`)
      .then((response) => {
        if (!response.ok) throw new Error(`request failed with status ${response.status}`);
        return response.json();
      })
      .then((body: { items: TeacherOutcomeOption[] }) => {
        if (!cancelled) setSavedOutcomes(body.items ?? []);
      })
      .catch(() => {
        // Non-fatal: the teacher can still pick curriculum / AI / manual outcomes.
        if (!cancelled) setSavedOutcomes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [form.gradeId, form.subjectId]);

  useEffect(() => {
    const requestVersion = ++textbookCatalogRequestVersion.current;
    if (!form.gradeId || !form.subjectId) {
      setTextbookEditions([]);
      setTextbookCatalogLessons([]);
      setTextbookLessons([]);
      setTextbookCatalogLoading(false);
      setTextbookError(null);
      return;
    }
    const controller = new AbortController();
    setTextbookCatalogLoading(true);
    setTextbookError(null);
    fetch(`/api/textbooks/grounding-options?grade=${encodeURIComponent(form.gradeId)}&subjectId=${encodeURIComponent(form.subjectId)}`, {
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error(`request failed with status ${response.status}`);
        return response.json();
      })
      .then((body: { editions?: TextbookEditionOption[]; lessons?: TextbookLessonOption[] }) => {
        if (!controller.signal.aborted && textbookCatalogRequestVersion.current === requestVersion) {
          setTextbookEditions(body.editions ?? []);
          setTextbookCatalogLessons(body.lessons ?? []);
        }
      })
      .catch((error: unknown) => {
        if (
          !controller.signal.aborted
          && textbookCatalogRequestVersion.current === requestVersion
          && (!(error instanceof Error) || error.name !== "AbortError")
        ) {
          setTextbookEditions([]);
          setTextbookCatalogLessons([]);
          setTextbookError(textbookSourceErrorMessage());
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && textbookCatalogRequestVersion.current === requestVersion) {
          setTextbookCatalogLoading(false);
        }
      });
    return () => {
      controller.abort();
      if (textbookCatalogRequestVersion.current === requestVersion) {
        textbookCatalogRequestVersion.current += 1;
      }
    };
  }, [form.gradeId, form.subjectId]);

  useEffect(() => {
    const requestVersion = ++textbookEditionRequestVersion.current;
    if (!form.gradeId || !form.subjectId || !selectedTextbookEditionId) {
      setTextbookLessons([]);
      setTextbookEditionLoading(false);
      return;
    }
    const controller = new AbortController();
    setTextbookEditionLoading(true);
    setTextbookError(null);
    fetch(
      `/api/textbooks/grounding-options?grade=${encodeURIComponent(form.gradeId)}&subjectId=${encodeURIComponent(form.subjectId)}&editionId=${encodeURIComponent(selectedTextbookEditionId)}`,
      { signal: controller.signal },
    )
      .then((response) => {
        if (!response.ok) throw new Error(`request failed with status ${response.status}`);
        return response.json();
      })
      .then((body: { lessons?: TextbookLessonOption[] }) => {
        if (!controller.signal.aborted && textbookEditionRequestVersion.current === requestVersion) {
          setTextbookLessons(body.lessons ?? []);
        }
      })
      .catch((error: unknown) => {
        if (
          !controller.signal.aborted
          && textbookEditionRequestVersion.current === requestVersion
          && (!(error instanceof Error) || error.name !== "AbortError")
        ) {
          setTextbookLessons([]);
          setTextbookError(textbookSourceErrorMessage());
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && textbookEditionRequestVersion.current === requestVersion) {
          setTextbookEditionLoading(false);
        }
      });
    return () => {
      controller.abort();
      if (textbookEditionRequestVersion.current === requestVersion) {
        textbookEditionRequestVersion.current += 1;
      }
    };
  }, [form.gradeId, form.subjectId, selectedTextbookEditionId]);

  useEffect(() => {
    if (!selectedTextbookEditionId || textbookLessons.length === 0) return;
    const edition = textbookEditions.find((item) => item.id === selectedTextbookEditionId);
    const selectedMatch = textbookLessons.find((lesson) => lesson.id === selectedTextbookLessonId);
    const match = selectedTextbookLessonId
      ? selectedMatch
      : findTextbookLessonTitleMatch(form.title, textbookLessons);
    if (!edition || !match) return;
    setSelectedTextbookLessonId(match.id);
    setOutcomeError(match.grounding_ready === false ? UNREADY_TEXTBOOK_ERROR : null);
    setDraftOutcomes([]);
    setForm((current) => {
      if (!findTextbookLessonTitleMatch(current.title, [match])) return current;
      if (current.textbookScope?.textbookLessonId === match.id) return current;
      return applyTextbookLessonSelection(current, edition, match);
    });
  }, [form.title, selectedTextbookEditionId, selectedTextbookLessonId, textbookEditions, textbookLessons]);

  async function handleConfirm() {
    // Grounded lessons require a chosen SGK scope; freeform lessons (no source)
    // are authored from the teacher's title + description instead.
    if (!form.textbookScope && !form.freeformMode) {
      setSubmitError("Hãy chọn đúng bộ SGK và bài SGK trước khi soạn giáo án bằng AI.");
      return;
    }
    setSubmitting(true);
    setSubmitError(null);

    try {
      const response = await fetch("/api/lesson-plans", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({
          title: form.title.trim(),
          gradeId: Number(form.gradeId),
          subjectId: form.subjectId,
          educationLevelCode: form.educationLevelCode || undefined,
          durationMinutes: form.durationMinutes,
          inputConfig: {
            topicMode: "free_topic",
            topic: form.freeTopicText.trim() || form.title.trim(),
            outcomes: form.selectedOutcomes.map((o) => ({
              text_vi: o.text_vi,
              code: o.code,
              source: o.source,
              refId: o.refId,
            })),
            additionalRequirements: form.additionalRequirements.trim() || undefined,
            difficultyLevel: form.difficultyLevel || undefined,
            advancedSettings: form.advancedSettings,
            // Freeform → omit the scope entirely (its absence is the worker's
            // freeform signal) and carry the teacher's description instead.
            // Grounded → send the SGK scope (worker retrieves + cites it). Key
            // off `freeformMode` (the teacher's explicit choice), NOT the
            // incidental presence of a scope: a scope that lingered from a
            // fuzzy title match must never turn a freeform lesson grounded.
            ...(form.freeformMode || !form.textbookScope
              ? { description: form.description.trim() || undefined }
              : { textbookScope: persistedTextbookScope(form.textbookScope) }),
            templateId: initial.templateId || undefined,
          },
        }),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(typeof body?.error === "string" ? body.error : `request failed with status ${response.status}`);
      }

      const { id, templateContentApplied } = (await response.json()) as { id: string; templateContentApplied?: boolean };
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.lessons, refetchType: "active" }),
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard, refetchType: "active" }),
        invalidateToolkitLessons(queryClient),
      ]);
      router.push(lessonDraftDestination(id, templateContentApplied));
    } catch {
      setSubmitError("Không tạo được giáo án. Vui lòng thử lại.");
      setSubmitting(false);
    }
  }

  const canProceedStep1 =
    form.gradeId !== "" && form.subjectId !== "" && form.title.trim().length > 0 && form.durationMinutes > 0
    // Freeform lessons are authored from the description, so require one.
    && (!form.freeformMode || form.description.trim().length > 0);

  const educationLevelName = educationLevels.find((level) => level.code === form.educationLevelCode)?.name_vi;
  const gradeName = grades.find((grade) => String(grade.id) === form.gradeId)?.name_vi;
  const subjectName = subjects.find((subject) => subject.id === form.subjectId)?.name_vi;

  let leftContent: ReactNode;
  let onPrimary: () => void;
  let primaryDisabled: boolean;
  let onBack: (() => void) | undefined;

  if (step === 1) {
    leftContent = (
      <StepInfo
        form={form}
        educationLevels={educationLevels}
        grades={grades}
        subjects={subjects}
        textbookEditions={textbookEditions}
        textbookLessons={textbookCatalogLessons}
        textbookLoading={textbookLoading}
        onChangeEducationLevel={handleEducationLevelChange}
        onChangeGrade={handleGradeChange}
        onChangeSubject={handleSubjectChange}
        onChangeField={setField}
        onChangeTitle={handleTitleChange}
        onToggleFreeform={handleToggleFreeform}
        onSelectTextbookLesson={selectTextbookCatalogLesson}
      />
    );
    onPrimary = () => setStep(2);
    primaryDisabled = !canProceedStep1;
    onBack = undefined;
  } else if (step === 2) {
    leftContent = (
      <StepSource
        form={form}
        curriculumOutcomes={curriculumOutcomes}
        curriculumLoading={curriculumLoading}
        curriculumError={curriculumError}
        savedOutcomes={savedOutcomes}
        draftOutcomes={draftOutcomes}
        textbookEditions={textbookEditions}
        textbookLessons={textbookLessons}
        selectedTextbookEditionId={selectedTextbookEditionId}
        selectedTextbookLessonId={selectedTextbookLessonId}
        textbookLoading={textbookLoading}
        textbookError={textbookError}
        aiLoading={aiLoading}
        outcomeError={outcomeError}
        onChangeField={setField}
        onToggleOutcome={toggleOutcome}
        onSuggestOutcomes={suggestOutcomes}
        onSelectTextbookEdition={selectTextbookEdition}
        onSelectTextbookLesson={selectTextbookLesson}
        onAddManualOutcome={addManualOutcome}
        onSaveOutcomeForReuse={saveOutcomeForReuse}
      />
    );
    onPrimary = () => setStep(3);
    primaryDisabled = !form.textbookScope && !form.freeformMode;
    onBack = () => setStep(1);
  } else {
    leftContent = (
      <StepConfirm
        form={form}
        educationLevels={educationLevels}
        grades={grades}
        subjects={subjects}
        selectedOutcomes={form.selectedOutcomes}
      />
    );
    onPrimary = handleConfirm;
    primaryDisabled = submitting || (!form.textbookScope && !form.freeformMode);
    onBack = () => setStep(2);
  }

  return (
    <WizardLayout
      step={step}
      rail={
        <SummaryRail
          form={form}
          educationLevelName={educationLevelName}
          gradeName={gradeName}
          subjectName={subjectName}
          outcomeCount={form.selectedOutcomes.length}
          primaryLabel="Tiếp tục – AI soạn thảo"
          primaryBusy={step === 3 && submitting}
          primaryDisabled={primaryDisabled}
          onPrimary={onPrimary}
          onBack={onBack}
          submitError={submitError}
        />
      }
    >
      {leftContent}
    </WizardLayout>
  );
}
