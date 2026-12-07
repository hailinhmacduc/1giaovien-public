// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import React from "react";
import { render, screen } from "@testing-library/react";
import { PageLoadingSkeleton } from "../components/ui/page-loading-skeleton.js";

describe("PageLoadingSkeleton", () => {
  it("keeps a dashboard-sized layout in place while initial data is loading", () => {
    render(<PageLoadingSkeleton layout="dashboard" label="Đang tải tổng quan" />);

    expect(screen.getByRole("status", { name: "Đang tải tổng quan" })).toBeTruthy();
    expect(screen.getAllByTestId("loading-block").length).toBeGreaterThanOrEqual(6);
  });
});
