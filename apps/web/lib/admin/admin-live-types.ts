import type {
  AdminActivity,
  AdminAiQuotaSnapshot,
  AdminFeatureUsage,
  AdminKpi,
  AdminRange,
  AdminTrafficDevice,
  AdminTrafficPoint,
  AdminTrafficSource,
  AdminUser,
} from "./mock-data.js";

export type AdminTrafficPage = { path: string; views: number; sessions: number; share: number };

export type AdminTrafficEngagement = {
  pageViews: number;
  pagesPerSession: number;
  singlePageSessions: number;
  singlePageShare: number;
  signedInSessions: number;
  guestSessions: number;
  returningUsers: number;
  newUsers: number;
};

export type AdminTrafficAnalytics = {
  points: Record<AdminRange, AdminTrafficPoint[]>;
  sources: Record<AdminRange, AdminTrafficSource[]>;
  totals: Record<AdminRange, { users: number; sessions: number }>;
  /** Same window length immediately before the selected range, for period-over-period deltas. */
  previousTotals?: { users: number; sessions: number } | null;
  topPages?: AdminTrafficPage[];
  engagement?: AdminTrafficEngagement | null;
  devices: AdminTrafficDevice[];
  averageSessionSeconds: number | null;
};

export type AdminLiveAnalytics = {
  accountsTotal?: number;
  generatedAt: string;
  kpis: AdminKpi[];
  traffic: AdminTrafficAnalytics;
  aiQuota: Record<AdminRange, AdminAiQuotaSnapshot>;
  featureUsage: AdminFeatureUsage[];
  activities: AdminActivity[];
  users: AdminUser[];
};
