import { describe, expect, it } from "vitest";
import { ADMIN_AI_QUOTA_TODAY, ADMIN_KPIS, ADMIN_TRAFFIC_BY_RANGE, ADMIN_USERS, buildAdminReportCsv, filterAdminUsers } from "../lib/admin/mock-data.js";

describe("admin mock data", () => {
  it("contains a stable set of accounts with per-user event timelines", () => {
    expect(ADMIN_USERS.length).toBeGreaterThanOrEqual(5);
    expect(ADMIN_USERS.every((user) => user.events.length >= 3)).toBe(true);
  });

  it("filters name/email case-insensitively and combines status and plan", () => {
    const result = filterAdminUsers(ADMIN_USERS, "minh", "active", "Pro");
    expect(result.map((user) => user.id)).toEqual(["u-minh-anh"]);
  });

  it("returns no rows for a query with no match", () => {
    expect(filterAdminUsers(ADMIN_USERS, "khong-ton-tai", "all", "all")).toEqual([]);
  });

  it("builds a portable report with the selected range and KPI rows", () => {
    const report = buildAdminReportCsv("30d");
    expect(report.startsWith("Khoảng thời gian,30 ngày qua")).toBe(true);
    expect(report).toContain(`${ADMIN_KPIS[0].label},${ADMIN_KPIS[0].value}`);
  });

  it("provides a Vietnam-time daily traffic series and AI quota breakdown", () => {
    expect(ADMIN_TRAFFIC_BY_RANGE.today.length).toBeGreaterThanOrEqual(12);
    expect(ADMIN_TRAFFIC_BY_RANGE.today[0]?.label).toBe("00:00");
    expect(ADMIN_AI_QUOTA_TODAY.totalTokens).toBeGreaterThan(0);
    expect(ADMIN_AI_QUOTA_TODAY.providers.map((provider) => provider.name)).toEqual(["9router", "DeepSeek"]);
    expect(ADMIN_AI_QUOTA_TODAY.users.some((user) => user.name.startsWith("Người dùng mẫu"))).toBe(true);
  });
});
