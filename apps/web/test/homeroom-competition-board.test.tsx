// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { CompetitionBoard } from "../components/homeroom/competition-board.js";

beforeEach(() => {
  vi.stubGlobal("React", React);
});

afterEach(cleanup);

const base = {
  classId: "c1",
  ranking: { groups: [], students: [] },
  students: [],
  groups: [],
  rules: [],
};

describe("Thi đua — ô nề nếp theo sổ đầu bài", () => {
  it("chưa có tiết nào xếp loại thì mở được đường sang Sổ đầu bài", () => {
    render(<CompetitionBoard {...base} journal={null} />);
    const link = screen.getByRole("link", { name: "Ghi sổ đầu bài" });
    expect(link.getAttribute("href")).toBe("/so-chu-nhiem/c1/so-dau-bai");
  });

  it("có tiết xếp loại rồi thì báo số liệu, không còn lời nhắc", () => {
    render(
      <CompetitionBoard
        {...base}
        journal={{ ratingCounts: { A: 4, B: 1, C: 0 }, ratedPeriods: 5, averagePoints: 9.2 }}
      />,
    );
    expect(screen.getByText(/5 tiết đã xếp loại/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Ghi sổ đầu bài" })).toBeNull();
  });
});
