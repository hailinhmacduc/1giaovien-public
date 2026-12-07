import type { SupabaseClient } from "@supabase/supabase-js";
import type { SettingsPatch } from "./settings-input.js";
import { getAccountEntitlement, planLabel, type AccountEntitlement, type SubscriptionPlan, type SubscriptionStatus } from "../licensing/account-entitlement.js";
import { getBillingMe, type BillingSubscriptionSummary } from "../billing/service.js";
import type { PlanKey } from "../billing/catalog.js";
import { avatarPublicUrl } from "./avatar-paths.js";
import { EDUCATION_LEVELS, resolveWorkspace, type TeachingLevel, type AgeGroup, type TeachingWorkspace } from "../preschool/workspace.js";

export type Gender = "male" | "female" | "other";
export type EducationLevelCode = TeachingLevel;
export type AuthProvider = "email" | "google";

const GENDER_VALUES: readonly Gender[] = ["male", "female", "other"];
const LEVEL_VALUES: readonly EducationLevelCode[] = EDUCATION_LEVELS.map((level) => level.code);

function asGender(value: unknown): Gender | null {
  return typeof value === "string" && (GENDER_VALUES as readonly string[]).includes(value) ? (value as Gender) : null;
}

function asLevels(value: unknown): EducationLevelCode[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<EducationLevelCode>();
  for (const item of value) {
    if (typeof item === "string" && (LEVEL_VALUES as readonly string[]).includes(item)) seen.add(item as EducationLevelCode);
  }
  return LEVEL_VALUES.filter((code) => seen.has(code));
}

export interface TeacherSettings {
  authProvider: AuthProvider;
  profile: { fullName: string; username: string | null; onboardingRequired: boolean; school: string | null; gender: Gender | null; levels: EducationLevelCode[]; avatarUrl: string | null; ageGroups?: AgeGroup[]; defaultWorkspace?: TeachingWorkspace };
  preferences: {
    defaultGradeId: number | null;
    defaultSubjectId: string | null;
    defaultDurationMinutes: number;
    remindLesson: boolean;
    curriculumUpdates: boolean;
    materialSuggestions: boolean;
    theme: "light" | "system";
    updatedAt: string | null;
  };
  catalog: {
    grades: Array<{ id: number; nameVi: string }>;
    subjects: Array<{ id: string; nameVi: string }>;
    educationLevels: Array<{ code: EducationLevelCode; nameVi: string }>;
    /** Active grade↔subject combinations — the same catalog save_teacher_settings validates against. */
    gradeSubjects: Array<{ gradeId: number; subjectId: string }>;
  };
  license: {
    plan: string;
    planId: SubscriptionPlan;
    planKey: PlanKey | null;
    ownerEmail: string;
    activatedAt: string | null;
    expiresAt: string | null;
    status: SubscriptionStatus;
    hasAccess: boolean;
    billingCycle: "MONTHLY" | "ANNUAL" | null;
    cancelAtPeriodEnd: boolean;
    canManageBilling: boolean;
    scheduledPlan: PlanKey | null;
    scheduledChangeAt: string | null;
    quotas: Array<{ meterKey: string; limit: number; used: number; remaining: number; resetAt: string | null; scope: string }>;
  };
}

export class SettingsAuthorizationError extends Error {}
export class SettingsCatalogError extends Error {}

type PreferenceRow = {
  default_grade_id: number | null;
  default_subject_id: string | null;
  default_duration_minutes: number;
  remind_lesson: boolean;
  curriculum_updates: boolean;
  material_suggestions: boolean;
  theme: "light" | "system";
  updated_at: string;
};

type ProfileRow = {
  full_name: string | null;
  username: string | null;
  onboarding_required: boolean | null;
  profile_completed_at?: string | null;
  school: string | null;
  gender: string | null;
  levels: string[] | null;
  avatar_path?: string | null;
};

function authProviderForUser(user: { app_metadata?: Record<string, unknown>; identities?: Array<{ provider?: string }> }): AuthProvider {
  const provider = typeof user.app_metadata?.provider === "string"
    ? user.app_metadata.provider
    : user.identities?.find((identity) => typeof identity.provider === "string")?.provider;
  return provider === "google" ? "google" : "email";
}

async function requireCurrentUser(db: SupabaseClient, userId: string): Promise<{ email: string; authProvider: AuthProvider }> {
  const { data, error } = await db.auth.getUser();
  if (error || data.user?.id !== userId) throw new SettingsAuthorizationError("settings_unauthorized");
  return { email: data.user?.email ?? "", authProvider: authProviderForUser(data.user) };
}

function toSettings(
  authProvider: AuthProvider,
  profile: ProfileRow | null,
  preference: PreferenceRow | null,
  catalog: TeacherSettings["catalog"],
  license: TeacherSettings["license"],
  avatarUrl: string | null,
  workspace?: WorkspaceSettingsRow | null,
): TeacherSettings {
  return {
    authProvider,
    profile: {
      fullName: profile?.full_name ?? "",
      username: profile?.username ?? null,
      onboardingRequired: profile?.onboarding_required ?? false,
      school: profile?.school ?? null,
      gender: asGender(profile?.gender),
      levels: asLevels([...(profile?.levels ?? []), ...(workspace?.preschool_enabled ? ["preschool"] : [])]),
      ageGroups: workspace?.age_groups ?? [],
      defaultWorkspace: resolveWorkspace([...(profile?.levels ?? []), ...(workspace?.preschool_enabled ? ["preschool"] : [])], workspace?.default_workspace),
      avatarUrl,
    },
    preferences: {
      defaultGradeId: preference?.default_grade_id ?? null,
      defaultSubjectId: preference?.default_subject_id ?? null,
      defaultDurationMinutes: preference?.default_duration_minutes ?? 45,
      remindLesson: preference?.remind_lesson ?? true,
      curriculumUpdates: preference?.curriculum_updates ?? true,
      materialSuggestions: preference?.material_suggestions ?? false,
      theme: preference?.theme ?? "light",
      updatedAt: preference?.updated_at ?? null,
    },
    catalog,
    license,
  };
}

async function loadCatalog(db: SupabaseClient): Promise<TeacherSettings["catalog"]> {
  const [{ data: grades, error: gradeError }, { data: subjects, error: subjectError }, { data: levels, error: levelError }, { data: pairs, error: pairError }] = await Promise.all([
    db.from("grades").select("id, name_vi").order("id"),
    db.from("subjects").select("id, name_vi").order("name_vi"),
    db.from("education_levels").select("code, name_vi"),
    db.from("grade_subject_catalog").select("grade_id, subject_id").eq("active", true),
  ]);
  if (gradeError) throw gradeError;
  if (subjectError) throw subjectError;
  if (levelError) throw levelError;
  if (pairError) throw pairError;
  const orderedLevels = LEVEL_VALUES.map((code) => {
    const row = (levels ?? []).find((level) => level.code === code);
    return { code, nameVi: (row?.name_vi as string) ?? EDUCATION_LEVELS.find((level) => level.code === code)!.nameVi };
  });
  return {
    grades: (grades ?? []).map((grade) => ({ id: Number(grade.id), nameVi: grade.name_vi as string })),
    subjects: (subjects ?? []).map((subject) => ({ id: subject.id as string, nameVi: subject.name_vi as string })),
    educationLevels: orderedLevels,
    gradeSubjects: (pairs ?? []).map((pair) => ({ gradeId: Number(pair.grade_id), subjectId: String(pair.subject_id) })),
  };
}

function billingPlanLabel(plan: PlanKey): string {
  return plan === "TEAM" ? "Team" : plan.charAt(0) + plan.slice(1).toLowerCase();
}

function toLicense(email: string, entitlement: AccountEntitlement, billing: BillingSubscriptionSummary | null): TeacherSettings["license"] {
  const hasBilling = Boolean(billing);
  const entitlementPlanKey: PlanKey | null = entitlement.plan === "max" ? "TEAM" : entitlement.plan === "pro" ? "PRO" : entitlement.plan === "medium" ? "STANDARD" : entitlement.plan === "lite" ? "LITE" : null;
  const planRank: Record<PlanKey, number> = { LITE: 1, STANDARD: 2, PRO: 3, TEAM: 4 };
  const effectivePlanKey = entitlementPlanKey && (!billing || planRank[entitlementPlanKey] >= planRank[billing.plan]) ? entitlementPlanKey : billing?.plan ?? null;
  const effectivePlanLabel = effectivePlanKey ? billingPlanLabel(effectivePlanKey) : planLabel(entitlement.plan);
  const expiryValues = [billing?.currentPeriodEnd ?? null, entitlement.expiresAt ?? null].filter((value): value is string => Boolean(value));
  const effectiveExpiry = expiryValues.sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? null;
  return {
    plan: effectivePlanLabel,
    planId: effectivePlanKey === "TEAM" ? "max" : effectivePlanKey === "PRO" ? "pro" : effectivePlanKey === "STANDARD" ? "medium" : effectivePlanKey === "LITE" ? "lite" : entitlement.plan,
    planKey: effectivePlanKey,
    ownerEmail: email,
    activatedAt: billing?.currentPeriodStart ?? entitlement.startsAt,
    expiresAt: effectiveExpiry,
    status: entitlement.hasAccess ? "active" : billing ? billing.status === "ACTIVE" || billing.status === "PAST_DUE" ? "active" : "expired" : entitlement.status,
    hasAccess: hasBilling || entitlement.hasAccess,
    billingCycle: billing?.billingCycle ?? null,
    cancelAtPeriodEnd: billing?.cancelAtPeriodEnd ?? false,
    canManageBilling: billing?.isOwner ?? false,
    scheduledPlan: billing?.scheduledPlan ?? null,
    scheduledChangeAt: billing?.scheduledChangeAt ?? null,
    quotas: billing?.quotas ?? [],
  };
}

export type WorkspaceSettingsRow = { preschool_enabled: boolean; age_groups: AgeGroup[]; default_workspace: TeachingWorkspace };
export async function getWorkspaceSettings(db: SupabaseClient, userId: string): Promise<WorkspaceSettingsRow | null> {
  const { data, error } = await db.from("teacher_workspace_settings").select("preschool_enabled, age_groups, default_workspace").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data as WorkspaceSettingsRow | null;
}

export async function getTeacherSettings(db: SupabaseClient, userId: string): Promise<TeacherSettings> {
  const { email, authProvider } = await requireCurrentUser(db, userId);
  const [profileResult, preferenceResult, catalog, entitlement, billing, workspace] = await Promise.all([
    db.from("teacher_profiles").select("full_name, username, onboarding_required, profile_completed_at, school, gender, levels, avatar_path").eq("user_id", userId).maybeSingle(),
    db.from("teacher_preferences").select("default_grade_id, default_subject_id, default_duration_minutes, remind_lesson, curriculum_updates, material_suggestions, theme, updated_at").eq("user_id", userId).maybeSingle(),
    loadCatalog(db),
    getAccountEntitlement(userId),
    getBillingMe(db, userId),
    getWorkspaceSettings(db, userId),
  ]);
  if (profileResult.error) throw profileResult.error;
  if (preferenceResult.error) throw preferenceResult.error;
  const profileRow = profileResult.data as ProfileRow | null;
  return toSettings(
    authProvider,
    profileRow,
    preferenceResult.data as PreferenceRow | null,
    catalog,
    toLicense(email, entitlement, billing),
    avatarPublicUrl(db, profileRow?.avatar_path, userId),
    workspace,
  );
}

export async function updateTeacherSettings(db: SupabaseClient, userId: string, patch: SettingsPatch): Promise<TeacherSettings> {
  const { email, authProvider } = await requireCurrentUser(db, userId);
  // Resolve the response catalog before the mutation. Otherwise an RPC can
  // commit while a concurrent catalog read fails, yielding a false 500 to the
  // caller that invites an unsafe retry.
  const catalog = await loadCatalog(db);
  const [entitlement, billing] = await Promise.all([getAccountEntitlement(userId), getBillingMe(db, userId)]);
  const useWorkspace = patch.profile?.ageGroups !== undefined || patch.profile?.defaultWorkspace !== undefined || patch.profile?.levels !== undefined;
  const { data, error } = await db.rpc(useWorkspace ? "save_teacher_settings_v2" : "save_teacher_settings", { p_patch: patch });
  if (error) {
    if (error.code === "22023") throw new SettingsCatalogError(error.message);
    if (error.code === "42501") throw new SettingsAuthorizationError(error.message);
    throw error;
  }
  const row = (useWorkspace ? data : data?.[0]) as (PreferenceRow & ProfileRow) | undefined;
  if (!row) throw new Error("settings_persist_failed");
  const { data: profile, error: profileError } = await db
    .from("teacher_profiles")
    .select("full_name, username, onboarding_required, profile_completed_at, school, gender, levels, avatar_path")
    .eq("user_id", userId)
    .maybeSingle();
  if (profileError) throw profileError;
  const profileRow = profile as ProfileRow | null;
  return toSettings(
    authProvider,
    profileRow,
    row,
    catalog,
    toLicense(email, entitlement, billing),
    avatarPublicUrl(db, profileRow?.avatar_path, userId),
    await getWorkspaceSettings(db, userId),
  );
}
