import { ADMIN_ZALO_URL, FACEBOOK_GROUP_URL, ZALO_GROUP_URL } from "./community-links.js";

export const ACTIVATION_PROMOTION_TIMEZONE = "Asia/Ho_Chi_Minh" as const;
export type ActivationPromotionStage = "live" | "scheduled" | "ended" | "disabled";

export type ActivationPromotionDraft = {
  enabled: boolean;
  name: string;
  startDate: string;
  endDate: string;
  headline: string;
  description: string;
  primaryCta: string;
  primaryCtaUrl: string;
  communityCta: string;
  communityCtaUrl: string;
  facebookCta: string;
  facebookCtaUrl: string;
  adminCta: string;
  adminCtaUrl: string;
  contactCtaEnabled: boolean;
  contactCtaHeading: string;
};

export type ActivationPromotionPublicConfig = ActivationPromotionDraft & {
  revision: number;
  stage: ActivationPromotionStage;
  timezone: typeof ACTIVATION_PROMOTION_TIMEZONE;
  updatedAt: string | null;
};

export type ActivationPromotionDbRow = {
  id?: number;
  enabled: boolean;
  name: string;
  start_at: string;
  end_at: string;
  timezone: string;
  headline: string;
  description: string;
  primary_cta: string;
  primary_cta_url: string;
  community_cta: string;
  community_cta_url: string;
  facebook_cta: string;
  facebook_cta_url: string;
  admin_cta: string;
  admin_cta_url: string;
  contact_cta_enabled: boolean;
  contact_cta_heading: string;
  revision: number;
  updated_at: string | null;
  updated_by?: string | null;
};

export const DEFAULT_ACTIVATION_PROMOTION_DRAFT: ActivationPromotionDraft = {
  enabled: true,
  name: "Ưu đãi khai giảng 2026",
  startDate: "2026-09-10",
  endDate: "2026-09-30",
  headline: "MIỄN PHÍ MÃ KÍCH HOẠT",
  description: "Dùng thử có hạn toàn bộ công cụ soạn bài. Tham gia cộng đồng hoặc liên hệ Admin để nhận mã.",
  primaryCta: "Nhận mã kích hoạt miễn phí",
  primaryCtaUrl: ZALO_GROUP_URL,
  communityCta: "Cộng đồng Zalo",
  communityCtaUrl: ZALO_GROUP_URL,
  facebookCta: "Nhóm Facebook",
  facebookCtaUrl: FACEBOOK_GROUP_URL,
  adminCta: "Liên hệ Admin qua Zalo",
  adminCtaUrl: ADMIN_ZALO_URL,
  contactCtaEnabled: true,
  contactCtaHeading: "CHƯA CÓ MÃ? LIÊN HỆ VỚI CHÚNG TÔI",
};

/** Safe fallback used when the promotion migration has not reached a server yet. */
export const LEGACY_ACTIVATION_PROMOTION_DRAFT: ActivationPromotionDraft = {
  ...DEFAULT_ACTIVATION_PROMOTION_DRAFT,
  enabled: false,
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_URL_LENGTH = 500;

function dateParts(value: string): [number, number, number] | null {
  if (!DATE_RE.test(value)) return null;
  const values = value.split("-").map(Number);
  const year = values[0] ?? NaN;
  const month = values[1] ?? NaN;
  const day = values[2] ?? NaN;
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (candidate.getUTCFullYear() !== year || candidate.getUTCMonth() !== month - 1 || candidate.getUTCDate() !== day) return null;
  return [year, month, day];
}

function atVietnamTime(value: string, endOfDay = false): Date {
  return new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+07:00`);
}

function requiredText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new Error(`invalid_input:${field}`);
  const normalized = value.trim();
  if (!normalized || normalized.length > max) throw new Error(`invalid_input:${field}`);
  return normalized;
}

function safeHttpUrl(value: unknown, field: string): string {
  const normalized = requiredText(value, field, MAX_URL_LENGTH);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`invalid_input:${field}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error(`invalid_input:${field}`);
  return parsed.toString();
}

export function normalizeActivationPromotionDraft(value: unknown): ActivationPromotionDraft {
  const input = (value && typeof value === "object" ? value : {}) as Partial<ActivationPromotionDraft>;
  return {
    enabled: typeof input.enabled === "boolean" ? input.enabled : DEFAULT_ACTIVATION_PROMOTION_DRAFT.enabled,
    name: typeof input.name === "string" ? input.name.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.name,
    startDate: typeof input.startDate === "string" ? input.startDate.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.startDate,
    endDate: typeof input.endDate === "string" ? input.endDate.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.endDate,
    headline: typeof input.headline === "string" ? input.headline.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.headline,
    description: typeof input.description === "string" ? input.description.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.description,
    primaryCta: typeof input.primaryCta === "string" ? input.primaryCta.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.primaryCta,
    primaryCtaUrl: typeof input.primaryCtaUrl === "string" ? input.primaryCtaUrl.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.primaryCtaUrl,
    communityCta: typeof input.communityCta === "string" ? input.communityCta.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.communityCta,
    communityCtaUrl: typeof input.communityCtaUrl === "string" ? input.communityCtaUrl.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.communityCtaUrl,
    facebookCta: typeof input.facebookCta === "string" ? input.facebookCta.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.facebookCta,
    facebookCtaUrl: typeof input.facebookCtaUrl === "string" ? input.facebookCtaUrl.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.facebookCtaUrl,
    adminCta: typeof input.adminCta === "string" ? input.adminCta.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.adminCta,
    adminCtaUrl: typeof input.adminCtaUrl === "string" ? input.adminCtaUrl.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.adminCtaUrl,
    contactCtaEnabled: typeof input.contactCtaEnabled === "boolean" ? input.contactCtaEnabled : DEFAULT_ACTIVATION_PROMOTION_DRAFT.contactCtaEnabled,
    contactCtaHeading: typeof input.contactCtaHeading === "string" ? input.contactCtaHeading.trim() : DEFAULT_ACTIVATION_PROMOTION_DRAFT.contactCtaHeading,
  };
}

export function validateActivationPromotionDraft(value: unknown): ActivationPromotionDraft {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_input:object");
  const input = value as Record<string, unknown>;
  const requiredKeys = ["enabled", "name", "startDate", "endDate", "headline", "description", "primaryCta", "primaryCtaUrl", "communityCta", "communityCtaUrl", "facebookCta", "facebookCtaUrl", "adminCta", "adminCtaUrl", "contactCtaEnabled", "contactCtaHeading"];
  if (requiredKeys.some((key) => !(key in input))) throw new Error("invalid_input:missing_field");
  const draft = normalizeActivationPromotionDraft(value);
  if (typeof input.enabled !== "boolean" || typeof input.contactCtaEnabled !== "boolean") throw new Error("invalid_input:enabled");
  requiredText(draft.name, "name", 120);
  requiredText(draft.headline, "headline", 160);
  requiredText(draft.description, "description", 1000);
  requiredText(draft.primaryCta, "primaryCta", 120);
  requiredText(draft.communityCta, "communityCta", 120);
  requiredText(draft.facebookCta, "facebookCta", 120);
  requiredText(draft.adminCta, "adminCta", 120);
  requiredText(draft.contactCtaHeading, "contactCtaHeading", 180);
  if (!dateParts(draft.startDate) || !dateParts(draft.endDate)) throw new Error("invalid_input:date");
  if (atVietnamTime(draft.endDate, true) < atVietnamTime(draft.startDate)) throw new Error("invalid_input:date_window");
  safeHttpUrl(draft.primaryCtaUrl, "primaryCtaUrl");
  safeHttpUrl(draft.communityCtaUrl, "communityCtaUrl");
  safeHttpUrl(draft.facebookCtaUrl, "facebookCtaUrl");
  safeHttpUrl(draft.adminCtaUrl, "adminCtaUrl");
  return draft;
}

export function campaignStageAt(draft: ActivationPromotionDraft, now = new Date()): ActivationPromotionStage {
  if (!draft.enabled) return "disabled";
  const start = atVietnamTime(draft.startDate);
  const end = atVietnamTime(draft.endDate, true);
  if (now < start) return "scheduled";
  if (now <= end) return "live";
  return "ended";
}

export function draftToPublicConfig(draft: ActivationPromotionDraft, revision: number, updatedAt: string | null, now = new Date()): ActivationPromotionPublicConfig {
  const normalized = normalizeActivationPromotionDraft(draft);
  return { ...normalized, revision, updatedAt, stage: campaignStageAt(normalized, now), timezone: ACTIVATION_PROMOTION_TIMEZONE };
}

export function dbRowToDraft(row: ActivationPromotionDbRow): ActivationPromotionDraft {
  const vietnamDate = (value: string): string => {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: ACTIVATION_PROMOTION_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
    const year = parts.find((part) => part.type === "year")?.value ?? "0000";
    const month = parts.find((part) => part.type === "month")?.value ?? "01";
    const day = parts.find((part) => part.type === "day")?.value ?? "01";
    return `${year}-${month}-${day}`;
  };
  return normalizeActivationPromotionDraft({
    enabled: row.enabled,
    name: row.name,
    startDate: vietnamDate(row.start_at),
    endDate: vietnamDate(row.end_at),
    headline: row.headline,
    description: row.description,
    primaryCta: row.primary_cta,
    primaryCtaUrl: row.primary_cta_url,
    communityCta: row.community_cta,
    communityCtaUrl: row.community_cta_url,
    facebookCta: row.facebook_cta,
    facebookCtaUrl: row.facebook_cta_url,
    adminCta: row.admin_cta,
    adminCtaUrl: row.admin_cta_url,
    contactCtaEnabled: row.contact_cta_enabled,
    contactCtaHeading: row.contact_cta_heading,
  });
}

export function draftToDbPayload(draft: ActivationPromotionDraft): Record<string, unknown> {
  const normalized = validateActivationPromotionDraft(draft);
  return {
    enabled: normalized.enabled,
    name: normalized.name,
    start_at: atVietnamTime(normalized.startDate).toISOString(),
    end_at: atVietnamTime(normalized.endDate, true).toISOString(),
    timezone: ACTIVATION_PROMOTION_TIMEZONE,
    headline: normalized.headline,
    description: normalized.description,
    primary_cta: normalized.primaryCta,
    primary_cta_url: normalized.primaryCtaUrl,
    community_cta: normalized.communityCta,
    community_cta_url: normalized.communityCtaUrl,
    facebook_cta: normalized.facebookCta,
    facebook_cta_url: normalized.facebookCtaUrl,
    admin_cta: normalized.adminCta,
    admin_cta_url: normalized.adminCtaUrl,
    contact_cta_enabled: normalized.contactCtaEnabled,
    contact_cta_heading: normalized.contactCtaHeading,
  };
}
