import { describe, expect, it } from "vitest";
import {
  cognitiveLevelsFor,
  durationPolicyFor,
  legalBasisFor,
  requiresBlueprint,
} from "../src/exams/assessment-policy.js";

describe("cognitiveLevelsFor", () => {
  it("gives primary school the three levels of Thông tư 27/2020", () => {
    expect(cognitiveLevelsFor("primary")).toEqual(["M1", "M2", "M3"]);
  });

  it("gives lower secondary the four levels of Thông tư 22/2021", () => {
    expect(cognitiveLevelsFor("lower_secondary")).toEqual(["NB", "TH", "VD", "VDC"]);
  });

  it("gives upper secondary the same four levels as lower secondary", () => {
    expect(cognitiveLevelsFor("upper_secondary")).toEqual(["NB", "TH", "VD", "VDC"]);
  });
});

describe("legalBasisFor", () => {
  it("cites Thông tư 27/2020 for primary school", () => {
    expect(legalBasisFor("primary")).toContain("27/2020");
  });

  it("cites Thông tư 22/2021 for lower secondary", () => {
    expect(legalBasisFor("lower_secondary")).toContain("22/2021");
  });
});

describe("requiresBlueprint", () => {
  it("requires a blueprint for a mid-term test", () => {
    expect(requiresBlueprint("midterm")).toBe(true);
  });

  it("requires a blueprint for an end-of-term test", () => {
    expect(requiresBlueprint("final")).toBe(true);
  });

  it("does not require a blueprint for a routine 15-minute test", () => {
    expect(requiresBlueprint("regular")).toBe(false);
  });
});

describe("durationPolicyFor", () => {
  it("fixes 45 minutes for a secondary subject of at most 70 periods a year", () => {
    expect(durationPolicyFor({ educationLevel: "lower_secondary", periodsPerYear: 70 }))
      .toEqual({ minMinutes: 45, maxMinutes: 45, recommendedMinutes: 45 });
  });

  it("allows 60 to 90 minutes for a secondary subject of more than 70 periods a year", () => {
    expect(durationPolicyFor({ educationLevel: "lower_secondary", periodsPerYear: 140 }))
      .toEqual({ minMinutes: 60, maxMinutes: 90, recommendedMinutes: 90 });
  });

  it("keeps a primary test inside one lesson period", () => {
    const policy = durationPolicyFor({ educationLevel: "primary", periodsPerYear: 175 });
    expect(policy.maxMinutes).toBe(40);
  });
});
