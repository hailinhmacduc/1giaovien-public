import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountToUser, bucketsForRange, formatRelative, rangeWindow } from "./admin-analytics-service.js";
import { listAdminAccountPage } from "./admin-account-service.js";
import { cacheAdminRead } from "./admin-read-cache.js";
import type { AdminPanelAccess } from "./admin-access.js";
import type { AdminLiveAnalytics } from "./admin-live-types.js";
import type { AdminActivity, AdminAiQuotaSnapshot, AdminContentItem, AdminContentStatus, AdminFeatureUsage, AdminRange } from "./mock-data.js";

export type AdminSummarySurface = "overview" | "traffic" | "behavior" | "activity";
type Query = { surface: AdminSummarySurface; range?: AdminRange; now?: Date };
type TrafficSummary = { points: AdminLiveAnalytics["traffic"]["points"][AdminRange]; sources: AdminLiveAnalytics["traffic"]["sources"][AdminRange]; totals: { users: number; sessions: number }; previousTotals?: { users: number; sessions: number } | null; topPages?: AdminLiveAnalytics["traffic"]["topPages"]; engagement?: AdminLiveAnalytics["traffic"]["engagement"]; devices: AdminLiveAnalytics["traffic"]["devices"]; averageSessionSeconds: number | null };

async function rpc<T>(service: SupabaseClient, name: string, params: Record<string, unknown>): Promise<T> {
  const result = await service.rpc(name, params);
  if (result.error) throw result.error;
  if (result.data === null || result.data === undefined) throw new Error("admin_summary_unavailable");
  return result.data as T;
}

/** Read cache is entered only with the caller's freshly resolved Admin access. */
export function getCachedAdminSummary(service: SupabaseClient, access: AdminPanelAccess, query: Query) {
  const now = query.now ?? new Date();
  return cacheAdminRead("analytics", access.userId, [access.role, query.surface, query.range ?? "today", rangeWindow("today", now).start.toISOString()], () => getAdminSummary(service, { ...query, now }));
}

export async function getAdminSummary(service: SupabaseClient, { surface, range = "today", now = new Date() }: Query): Promise<AdminLiveAnalytics> {
  const window = rangeWindow(range, now);
  const today = rangeWindow("today", now);
  const params = { p_start: window.start.toISOString(), p_end: window.end.toISOString() };
  const todayParams = { p_start: today.start.toISOString(), p_end: today.end.toISOString() };
  const result: AdminLiveAnalytics = {
    generatedAt: now.toISOString(), kpis: [], featureUsage: [], activities: [], users: [],
    traffic: { points: { today: [], "7d": [], "30d": [], quarter: [] }, sources: { today: [], "7d": [], "30d": [], quarter: [] }, totals: { today: { users: 0, sessions: 0 }, "7d": { users: 0, sessions: 0 }, "30d": { users: 0, sessions: 0 }, quarter: { users: 0, sessions: 0 } }, devices: [], averageSessionSeconds: null },
    aiQuota: { today: { totalTokens: 0, totalRequests: 0, providers: [], users: [] }, "7d": { totalTokens: 0, totalRequests: 0, providers: [], users: [] }, "30d": { totalTokens: 0, totalRequests: 0, providers: [], users: [] }, quarter: { totalTokens: 0, totalRequests: 0, providers: [], users: [] } },
  };
  const readTraffic = async () => {
    const summary = await rpc<TrafficSummary>(service, "admin_traffic_summary", { ...params, p_previous_start: new Date(window.start.getTime() - (window.end.getTime() - window.start.getTime())).toISOString(), p_buckets: bucketsForRange(range, now).map(bucket => ({ label: bucket.label, start: bucket.start.toISOString(), end: bucket.end.toISOString() })) });
    result.traffic.points[range] = summary.points; result.traffic.sources[range] = summary.sources; result.traffic.totals[range] = summary.totals;
    result.traffic.devices = summary.devices; result.traffic.averageSessionSeconds = summary.averageSessionSeconds;
    result.traffic.previousTotals = summary.previousTotals ?? null; result.traffic.topPages = summary.topPages ?? []; result.traffic.engagement = summary.engagement ?? null;
  };
  /** Quota AI now lives on the traffic surface, so it follows the range the admin picked. */
  const readAi = async (key: AdminRange = "today", window = todayParams) => {
    const summary = await rpc<AdminAiQuotaSnapshot>(service, "admin_ai_summary", window);
    result.aiQuota[key] = { ...summary, users: (summary.users ?? []).map(user => ({ ...user, initials: user.name.trim().split(/\s+/u).slice(-2).map(part => part[0]).join("").toLocaleUpperCase() || "TK" })) };
  };
  const readFeatures = async (window = todayParams) => { result.featureUsage = await rpc<AdminFeatureUsage[]>(service, "admin_feature_summary", window); };
  const readActivities = async () => {
    const activities = await rpc<AdminActivity[]>(service, "admin_activity_summary", todayParams);
    result.activities = activities.map(activity => ({ ...activity, relativeTime: formatRelative(activity.at, now) }));
  };
  if (surface === "traffic") await Promise.all([readTraffic(), readAi(range, params), readFeatures(params)]);
  else if (surface === "behavior") await Promise.all([readAi(), readFeatures()]);
  else if (surface === "activity") await readActivities();
  else {
    const [, , , , accounts, newAccounts] = await Promise.all([readTraffic(), readAi(), readFeatures(), readActivities(), listAdminAccountPage(service, { pageSize: 20 }), rpc<number>(service, "admin_new_account_count", todayParams)]);
    result.users = accounts.accounts.map(accountToUser);
    result.accountsTotal = accounts.total;
    const totals = result.traffic.totals[range];
    result.kpis = [
      { label: "Người dùng hoạt động", value: totals.users.toLocaleString("vi-VN"), comparison: "Dữ liệu page view thực tế", trend: result.traffic.points[range].map(point => point.users).slice(-7) },
      { label: "Phiên truy cập", value: totals.sessions.toLocaleString("vi-VN"), comparison: "Dữ liệu session thực tế", trend: result.traffic.points[range].map(point => point.sessions).slice(-7) },
      { label: "Lượt gọi AI", value: result.aiQuota.today.totalRequests.toLocaleString("vi-VN"), comparison: "Hôm nay · GMT+7", trend: [result.aiQuota.today.totalRequests] },
      { label: "Tài khoản tạo hôm nay", value: newAccounts.toLocaleString("vi-VN"), comparison: "Từ Supabase Auth", trend: [newAccounts] },
    ];
  }
  return result;
}

export type AdminContentPageData = { items: AdminContentItem[]; total: number; page: number; pageSize: number; summary: { total: number; attention: number } };
export async function getAdminContentPage(service: SupabaseClient, { page = 1, pageSize = 20, status = "all" }: { page?: number; pageSize?: number; status?: AdminContentStatus | "all" } = {}): Promise<AdminContentPageData> {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100 || !["all", "published", "attention", "processing"].includes(status)) throw new Error("invalid_input");
  return rpc<AdminContentPageData>(service, "admin_content_page", { p_page: page, p_page_size: pageSize, p_status: status });
}
