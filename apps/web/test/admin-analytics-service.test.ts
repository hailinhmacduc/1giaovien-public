import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { getAdminLiveAnalytics } from "../lib/admin/admin-analytics-service.js";
import type { AdminAccount } from "../lib/admin/admin-account-service.js";

type QueryResult = { data: unknown; error: null };

function query(result: QueryResult) {
  const chain = {
    select: () => chain,
    gte: () => chain,
    lt: () => chain,
    order: () => chain,
    limit: () => chain,
    range: () => chain,
    then: (resolve: (value: QueryResult) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

const accounts: AdminAccount[] = [
  {
    id: "user-1",
    email: "teacher@example.test",
    fullName: "Cô Mai",
    school: null,
    role: "Giáo viên",
    plan: "pro",
    subscriptionStatus: "active",
    expiresAt: null,
    accountStatus: "active",
    createdAt: "2026-08-27T00:00:00.000Z",
    lastSignInAt: "2026-08-28T01:00:00.000Z",
    deletionRequestedAt: null,
    purgeAfter: null,
  },
  {
    id: "user-2",
    email: "new@example.test",
    fullName: "Thầy Nam",
    school: null,
    role: "Giáo viên",
    plan: "free",
    subscriptionStatus: "active",
    expiresAt: null,
    accountStatus: "active",
    createdAt: "2026-08-28T02:00:00.000Z",
    lastSignInAt: null,
    deletionRequestedAt: null,
    purgeAfter: null,
  },
];

describe("live admin analytics", () => {
  it("aggregates real page views and AI usage in Vietnam time without fixture values", async () => {
    const trafficEvents = [
      { id: "p1", session_id: "s1", user_id: "user-1", path: "/dashboard", source: "direct", device: "desktop", created_at: "2026-08-28T00:00:00.000Z" },
      { id: "p2", session_id: "s1", user_id: "user-1", path: "/lesson-plan", source: "search", device: "desktop", created_at: "2026-08-28T01:00:00.000Z" },
      { id: "p3", session_id: "s2", user_id: "user-2", path: "/materials", source: "social", device: "mobile", created_at: "2026-08-28T01:30:00.000Z" },
      { id: "p4", session_id: "s-old", user_id: "user-1", path: "/dashboard", source: "direct", device: "desktop", created_at: "2026-08-27T00:00:00.000Z" },
    ];
    const aiEvents = [
      { user_id: "user-1", provider: "9router", input_tokens: 100, output_tokens: 40, success: true, created_at: "2026-08-28T00:10:00.000Z" },
      { user_id: "user-2", provider: "deepseek", input_tokens: 20, output_tokens: 30, success: true, created_at: "2026-08-28T01:40:00.000Z" },
    ];
    const service = {
      from(table: string) {
        if (table === "admin_traffic_events") return query({ data: trafficEvents, error: null });
        if (table === "ai_usage_events") return query({ data: aiEvents, error: null });
        throw new Error(`Unexpected table ${table}`);
      },
    };

    const snapshot = await getAdminLiveAnalytics(service as never, accounts, new Date("2026-08-28T04:00:00.000Z"));

    expect(snapshot.kpis[0]).toMatchObject({ label: "Người dùng hoạt động", value: "2" });
    expect(snapshot.kpis[1]).toMatchObject({ label: "Phiên truy cập", value: "2" });
    expect(snapshot.kpis[2]).toMatchObject({ label: "Lượt gọi AI", value: "2" });
    expect(snapshot.kpis[3]).toMatchObject({ label: "Tài khoản tạo hôm nay", value: "1" });
    expect(snapshot.traffic.points.today.find((point) => point.label === "07:00")).toEqual({ label: "07:00", users: 1, sessions: 1 });
    expect(snapshot.traffic.totals.today).toEqual({ users: 2, sessions: 2 });
    expect(snapshot.traffic.sources.today.reduce((sum, source) => sum + source.share, 0)).toBe(100);
    expect(snapshot.traffic.averageSessionSeconds).toBe(3600);
    expect(snapshot.aiQuota.today.totalTokens).toBe(190);
    expect(snapshot.aiQuota.today.totalRequests).toBe(2);
    expect(snapshot.aiQuota.today.users[0]).toMatchObject({ id: "user-1", name: "Cô Mai", tokens: 140, provider: "9router" });
    expect(snapshot.featureUsage).toEqual([
      { name: "Tạo giáo án", sessions: 1, share: 50 },
      { name: "Kho học liệu", sessions: 1, share: 50 },
    ]);
  });

  it("returns empty live states when telemetry migration has not been applied", async () => {
    const service = {
      from(table: string) {
        return query({ data: null, error: table === "admin_traffic_events" ? null : null });
      },
    };

    const snapshot = await getAdminLiveAnalytics(service as never, [], new Date("2026-08-28T04:00:00.000Z"));

    expect(snapshot.kpis.map((item) => item.value)).toEqual(["0", "0", "0", "0"]);
    expect(snapshot.traffic.points.today.every((point) => point.users === 0 && point.sessions === 0)).toBe(true);
    expect(snapshot.aiQuota.today).toEqual({ totalTokens: 0, totalRequests: 0, providers: [], users: [] });
  });
});
