// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PlanArchiveAction } from "../components/preschool/plan-archive-action.js";
import { templatePlan, type PreschoolPlan } from "../lib/preschool/plans.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const plan = (archived: boolean): PreschoolPlan => ({
  ...templatePlan("rabbit", "4-5"),
  id: "11e10251-71cb-4b16-a505-1eb23e9ec021",
  revision: 3,
  updatedAt: "2026-09-13T00:00:00Z",
  archived,
});
function renderAction(value: PreschoolPlan) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  client.setQueryData(["preschool", "plans"], {
    plans: [value],
    hasMore: false,
  });
  render(
    <QueryClientProvider client={client}>
      <div data-testid="row">{value.title}<PlanArchiveAction plan={value} /></div>
    </QueryClientProvider>,
  );
  return { client, invalidate };
}
describe("preschool archive action", () => {
  it("keeps the row when archive is rejected", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 409 })));
    const { client, invalidate } = renderAction(plan(false));
    fireEvent.click(screen.getByRole("button", { name: "Lưu trữ kế hoạch" }));
    await screen.findByRole("alert");
    expect(screen.getByTestId("row").textContent).toContain("Thỏ con tìm bạn");
    expect(client.getQueryData(["preschool", "plans"])).toEqual({
      plans: [plan(false)],
      hasMore: false,
    });
    expect(invalidate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("đã thay đổi");
  });
  it("invalidates preschool queries after restore succeeds", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ plan: plan(false) })));
    const { invalidate } = renderAction(plan(true));
    fireEvent.click(screen.getByRole("button", { name: "Khôi phục kế hoạch" }));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["preschool"] }));
  });
});
