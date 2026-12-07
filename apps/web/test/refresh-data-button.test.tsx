// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { RefreshDataButton } from "../components/refresh-data-button.js";

afterEach(() => {
  cleanup();
  router.refresh.mockReset();
});

describe("RefreshDataButton", () => {
  it("invalidates active queries and refreshes the current route only after an explicit click", async () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
    render(<QueryClientProvider client={queryClient}><RefreshDataButton /></QueryClientProvider>);

    fireEvent.click(screen.getByRole("button", { name: "Làm mới dữ liệu" }));

    await waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith({ refetchType: "active" }));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});
