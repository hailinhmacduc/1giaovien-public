import { describe, expect, it } from "vitest";
import { DEFAULT_GAME_BANK, normalizeGameBank, sample } from "../lib/homeroom/game-bank.js";

describe("homeroom game question bank", () => {
  it("ships a broad offline bank for every game family", () => {
    expect(DEFAULT_GAME_BANK.quickQuestions.length).toBeGreaterThan(10);
    expect(DEFAULT_GAME_BANK.treasureQuestions.length).toBeGreaterThan(10);
    expect(DEFAULT_GAME_BANK.boatQuestions.length).toBeGreaterThan(10);
    expect(DEFAULT_GAME_BANK.trueFalseStatements.length).toBeGreaterThan(10);
    expect(DEFAULT_GAME_BANK.doorChallenges.length).toBeGreaterThan(10);
    expect(DEFAULT_GAME_BANK.relayRounds.length).toBeGreaterThan(5);
    expect(DEFAULT_GAME_BANK.bingoCells.length).toBeGreaterThan(20);
    expect(DEFAULT_GAME_BANK.matchRounds.length).toBeGreaterThan(5);
  });

  it("samples a fresh subset without mutating the saved bank", () => {
    const original = [...DEFAULT_GAME_BANK.quickQuestions];
    const picked = sample(DEFAULT_GAME_BANK.quickQuestions, 5);
    expect(picked).toHaveLength(5);
    expect(DEFAULT_GAME_BANK.quickQuestions).toEqual(original);
  });

  it("falls back safely when malformed bank data is provided", () => {
    const bank = normalizeGameBank({ quickQuestions: [{ prompt: "Thiếu đáp án", options: ["A", "B"], answer: "C" }], bingoCells: ["chỉ một ô"] });
    expect(bank.quickQuestions).toEqual(DEFAULT_GAME_BANK.quickQuestions);
    expect(bank.bingoCells.length).toBeGreaterThanOrEqual(9);
  });
});
