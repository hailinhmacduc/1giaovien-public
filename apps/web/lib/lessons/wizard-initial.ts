import { educationLevelForGrade } from "@soanday/domain";
import { soleTeachingLevel } from "../settings/teaching-levels.js";
import { defaultDurationForLevel } from "../../components/wizard/types.js";

/**
 * What Step 1 of the create-lesson wizard starts with. Three sources, in
 * descending authority:
 *
 *   1. the chosen template — an explicit act, right now;
 *   2. the URL — a dashboard deep link the teacher just clicked;
 *   3. Cài đặt — the standing defaults ("Mặc định soạn bài" / "Cấp dạy học").
 *
 * Before this, opening /lessons/new from the sidebar gave a blank form and the
 * saved defaults were only ever read back into the settings page itself.
 */
export interface WizardTemplateRow {
  id: string;
  name?: string | null;
  grade_id?: number | null;
  subject_id?: string | null;
  duration_minutes?: number | null;
  input_config?: Record<string, unknown> | null;
}

export interface WizardParams {
  title?: string;
  gradeId?: string;
  subjectId?: string;
  educationLevelCode?: string;
  durationMinutes?: string;
}

export interface WizardPreferences {
  defaultGradeId: number | null;
  defaultSubjectId: string | null;
  defaultDurationMinutes: number | null;
}

export interface WizardInitial {
  title?: string;
  gradeId?: string;
  subjectId?: string;
  educationLevelCode?: string;
  durationMinutes?: string;
  inputConfig?: Record<string, unknown>;
  templateId?: string;
}

/**
 * A saved duration is honoured only when it differs from the flat 45 the
 * settings form shows by default. Otherwise a primary teacher who never
 * touched the field would silently lose the 35-phút tiết the wizard picks for
 * them — the exact regression `defaultDurationForLevel` exists to prevent.
 */
function savedDuration(preferences: WizardPreferences | null | undefined, level: string): string | undefined {
  const saved = preferences?.defaultDurationMinutes;
  if (typeof saved !== "number" || !Number.isFinite(saved)) return undefined;
  return saved === defaultDurationForLevel("") && saved !== defaultDurationForLevel(level) ? undefined : String(saved);
}

export function resolveWizardInitial({
  template,
  params,
  preferences,
  levels,
}: {
  template?: WizardTemplateRow | null;
  params: WizardParams;
  preferences?: WizardPreferences | null;
  levels?: readonly string[] | null;
}): WizardInitial {
  const gradeId = template?.grade_id
    ? String(template.grade_id)
    : params.gradeId ?? (preferences?.defaultGradeId != null ? String(preferences.defaultGradeId) : undefined);
  const subjectId = template?.subject_id ?? params.subjectId ?? preferences?.defaultSubjectId ?? undefined;

  const gradeNumber = Number(gradeId);
  const educationLevelCode = Number.isInteger(gradeNumber) && gradeNumber >= 1 && gradeNumber <= 12
    ? educationLevelForGrade(gradeNumber)
    : params.educationLevelCode ?? soleTeachingLevel(levels) ?? undefined;

  const durationMinutes = template?.duration_minutes
    ? String(template.duration_minutes)
    : params.durationMinutes ?? savedDuration(preferences, educationLevelCode ?? "");

  const initial: WizardInitial = {};
  const title = template?.name ?? params.title;
  if (title) initial.title = title;
  if (gradeId) initial.gradeId = gradeId;
  if (subjectId) initial.subjectId = subjectId;
  if (educationLevelCode) initial.educationLevelCode = educationLevelCode;
  if (durationMinutes) initial.durationMinutes = durationMinutes;
  if (template?.input_config) initial.inputConfig = template.input_config;
  if (template?.id) initial.templateId = template.id;
  return initial;
}
