import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const appRoot = resolve(dirname(new URL(import.meta.url).pathname), "../app");

describe("standalone Admin Panel route", () => {
  it("renders from the root admin segment instead of the teacher app shell", () => {
    const standaloneRoute = resolve(appRoot, "admin/page.tsx");
    const teacherRoute = resolve(appRoot, "(app)/admin/page.tsx");
    const standaloneLayout = resolve(appRoot, "admin/layout.tsx");

    expect(existsSync(standaloneRoute)).toBe(true);
    expect(existsSync(standaloneLayout)).toBe(true);
    expect(existsSync(teacherRoute)).toBe(false);

    const routeSource = readFileSync(standaloneRoute, "utf8");
    const layoutSource = readFileSync(standaloneLayout, "utf8");
    expect(routeSource).not.toContain("AppShell");
    expect(layoutSource).not.toContain("AppShell");
    expect(layoutSource).not.toContain("Sidebar");
  });

  it("provides an immediate route-level loading state for admin navigation", () => {
    const loadingRoute = resolve(appRoot, "admin/loading.tsx");
    expect(existsSync(loadingRoute)).toBe(true);

    const loadingSource = readFileSync(loadingRoute, "utf8");
    expect(loadingSource).toContain('role="status"');
    expect(loadingSource).toContain("Đang tải Admin Console");
  });
});
