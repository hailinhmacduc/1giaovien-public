import { expect, it, vi } from "vitest";
import { getAdminContentPage } from "../lib/admin/admin-summary-service.js";

it("returns independently counted content pages with only requested owner records", async () => {
  const rpc = vi.fn(async () => ({ data: { items: [{ id: "one", owner: "Cô Mai" }], total: 125, page: 7, pageSize: 20, summary: { total: 200, attention: 125 } }, error: null }));
  const result = await getAdminContentPage({ rpc, auth: { admin: { listUsers: () => { throw new Error("Auth scan"); } } } } as never, { page: 7, pageSize: 20, status: "attention" });
  expect(result.total).toBe(125);
  expect(result.items).toEqual([{ id: "one", owner: "Cô Mai" }]);
  expect(rpc).toHaveBeenCalledWith("admin_content_page", { p_page: 7, p_page_size: 20, p_status: "attention" });
});
