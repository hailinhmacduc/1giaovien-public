import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_ALERT_THRESHOLDS,
  DEFAULT_EVENT_TYPES,
  DEFAULT_COMMENT_TEMPLATES,
  DEFAULT_NOTIFICATION_TEMPLATES,
} from "@soanday/domain";
import type { HomeroomCompetitionRule } from "@soanday/db";
import { resolveOrganizationId } from "./context.js";
import { getHomeroomClass } from "./classes.js";

/**
 * Module settings (docs/04 Screen 16). Config is hierarchical: system defaults
 * (from @soanday/domain) → org-level rows (class_id null) → class override
 * (class_id set). getEffectiveSettings merges all three; saveSetting writes at
 * the requested scope with a version bump + audit. Competition rules live in
 * their own table (homeroom_competition_rules), also org/class scoped.
 */

export type SettingKey = "alert_thresholds" | "event_types" | "comment_templates" | "notification_templates";

const SYSTEM_DEFAULTS: Record<SettingKey, unknown> = {
  alert_thresholds: DEFAULT_ALERT_THRESHOLDS,
  event_types: DEFAULT_EVENT_TYPES,
  comment_templates: DEFAULT_COMMENT_TEMPLATES,
  notification_templates: DEFAULT_NOTIFICATION_TEMPLATES,
};

export interface EffectiveSetting {
  key: SettingKey;
  value: unknown;
  /** Where the effective value came from — shown in the UI. */
  source: "system" | "org" | "class";
  version: number;
}

export interface EffectiveSettings {
  settings: Record<SettingKey, EffectiveSetting>;
  competitionRules: HomeroomCompetitionRule[];
}

/**
 * Reads org + class setting rows in one query and folds them over the system
 * defaults. A class override wins over an org row, which wins over the default.
 */
export async function getEffectiveSettings(db: SupabaseClient, classId: string): Promise<EffectiveSettings> {
  const cls = await getHomeroomClass(db, classId);
  const orgId = cls.organization_id;

  const [{ data: settingRows }, { data: ruleRows }] = await Promise.all([
    db
      .from("homeroom_settings")
      .select("class_id, key, value, version")
      .eq("organization_id", orgId)
      .or(`class_id.is.null,class_id.eq.${classId}`),
    db
      .from("homeroom_competition_rules")
      .select("*")
      .eq("organization_id", orgId)
      .or(`class_id.is.null,class_id.eq.${classId}`)
      .order("created_at", { ascending: true }),
  ]);

  const settings = {} as Record<SettingKey, EffectiveSetting>;
  for (const key of Object.keys(SYSTEM_DEFAULTS) as SettingKey[]) {
    settings[key] = { key, value: SYSTEM_DEFAULTS[key], source: "system", version: 0 };
  }
  // Apply org rows first, then class rows so class overrides win.
  const rows = (settingRows ?? []) as Array<{ class_id: string | null; key: string; value: unknown; version: number }>;
  for (const scope of ["org", "class"] as const) {
    for (const r of rows) {
      if (!(r.key in settings)) continue;
      const isClass = r.class_id !== null;
      if (scope === "org" && isClass) continue;
      if (scope === "class" && !isClass) continue;
      settings[r.key as SettingKey] = {
        key: r.key as SettingKey,
        value: r.value,
        source: isClass ? "class" : "org",
        version: r.version,
      };
    }
  }

  return { settings, competitionRules: (ruleRows ?? []) as HomeroomCompetitionRule[] };
}

/** Raw value for one key at the effective (merged) level. */
export async function getSetting(db: SupabaseClient, classId: string, key: SettingKey): Promise<unknown> {
  const { settings } = await getEffectiveSettings(db, classId);
  return settings[key]?.value ?? SYSTEM_DEFAULTS[key];
}

/**
 * Upsert a setting at org or class scope with a version bump + audit row.
 * Uses the partial unique indexes (org-key when class null; org-class-key
 * otherwise) so the right row is targeted.
 */
export async function saveSetting(
  db: SupabaseClient,
  classId: string,
  userId: string,
  key: SettingKey,
  value: unknown,
  scope: "org" | "class",
): Promise<void> {
  const orgId = await resolveOrganizationId(db, userId);
  const scopedClassId = scope === "class" ? classId : null;

  const existingQuery = db
    .from("homeroom_settings")
    .select("id, version")
    .eq("organization_id", orgId)
    .eq("key", key);
  const { data: existing } = scopedClassId
    ? await existingQuery.eq("class_id", scopedClassId).maybeSingle()
    : await existingQuery.is("class_id", null).maybeSingle();

  if (existing) {
    const { error } = await db
      .from("homeroom_settings")
      .update({ value, version: (existing.version ?? 1) + 1, updated_by: userId })
      .eq("id", existing.id);
    if (error) throw error;
  } else {
    const { error } = await db
      .from("homeroom_settings")
      .insert({ organization_id: orgId, class_id: scopedClassId, key, value, version: 1, updated_by: userId });
    if (error) throw error;
  }

  await db.from("homeroom_audit_logs").insert({
    organization_id: orgId,
    class_id: scopedClassId,
    actor_id: userId,
    entity_type: "setting",
    entity_id: key,
    action: "update",
    after_data: { scope, value },
  });
}

// ---- Competition rules CRUD (org/class scoped) ----

export interface CompetitionRuleInput {
  name: string;
  category?: string | null;
  allowed_scope?: "student" | "group" | "both";
  default_points?: number;
  min_points?: number | null;
  max_points?: number | null;
  enabled?: boolean;
  class_scoped?: boolean;
}

export async function createCompetitionRule(db: SupabaseClient, classId: string, userId: string, input: CompetitionRuleInput): Promise<string> {
  const orgId = await resolveOrganizationId(db, userId);
  const { data, error } = await db
    .from("homeroom_competition_rules")
    .insert({
      organization_id: orgId,
      class_id: input.class_scoped ? classId : null,
      name: input.name,
      category: input.category ?? null,
      allowed_scope: input.allowed_scope ?? "both",
      default_points: input.default_points ?? 0,
      min_points: input.min_points ?? null,
      max_points: input.max_points ?? null,
      enabled: input.enabled ?? true,
      created_by: userId,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

export async function updateCompetitionRule(db: SupabaseClient, ruleId: string, patch: Partial<CompetitionRuleInput>): Promise<void> {
  const update: Record<string, unknown> = {};
  if (patch.name !== undefined) update.name = patch.name;
  if (patch.category !== undefined) update.category = patch.category;
  if (patch.allowed_scope !== undefined) update.allowed_scope = patch.allowed_scope;
  if (patch.default_points !== undefined) update.default_points = patch.default_points;
  if (patch.min_points !== undefined) update.min_points = patch.min_points;
  if (patch.max_points !== undefined) update.max_points = patch.max_points;
  if (patch.enabled !== undefined) update.enabled = patch.enabled;
  const { error } = await db.from("homeroom_competition_rules").update(update).eq("id", ruleId);
  if (error) throw error;
}

export async function deleteCompetitionRule(db: SupabaseClient, ruleId: string): Promise<void> {
  const { error } = await db.from("homeroom_competition_rules").delete().eq("id", ruleId);
  if (error) throw error;
}
