import { describe, expect, it, vi } from "vitest";
import { listAdminAccountPage } from "../lib/admin/admin-account-service.js";

describe("Admin account database pagination", () => {
  it("returns the true filtered total even on a short page without listing Auth identities", async () => {
    const rpc = vi.fn(async () => ({ data: { accounts: [{ id: "last", email: "last@example.test" }], total: 125, page: 7, pageSize: 20, summary: { total: 204, active: 200, needsAttention: 4 } }, error: null }));
    const db = { rpc, auth: { admin: { listUsers() { throw new Error("unbounded Auth scan"); } } } };
    const result = await listAdminAccountPage(db as never, { page: 7, pageSize: 20, search: " teacher ", status: "locked", plan: "pro", sort: "name" });
    expect(result.total).toBe(125);
    expect(result.accounts).toEqual([{ id: "last", email: "last@example.test" }]);
    expect(result.summary).toEqual({ total: 204, active: 200, needsAttention: 4 });
    expect(rpc).toHaveBeenCalledWith("admin_account_page", { p_page: 7, p_page_size: 20, p_search: "teacher", p_status: "locked", p_plan: "pro", p_sort: "name" });
  });

  it("passes the plan breakdown and pending-deletion count through to the console", async () => {
    const summary = { total: 31, active: 29, needsAttention: 2, pendingDeletion: 1, plans: { free: 16, lite: 0, medium: 0, pro: 15, max: 0 } };
    const rpc = vi.fn(async () => ({ data: { accounts: [], total: 31, page: 1, pageSize: 20, summary }, error: null }));
    await expect(listAdminAccountPage({ rpc } as never)).resolves.toMatchObject({ summary });
  });

  it("rejects an unavailable database instead of reporting an empty account inventory", async () => {
    await expect(listAdminAccountPage({ rpc: async () => ({ data: null, error: new Error("unavailable") }) } as never)).rejects.toThrow("unavailable");
  });

  it("bounds pages and rejects unknown filters before a privileged read", async () => {
    const rpc = vi.fn();
    await expect(listAdminAccountPage({ rpc } as never, { pageSize: 10001 })).rejects.toThrow("invalid_input");
    await expect(listAdminAccountPage({ rpc } as never, { plan: "rogue" as never })).rejects.toThrow("invalid_input");
    expect(rpc).not.toHaveBeenCalled();
  });
});
