import { describe, expect, it, vi } from "vitest";
import { getAdminSummary } from "../lib/admin/admin-summary-service.js";

describe("requested Admin summaries", () => {
  it("reads traffic, AI quota and features for the chosen Vietnam window including the previous equal-duration window", async () => {
    const rpc = vi.fn(async (name: string) => ({
      data: name === "admin_traffic_summary"
        ? { points: [{ label: "07:00", users: 2, sessions: 3 }], sources: [], totals: { users: 2, sessions: 3 }, previousTotals: { users: 1, sessions: 2 }, topPages: [{ path: "/lessons", views: 4, sessions: 3, share: 100 }], engagement: { pageViews: 4, pagesPerSession: 1.3, singlePageSessions: 2, singlePageShare: 66.7, signedInSessions: 2, guestSessions: 1, returningUsers: 1, newUsers: 1 }, devices: [], averageSessionSeconds: 60 }
        : name === "admin_ai_summary" ? { totalTokens: 190, totalRequests: 2, totalUsers: 2, providers: [], users: [] } : [],
      error: null,
    }));
    const result = await getAdminSummary({ rpc, from: () => { throw new Error("raw event read"); } } as never, { surface: "traffic", range: "today", now: new Date("2026-08-28T04:00:00Z") });
    expect(result.traffic.totals.today).toEqual({ users: 2, sessions: 3 });
    expect(result.traffic.points.today[0]).toEqual({ label: "07:00", users: 2, sessions: 3 });
    expect(result.traffic.previousTotals).toEqual({ users: 1, sessions: 2 });
    expect(result.traffic.engagement?.pageViews).toBe(4);
    expect(result.traffic.topPages?.[0]?.path).toBe("/lessons");
    expect(result.aiQuota.today.totalTokens).toBe(190);
    expect(rpc.mock.calls.map(call => call[0]).sort()).toEqual(["admin_ai_summary", "admin_feature_summary", "admin_traffic_summary"]);
    expect(rpc).toHaveBeenCalledWith("admin_traffic_summary", expect.objectContaining({ p_start: "2026-08-27T17:00:00.000Z", p_end: "2026-08-28T17:00:00.000Z", p_previous_start: "2026-08-26T17:00:00.000Z" }));
    expect(rpc).toHaveBeenCalledWith("admin_ai_summary", { p_start: "2026-08-27T17:00:00.000Z", p_end: "2026-08-28T17:00:00.000Z" });
  });

  it("keeps the Quota AI block on the same range as the traffic chart", async () => {
    const rpc = vi.fn(async (name: string) => ({
      data: name === "admin_traffic_summary"
        ? { points: [], sources: [], totals: { users: 0, sessions: 0 }, devices: [], averageSessionSeconds: null }
        : name === "admin_ai_summary" ? { totalTokens: 900, totalRequests: 5, totalUsers: 3, providers: [], users: [] } : [],
      error: null,
    }));
    const result = await getAdminSummary({ rpc } as never, { surface: "traffic", range: "7d", now: new Date("2026-08-28T04:00:00Z") });
    expect(result.aiQuota["7d"].totalTokens).toBe(900);
    expect(rpc).toHaveBeenCalledWith("admin_ai_summary", { p_start: "2026-08-21T17:00:00.000Z", p_end: "2026-08-28T17:00:00.000Z" });
  });

  it("does not return fake zero analytics when the aggregate is unavailable", async () => {
    await expect(getAdminSummary({ rpc: async () => ({ data: null, error: new Error("aggregate unavailable") }) } as never, { surface: "traffic" })).rejects.toThrow("aggregate unavailable");
  });

  it("requests only today AI and feature summaries on the quota screen", async () => {
    const rpc = vi.fn(async (name: string) => ({ data: name === "admin_ai_summary" ? { totalTokens: 190, totalRequests: 2, providers: [], users: [] } : [], error: null }));
    const result = await getAdminSummary({ rpc } as never, { surface: "behavior", now: new Date("2026-08-28T04:00:00Z") });
    expect(result.aiQuota.today.totalTokens).toBe(190);
    expect(rpc.mock.calls.map(call => call[0]).sort()).toEqual(["admin_ai_summary", "admin_feature_summary"]);
  });
});
