import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const appRoot = resolve(dirname(new URL(import.meta.url).pathname), "../app");

describe("Admin secondary route map", () => {
  it("has a standalone page for each Admin Console surface", () => {
    for (const segment of ["accounts", "announcements", "zalo", "traffic", "behavior", "content", "activity", "store"]) {
      const route = resolve(appRoot, "admin", segment, "page.tsx");
      expect(existsSync(route), `missing /admin/${segment}`).toBe(true);
      const source = readFileSync(route, "utf8");
      expect(source).toContain("requireAdminPanelAccess");
      expect(source).not.toContain("AppShell");
    }
  });

  it("keeps Store authorization ahead of privileged catalog construction", () => {
    const source = readFileSync(resolve(appRoot, "admin/store/page.tsx"), "utf8");
    const routeBody = source.slice(source.indexOf("export default async function"));
    expect(source).toContain("AdminStoreCatalogPage");
    expect(source).not.toContain("<AdminStorePage");
    expect(routeBody.indexOf("requireAdminPanelAccess")).toBeLessThan(routeBody.indexOf("createServiceSupabase"));
    expect(routeBody.indexOf("createServiceSupabase")).toBeLessThan(routeBody.indexOf("getAdminStorePage"));
  });

  it("keeps the dedicated category route in the Store route map", () => {
    const route = resolve(appRoot, "admin/store/categories/page.tsx");
    const source = readFileSync(route, "utf8");
    expect(existsSync(route)).toBe(true);
    expect(source).toContain("requireAdminPanelAccess");
  });

  it("keeps the dedicated presentation route in the Store route map", () => {
    const route = resolve(appRoot, "admin/store/presentation/page.tsx");
    expect(existsSync(route)).toBe(true);
    expect(readFileSync(route, "utf8")).toContain("requireAdminPanelAccess");
  });

  it("retires the mixed Store workflow without leaving raw asset-kind controls", () => {
    const componentRoot = resolve(appRoot, "../components/admin/store");
    for (const legacy of ["admin-store-page.tsx", "admin-store-editor.tsx", "admin-store-assets.tsx", "admin-store-curation.tsx"]) {
      expect(existsSync(resolve(componentRoot, legacy)), `legacy component still exists: ${legacy}`).toBe(false);
    }
    const source = [...readdirSync(resolve(appRoot, "admin/store"), { recursive: true }).filter((entry) => String(entry).endsWith(".tsx")).map((entry) => readFileSync(resolve(appRoot, "admin/store", String(entry)), "utf8")), ...readdirSync(componentRoot).filter((entry) => entry.endsWith(".tsx")).map((entry) => readFileSync(resolve(componentRoot, entry), "utf8"))].join("\n");
    expect(source).not.toMatch(/<AdminStore(?:Page|Editor|Assets|Curation)(?:\s|>)|Loại tệp/u);
  });
});
