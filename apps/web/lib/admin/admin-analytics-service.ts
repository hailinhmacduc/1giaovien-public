import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminAccount } from "./admin-account-service.js";
import { adminPlanLabel } from "./plan-labels.js";
import type {
  AdminActivity,
  AdminAiQuotaProvider,
  AdminAiQuotaSnapshot,
  AdminAiQuotaUser,
  AdminFeatureUsage,
  AdminContentItem,
  AdminKpi,
  AdminRange,
  AdminTrafficDevice,
  AdminTrafficPoint,
  AdminTrafficSource,
  AdminUser,
} from "./mock-data.js";
import type { AdminLiveAnalytics } from "./admin-live-types.js";

const VIETNAM_TIME_ZONE = "Asia/Ho_Chi_Minh";
const EVENTS_PAGE_SIZE = 1_000;
const EMPTY_SNAPSHOT: AdminAiQuotaSnapshot = { totalTokens: 0, totalRequests: 0, providers: [], users: [] };

type TrafficEvent = {
  id: string;
  session_id: string;
  user_id: string | null;
  path: string;
  source: string | null;
  device: string | null;
  created_at: string;
};

type AiUsageEvent = {
  user_id: string;
  provider: string;
  input_tokens: number | null;
  output_tokens: number | null;
  success: boolean;
  created_at: string;
};

type Bucket = { label: string; start: Date; end: Date };

function zonedDateParts(value: Date): { year: number; month: number; day: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VIETNAM_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") };
}

function vnMidnight(date: Date): Date {
  const { year, month, day } = zonedDateParts(date);
  return new Date(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T00:00:00+07:00`);
}

function addDays(value: Date, amount: number): Date {
  return new Date(value.getTime() + amount * 86_400_000);
}

function addMonths(value: Date, amount: number): Date {
  const parts = zonedDateParts(value);
  const monthIndex = parts.month - 1 + amount;
  const year = parts.year + Math.floor(monthIndex / 12);
  const month = ((monthIndex % 12) + 12) % 12 + 1;
  return new Date(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01T00:00:00+07:00`);
}

export function rangeWindow(range: AdminRange, now: Date): { start: Date; end: Date } {
  const today = vnMidnight(now);
  if (range === "today") return { start: today, end: addDays(today, 1) };
  if (range === "7d") return { start: addDays(today, -6), end: addDays(today, 1) };
  if (range === "30d") return { start: addDays(today, -29), end: addDays(today, 1) };
  const month = zonedDateParts(today).month;
  const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
  const year = zonedDateParts(today).year;
  const start = new Date(`${year}-${String(quarterStartMonth).padStart(2, "0")}-01T00:00:00+07:00`);
  return { start, end: addMonths(start, 3) };
}

export function bucketsForRange(range: AdminRange, now: Date): Bucket[] {
  const { start, end } = rangeWindow(range, now);
  if (range === "today") {
    return Array.from({ length: 24 }, (_, hour) => ({
      label: `${String(hour).padStart(2, "0")}:00`,
      start: new Date(start.getTime() + hour * 3_600_000),
      end: new Date(start.getTime() + (hour + 1) * 3_600_000),
    }));
  }
  if (range === "quarter") {
    return Array.from({ length: 3 }, (_, index) => {
      const bucketStart = addMonths(start, index);
      return { label: new Intl.DateTimeFormat("vi-VN", { month: "long", timeZone: VIETNAM_TIME_ZONE }).format(bucketStart), start: bucketStart, end: addMonths(start, index + 1) };
    });
  }
  const dayCount = range === "7d" ? 7 : 30;
  return Array.from({ length: dayCount }, (_, index) => {
    const bucketStart = addDays(start, index);
    return {
      label: range === "7d"
        ? new Intl.DateTimeFormat("vi-VN", { weekday: "short", timeZone: VIETNAM_TIME_ZONE }).format(bucketStart)
        : new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", timeZone: VIETNAM_TIME_ZONE }).format(bucketStart),
      start: bucketStart,
      end: addDays(bucketStart, 1),
    };
  });
}

function bucketIndex(event: TrafficEvent, buckets: Bucket[]): number {
  const timestamp = Date.parse(event.created_at);
  return buckets.findIndex((bucket) => timestamp >= bucket.start.getTime() && timestamp < bucket.end.getTime());
}

async function fetchTrafficEvents(service: SupabaseClient, start: Date, end: Date): Promise<TrafficEvent[]> {
  const events: TrafficEvent[] = [];
  for (let offset = 0; ; offset += EVENTS_PAGE_SIZE) {
    const result = await service
      .from("admin_traffic_events")
      .select("id, session_id, user_id, path, source, device, created_at")
      .gte("created_at", start.toISOString())
      .lt("created_at", end.toISOString())
      .order("created_at", { ascending: true })
      .range(offset, offset + EVENTS_PAGE_SIZE - 1);
    if (result.error) {
      // The migration is required for live analytics. Returning an empty result
      // keeps the console honest (zero, never fabricated numbers) while making
      // the missing migration visible in server logs.
      console.error("admin traffic analytics unavailable", result.error.message);
      return [];
    }
    const page = (result.data ?? []) as TrafficEvent[];
    events.push(...page);
    if (page.length < EVENTS_PAGE_SIZE) return events;
  }
}

async function fetchAiEvents(service: SupabaseClient, start: Date, end: Date): Promise<AiUsageEvent[]> {
  const events: AiUsageEvent[] = [];
  for (let offset = 0; ; offset += EVENTS_PAGE_SIZE) {
    const result = await service
      .from("ai_usage_events")
      .select("user_id, provider, input_tokens, output_tokens, success, created_at")
      .gte("created_at", start.toISOString())
      .lt("created_at", end.toISOString())
      .order("created_at", { ascending: true })
      .range(offset, offset + EVENTS_PAGE_SIZE - 1);
    if (result.error) {
      console.error("admin AI quota analytics unavailable", result.error.message);
      return [];
    }
    const page = (result.data ?? []) as AiUsageEvent[];
    events.push(...page);
    if (page.length < EVENTS_PAGE_SIZE) return events;
  }
}

function sourceLabel(source: string | null): string {
  if (!source || source === "direct") return "Trực tiếp";
  if (source === "search") return "Tìm kiếm tự nhiên";
  if (source === "social") return "Mạng xã hội";
  if (source === "internal") return "Điều hướng nội bộ";
  return "Giới thiệu";
}

function deviceLabel(device: string | null): { id: "desktop" | "mobile" | "tablet"; name: string } {
  if (device === "mobile") return { id: "mobile", name: "Mobile" };
  if (device === "tablet") return { id: "tablet", name: "Tablet" };
  return { id: "desktop", name: "Desktop" };
}

function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function buildTraffic(range: AdminRange, now: Date, current: TrafficEvent[], previous: TrafficEvent[]): { points: AdminTrafficPoint[]; sources: AdminTrafficSource[]; totals: { users: number; sessions: number }; devices: AdminTrafficDevice[]; averageSessionSeconds: number | null } {
  const buckets = bucketsForRange(range, now);
  const pointSets = buckets.map(() => ({ sessions: new Set<string>(), users: new Set<string>() }));
  for (const event of current) {
    const index = bucketIndex(event, buckets);
    if (index < 0) continue;
    const point = pointSets[index]!;
    point.sessions.add(event.session_id || event.id);
    if (event.user_id) point.users.add(event.user_id);
  }
  const points = buckets.map((bucket, index) => ({ label: bucket.label, users: pointSets[index]!.users.size, sessions: pointSets[index]!.sessions.size }));
  const totalSessions = new Set(current.map((event) => event.session_id || event.id)).size;
  const totalUsers = new Set(current.flatMap((event) => event.user_id ? [event.user_id] : [])).size;

  const sourceMap = new Map<string, { sessions: Set<string>; users: Set<string> }>();
  const previousSourceMap = new Map<string, Set<string>>();
  const currentSessionSources = new Map<string, string>();
  for (const event of current) {
    const sessionId = event.session_id || event.id;
    const key = currentSessionSources.get(sessionId) ?? sourceLabel(event.source);
    currentSessionSources.set(sessionId, key);
    const entry = sourceMap.get(key) ?? { sessions: new Set<string>(), users: new Set<string>() };
    entry.sessions.add(sessionId);
    if (event.user_id) entry.users.add(event.user_id);
    sourceMap.set(key, entry);
  }
  const previousSessionSources = new Map<string, string>();
  for (const event of previous) {
    const sessionId = event.session_id || event.id;
    const key = previousSessionSources.get(sessionId) ?? sourceLabel(event.source);
    previousSessionSources.set(sessionId, key);
    const sessions = previousSourceMap.get(key) ?? new Set<string>();
    sessions.add(sessionId);
    previousSourceMap.set(key, sessions);
  }
  const sources = [...sourceMap.entries()].map(([name, entry]) => ({
    id: name.toLocaleLowerCase("vi").replaceAll(" ", "-") || "direct",
    name,
    sessions: entry.sessions.size,
    users: entry.users.size,
    share: totalSessions ? Math.round((entry.sessions.size / totalSessions) * 1000) / 10 : 0,
    change: percentChange(entry.sessions.size, previousSourceMap.get(name)?.size ?? 0),
  })).sort((a, b) => b.sessions - a.sessions);

  const deviceMap = new Map<string, Set<string>>();
  const sessionDevices = new Map<string, "desktop" | "mobile" | "tablet">();
  for (const event of current) {
    const sessionId = event.session_id || event.id;
    const deviceId = sessionDevices.get(sessionId) ?? deviceLabel(event.device).id;
    sessionDevices.set(sessionId, deviceId);
    const sessions = deviceMap.get(deviceId) ?? new Set<string>();
    sessions.add(sessionId);
    deviceMap.set(deviceId, sessions);
  }
  const devices = (["desktop", "mobile", "tablet"] as const).flatMap((id) => {
    const sessions = deviceMap.get(id)?.size ?? 0;
    if (!sessions) return [];
    const name = deviceLabel(id).name;
    return [{ id, name, sessions, share: totalSessions ? Math.round((sessions / totalSessions) * 1000) / 10 : 0 }];
  });

  const sessionTimes = new Map<string, { first: number; last: number }>();
  for (const event of current) {
    const id = event.session_id || event.id;
    const timestamp = Date.parse(event.created_at);
    const previousTime = sessionTimes.get(id);
    if (!previousTime) sessionTimes.set(id, { first: timestamp, last: timestamp });
    else { previousTime.first = Math.min(previousTime.first, timestamp); previousTime.last = Math.max(previousTime.last, timestamp); }
  }
  const durations = [...sessionTimes.values()].map((time) => Math.max(0, time.last - time.first) / 1000).filter((seconds) => seconds > 0);
  const averageSessionSeconds = durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : null;
  return { points, sources, totals: { users: totalUsers, sessions: totalSessions }, devices, averageSessionSeconds };
}

function providerDetails(value: string): { id: string; name: string } {
  if (/9router/i.test(value)) return { id: "9router", name: "9router" };
  if (/deepseek/i.test(value)) return { id: "deepseek", name: "DeepSeek" };
  return { id: value.toLocaleLowerCase("en").replace(/[^a-z0-9]+/g, "-") || "unknown", name: value || "Không xác định" };
}

function buildAiQuota(events: AiUsageEvent[], accounts: AdminAccount[]): AdminAiQuotaSnapshot {
  if (!events.length) return EMPTY_SNAPSHOT;
  const accountMap = new Map(accounts.map((account) => [account.id, account]));
  const providers = new Map<string, { name: string; tokens: number; requests: number }>();
  const users = new Map<string, { tokens: number; requests: number; providers: Map<string, number> }>();
  for (const event of events) {
    const provider = providerDetails(event.provider);
    const tokens = Math.max(0, Number(event.input_tokens ?? 0) + Number(event.output_tokens ?? 0));
    const providerEntry = providers.get(provider.id) ?? { name: provider.name, tokens: 0, requests: 0 };
    providerEntry.tokens += tokens;
    providerEntry.requests += 1;
    providers.set(provider.id, providerEntry);
    const userEntry = users.get(event.user_id) ?? { tokens: 0, requests: 0, providers: new Map<string, number>() };
    userEntry.tokens += tokens;
    userEntry.requests += 1;
    userEntry.providers.set(provider.id, (userEntry.providers.get(provider.id) ?? 0) + tokens);
    users.set(event.user_id, userEntry);
  }
  const totalTokens = [...providers.values()].reduce((sum, value) => sum + value.tokens, 0);
  const providerRows: AdminAiQuotaProvider[] = [...providers.entries()].map(([id, value]) => ({ id, name: value.name, tokens: value.tokens, requests: value.requests, share: totalTokens ? Math.round((value.tokens / totalTokens) * 1000) / 10 : 0 })).sort((a, b) => b.tokens - a.tokens);
  const userRows: AdminAiQuotaUser[] = [...users.entries()].map(([id, value]) => {
    const account = accountMap.get(id);
    const providerId = [...value.providers.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "unknown";
    return { id, initials: initials(account?.fullName || account?.email || "TK"), name: account?.fullName || account?.email || "Tài khoản không còn tồn tại", tokens: value.tokens, requests: value.requests, provider: providers.get(providerId)?.name ?? providerId };
  }).sort((a, b) => b.tokens - a.tokens).slice(0, 8);
  return { totalTokens, totalRequests: events.length, providers: providerRows, users: userRows };
}

function initials(value: string): string {
  return value.trim().split(/\s+/).filter(Boolean).slice(-2).map((part) => part[0]).join("").toLocaleUpperCase() || "TK";
}

export function accountToUser(account: AdminAccount): AdminUser {
  const plan = adminPlanLabel(account.plan);
  return {
    id: account.id,
    initials: initials(account.fullName || account.email),
    name: account.fullName || account.email || "Tài khoản chưa đặt tên",
    email: account.email,
    role: account.role,
    plan,
    status: account.accountStatus === "locked" ? "paused" : account.accountStatus,
    lastActive: account.lastSignInAt ?? account.createdAt,
    events: [],
    topFeatures: [],
    account,
  };
}

export function formatRelative(value: string, now: Date): string {
  const seconds = Math.max(0, Math.round((now.getTime() - Date.parse(value)) / 1000));
  if (seconds < 60) return `${seconds} giây trước`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return `${Math.round(hours / 24)} ngày trước`;
}

function featureName(path: string): string | null {
  if (/lesson-plan|soan-giao-an|dashboard/i.test(path)) return "Tạo giáo án";
  if (/material|hoc-lieu/i.test(path)) return "Kho học liệu";
  if (/slide/i.test(path)) return "Slide bài giảng";
  if (/worksheet|phieu/i.test(path)) return "Phiếu học tập";
  return null;
}

function buildFeatureUsage(events: TrafficEvent[]): AdminFeatureUsage[] {
  const featureSessions = new Map<string, Set<string>>();
  for (const event of events) {
    const feature = featureName(event.path);
    if (!feature) continue;
    const sessions = featureSessions.get(feature) ?? new Set<string>();
    sessions.add(event.session_id || event.id);
    featureSessions.set(feature, sessions);
  }
  const total = [...featureSessions.values()].reduce((sum, sessions) => sum + sessions.size, 0);
  return [...featureSessions.entries()].map(([name, sessions]) => ({ name, sessions: sessions.size, share: total ? Math.round((sessions.size / total) * 1000) / 10 : 0 })).sort((a, b) => b.sessions - a.sessions);
}

function buildActivities(traffic: TrafficEvent[], ai: AiUsageEvent[], accounts: AdminAccount[], now: Date): AdminActivity[] {
  const accountMap = new Map(accounts.map((account) => [account.id, account]));
  const items: AdminActivity[] = [];
  for (const event of traffic.slice(-10).reverse()) {
    const account = event.user_id ? accountMap.get(event.user_id) : undefined;
    items.push({ id: `traffic-${event.id}`, at: event.created_at, actor: account?.fullName || account?.email || "Khách truy cập", action: "Xem trang", surface: featureName(event.path) ?? "Phần mềm", relativeTime: formatRelative(event.created_at, now), detail: event.path });
  }
  for (const event of ai.slice(-10).reverse()) {
    const account = accountMap.get(event.user_id);
    items.push({ id: `ai-${event.user_id}-${event.created_at}`, at: event.created_at, actor: account?.fullName || account?.email || "Tài khoản không còn tồn tại", action: "Gọi AI", surface: "Quota AI", relativeTime: formatRelative(event.created_at, now), detail: providerDetails(event.provider).name });
  }
  for (const account of [...accounts].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 5)) {
    items.push({ id: `account-${account.id}`, at: account.createdAt, actor: "Hệ thống", action: "Tạo tài khoản", surface: "Tài khoản", relativeTime: formatRelative(account.createdAt, now), detail: account.email || "Tài khoản mới" });
  }
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 8);
}

export async function getAdminLiveAnalytics(service: SupabaseClient, accounts: AdminAccount[], now = new Date()): Promise<AdminLiveAnalytics> {
  const ranges: AdminRange[] = ["today", "7d", "30d", "quarter"];
  const windows = ranges.map((range) => rangeWindow(range, now));
  const earliest = windows.reduce((date, window) => window.start < date ? window.start : date, windows[0]!.start);
  const latest = windows.reduce((date, window) => window.end > date ? window.end : date, windows[0]!.end);
  const [trafficEvents, aiEvents] = await Promise.all([fetchTrafficEvents(service, earliest, latest), fetchAiEvents(service, earliest, latest)]);

  const traffic = {} as AdminLiveAnalytics["traffic"];
  const aiQuota = {} as AdminLiveAnalytics["aiQuota"];
  for (const range of ranges) {
    const window = rangeWindow(range, now);
    const current = trafficEvents.filter((event) => { const timestamp = Date.parse(event.created_at); return timestamp >= window.start.getTime() && timestamp < window.end.getTime(); });
    const previousWindow = { start: new Date(window.start.getTime() - (window.end.getTime() - window.start.getTime())), end: window.start };
    const previous = trafficEvents.filter((event) => { const timestamp = Date.parse(event.created_at); return timestamp >= previousWindow.start.getTime() && timestamp < previousWindow.end.getTime(); });
    const built = buildTraffic(range, now, current, previous);
    if (!traffic.points) traffic.points = {} as AdminLiveAnalytics["traffic"]["points"];
    if (!traffic.sources) traffic.sources = {} as AdminLiveAnalytics["traffic"]["sources"];
    if (!traffic.totals) traffic.totals = {} as AdminLiveAnalytics["traffic"]["totals"];
    traffic.points[range] = built.points;
    traffic.sources[range] = built.sources;
    traffic.totals[range] = built.totals;
    traffic.devices = range === "today" ? built.devices : traffic.devices;
    traffic.averageSessionSeconds = range === "today" ? built.averageSessionSeconds : traffic.averageSessionSeconds;
    aiQuota[range] = buildAiQuota(aiEvents.filter((event) => { const timestamp = Date.parse(event.created_at); return timestamp >= window.start.getTime() && timestamp < window.end.getTime(); }), accounts);
  }
  traffic.devices ??= [];
  traffic.totals ??= { today: { users: 0, sessions: 0 }, "7d": { users: 0, sessions: 0 }, "30d": { users: 0, sessions: 0 }, quarter: { users: 0, sessions: 0 } };
  traffic.averageSessionSeconds ??= null;
  const todayWindow = rangeWindow("today", now);
  const todayTraffic = trafficEvents.filter((event) => { const timestamp = Date.parse(event.created_at); return timestamp >= todayWindow.start.getTime() && timestamp < todayWindow.end.getTime(); });
  const todaySessions = new Set(todayTraffic.map((event) => event.session_id || event.id)).size;
  const todayUsers = new Set(todayTraffic.flatMap((event) => event.user_id ? [event.user_id] : [])).size;
  const todayQuota = aiQuota.today ?? EMPTY_SNAPSHOT;
  const newAccountsToday = accounts.filter((account) => { const timestamp = Date.parse(account.createdAt); return timestamp >= todayWindow.start.getTime() && timestamp < todayWindow.end.getTime(); }).length;
  const trend = (values: number[]) => values.length ? values.slice(-7) : [0];
  const kpis: AdminKpi[] = [
    { label: "Người dùng hoạt động", value: todayUsers.toLocaleString("vi-VN"), comparison: "Dữ liệu page view thực tế", trend: trend((traffic.points.today ?? []).map((point) => point.users)) },
    { label: "Phiên truy cập", value: todaySessions.toLocaleString("vi-VN"), comparison: "Dữ liệu session thực tế", trend: trend((traffic.points.today ?? []).map((point) => point.sessions)) },
    { label: "Lượt gọi AI", value: todayQuota.totalRequests.toLocaleString("vi-VN"), comparison: "Từ ai_usage_events", trend: [todayQuota.totalRequests] },
    { label: "Tài khoản tạo hôm nay", value: newAccountsToday.toLocaleString("vi-VN"), comparison: "Từ Supabase Auth", trend: [newAccountsToday] },
  ];
  return {
    generatedAt: now.toISOString(),
    kpis,
    traffic,
    aiQuota,
    featureUsage: buildFeatureUsage(todayTraffic),
    activities: buildActivities(todayTraffic, aiEvents.filter((event) => { const timestamp = Date.parse(event.created_at); return timestamp >= todayWindow.start.getTime() && timestamp < todayWindow.end.getTime(); }), accounts, now),
    users: accounts.map(accountToUser),
  };
}

function contentStatus(value: string): "published" | "attention" | "processing" {
  if (["ready", "published", "completed"].includes(value)) return "published";
  if (["failed", "error", "rejected"].includes(value)) return "attention";
  return "processing";
}

/** Reads content inventory from real product tables; no sample rows are synthesized. */
export async function getAdminContentItems(service: SupabaseClient, accounts: AdminAccount[]): Promise<AdminContentItem[]> {
  const accountMap = new Map(accounts.map((account) => [account.id, account]));
  const [sources, derivatives, worksheets] = await Promise.all([
    service.from("source_documents").select("id, filename, status, uploaded_by_user_id, updated_at").order("updated_at", { ascending: false }).limit(100),
    service.from("derivative_outputs").select("id, kind, status, created_by_user_id, updated_at").order("updated_at", { ascending: false }).limit(100),
    service.from("worksheets").select("id, title, status, created_by_user_id, updated_at").order("updated_at", { ascending: false }).limit(100),
  ]);
  for (const result of [sources, derivatives, worksheets]) {
    if (result.error) console.error("admin content inventory unavailable", result.error.message);
  }
  const sourceItems: AdminContentItem[] = (sources.data ?? []).map((row: any) => ({
    id: row.id,
    title: row.filename,
    type: "Kho học liệu",
    owner: accountMap.get(row.uploaded_by_user_id)?.fullName || accountMap.get(row.uploaded_by_user_id)?.email || "Tài khoản không còn tồn tại",
    status: contentStatus(String(row.status)),
    updatedAt: row.updated_at,
    coverage: null,
  }));
  const derivativeItems: AdminContentItem[] = (derivatives.data ?? []).map((row: any) => ({
    id: row.id,
    title: String(row.kind),
    type: /slide/i.test(String(row.kind)) ? "Slide" : "Phiếu học tập",
    owner: accountMap.get(row.created_by_user_id)?.fullName || accountMap.get(row.created_by_user_id)?.email || "Tài khoản không còn tồn tại",
    status: contentStatus(String(row.status)),
    updatedAt: row.updated_at,
    coverage: null,
  }));
  const worksheetItems: AdminContentItem[] = (worksheets.data ?? []).map((row: any) => ({
    id: row.id,
    title: row.title || "Phiếu học tập",
    type: "Phiếu học tập",
    owner: accountMap.get(row.created_by_user_id)?.fullName || accountMap.get(row.created_by_user_id)?.email || "Tài khoản không còn tồn tại",
    status: contentStatus(String(row.status)),
    updatedAt: row.updated_at,
    coverage: null,
  }));
  return [...sourceItems, ...derivativeItems, ...worksheetItems].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 200);
}
