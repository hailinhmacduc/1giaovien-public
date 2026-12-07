// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { GamesPanel } from "../components/homeroom/games-panel.js";
import { DEFAULT_GAME_BANK } from "../lib/homeroom/game-bank.js";

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const students = [
  { id: "student-1", full_name: "Nguyễn Minh Anh", gender: null },
  { id: "student-2", full_name: "Trần Quốc Bảo", gender: null },
  { id: "student-3", full_name: "Lê Khánh Chi", gender: null },
];

describe("homeroom game ideas gallery", () => {
  it("shows ten classroom game ideas with a visual mockup preview", () => {
    render(<GamesPanel classId="class-1" students={students} />);

    expect(screen.getByRole("heading", { name: "Kho trò chơi gợi ý" })).toBeTruthy();
    const names = [
      "Ô cửa bí mật",
      "Tiếp sức ghép từ",
      "Ai nhanh hơn?",
      "Giải cứu kho báu",
      "Bingo kiến thức",
      "Đua thuyền tri thức",
      "Đúng hay sai – giơ bảng",
      "Mật mã đồng đội",
      "Ghép cặp thần tốc",
      "Chiếc ghế nóng",
    ];

    for (const name of names) {
      expect(screen.getByRole("article", { name })).toBeTruthy();
      expect(screen.getByRole("button", { name: `Xem ý tưởng: ${name}` })).toBeTruthy();
    }

    expect(screen.getAllByRole("img", { name: /Mockup trò chơi/ })).toHaveLength(10);
  });

  it("opens the selected idea detail and closes it without changing the roster game", () => {
    render(<GamesPanel classId="class-1" students={students} />);

    fireEvent.click(screen.getByRole("button", { name: "Xem ý tưởng: Bingo kiến thức" }));

    expect(screen.getByRole("dialog", { name: "Bingo kiến thức" })).toBeTruthy();
    expect(screen.getByText("Ôn tập nhanh theo ô bingo, cả lớp cùng săn đủ một hàng.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    expect(screen.queryByRole("dialog", { name: "Bingo kiến thức" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Sân khấu gọi tên" })).toBeTruthy();
  });

  it("offers a playable launch control for every game idea", () => {
    render(<GamesPanel classId="class-1" students={students} />);

    expect(screen.getAllByRole("button", { name: /Chơi ngay:/ })).toHaveLength(10);
  });

  it("plays Bingo by selecting cells until a row is complete", () => {
    render(<GamesPanel classId="class-1" students={students} />);

    fireEvent.click(screen.getByRole("button", { name: "Chơi ngay: Bingo kiến thức" }));
    expect(screen.getByRole("dialog", { name: "Bingo kiến thức" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu chơi" }));

    fireEvent.click(screen.getByRole("button", { name: "Ô bingo 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Ô bingo 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Ô bingo 3" }));

    expect(screen.getByText("BINGO! Bạn đã hoàn thành một hàng.")).toBeTruthy();
    expect(screen.getByText("Điểm: 3")).toBeTruthy();
  });

  it("plays Ô cửa bí mật by revealing a challenge and its reward", () => {
    render(<GamesPanel classId="class-1" students={students} />);

    fireEvent.click(screen.getByRole("button", { name: "Chơi ngay: Ô cửa bí mật" }));
    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu chơi" }));
    fireEvent.click(screen.getByRole("button", { name: "Mở ô cửa 1" }));

    expect(screen.getByText("Thử thách đã mở")).toBeTruthy();
    expect(screen.getByText(/Điểm thưởng:/)).toBeTruthy();
  });

  it("starts a countdown for Ai nhanh hơn while a question is unanswered", () => {
    render(<GamesPanel classId="class-1" students={students} />);

    fireEvent.click(screen.getByRole("button", { name: "Chơi ngay: Ai nhanh hơn?" }));
    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu chơi" }));

    expect(screen.getByText(/Còn \d+s/)).toBeTruthy();
  });

  it("opens a real interaction surface for every game variant", () => {
    render(<GamesPanel classId="class-1" students={students} />);
    const games = [
      ["Ô cửa bí mật", "Mở ô cửa 1"],
      ["Tiếp sức ghép từ", "Mảnh từ KHÁI"],
      ["Ai nhanh hơn?", "Sao Hỏa"],
      ["Giải cứu kho báu", "Hành trình kho báu"],
      ["Bingo kiến thức", "Ô bingo 1"],
      ["Đua thuyền tri thức", "Chọn đội:"],
      ["Đúng hay sai – giơ bảng", "ĐÚNG"],
      ["Mật mã đồng đội", "Mật mã số 1"],
      ["Ghép cặp thần tốc", "Thẻ Mặt trời"],
      ["Chiếc ghế nóng", "Đoán đúng"],
    ] as const;

    for (const [name, control] of games) {
      fireEvent.click(screen.getByRole("button", { name: `Chơi ngay: ${name}` }));
      fireEvent.click(screen.getByRole("button", { name: "Bắt đầu chơi" }));
      expect(screen.getByRole("dialog", { name })).toBeTruthy();
      if (name === "Giải cứu kho báu" || name === "Đua thuyền tri thức") {
        expect(screen.getByText(control)).toBeTruthy();
      } else if (name === "Ai nhanh hơn?") {
        expect(screen.getByText(/Câu 1\/5/)).toBeTruthy();
      } else if (name === "Tiếp sức ghép từ") {
        expect(screen.getAllByRole("button", { name: /Mảnh từ/ }).length).toBeGreaterThan(0);
      } else if (name === "Ghép cặp thần tốc") {
        expect(screen.getAllByRole("button", { name: /Thẻ / }).length).toBeGreaterThan(0);
      } else {
        expect(screen.getByRole("button", { name: control })).toBeTruthy();
      }
      fireEvent.click(screen.getByRole("button", { name: "Thoát trò chơi" }));
    }
  });

  it("keeps a large offline bank and edits only the current round", () => {
    expect(DEFAULT_GAME_BANK.quickQuestions.length).toBeGreaterThan(10);
    expect(DEFAULT_GAME_BANK.trueFalseStatements.length).toBeGreaterThan(10);
    expect(DEFAULT_GAME_BANK.doorChallenges.length).toBeGreaterThan(10);

    render(<GamesPanel classId="class-1" students={students} />);
    fireEvent.click(screen.getByRole("button", { name: "Chơi ngay: Ô cửa bí mật" }));
    const modal = screen.getByRole("dialog", { name: "Ô cửa bí mật" });
    fireEvent.click(within(modal).getByRole("button", { name: "Toàn màn hình" }));
    expect(within(modal).getByRole("button", { name: "Thu nhỏ" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Thoát trò chơi" }));

    fireEvent.click(screen.getByRole("button", { name: "Chơi ngay: Bingo kiến thức" }));
    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa lượt chơi" }));
    expect(screen.getByRole("dialog", { name: "Chỉnh sửa lượt chơi" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "JSON kho câu hỏi" })).toBeNull();
    const firstCell = screen.getByRole("textbox", { name: "Ô Bingo 1" });
    fireEvent.change(firstCell, { target: { value: "Đáp án của tiết hôm nay" } });
    fireEvent.click(screen.getByRole("button", { name: "Áp dụng cho lượt này" }));
    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu chơi" }));
    expect(screen.getByText("Đáp án của tiết hôm nay")).toBeTruthy();
  });
});
