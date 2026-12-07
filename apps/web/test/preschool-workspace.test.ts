import { describe, expect, it } from "vitest";
import {
  availableWorkspaces,
  resolveWorkspace,
  workspaceHome,
} from "../lib/preschool/workspace.js";
import {
  parseProfileSetupInput,
  parseSettingsPatch,
} from "../lib/settings/settings-input.js";

describe("teaching workspace", () => {
  it("preserves existing accounts and validates stale preferences", () => {
    expect(resolveWorkspace([], "preschool")).toBe("general");
    expect(resolveWorkspace(["primary"])).toBe("general");
    expect(resolveWorkspace(["preschool"], "general")).toBe("preschool");
    expect(availableWorkspaces(["preschool", "primary"])).toEqual([
      "preschool",
      "general",
    ]);
    expect(resolveWorkspace(["preschool", "primary"], "general")).toBe(
      "general",
    );
    expect(workspaceHome("preschool")).toBe("/preschool");
  });
  it("requires a level and age group during new onboarding", () => {
    const base = { username: "co.anh", teacherName: "Cô Anh" };
    expect(parseProfileSetupInput(base).ok).toBe(false);
    expect(parseProfileSetupInput({ ...base, levels: ["preschool"] }).ok).toBe(
      false,
    );
    expect(
      parseProfileSetupInput({
        ...base,
        levels: ["preschool"],
        ageGroups: ["4-5"],
        defaultWorkspace: "preschool",
      }).ok,
    ).toBe(true);
    expect(parseProfileSetupInput({ ...base, levels: ["primary"] }).ok).toBe(
      true,
    );
    expect(
      parseProfileSetupInput({
        ...base,
        levels: ["primary"],
        defaultWorkspace: "preschool",
      }).ok,
    ).toBe(false);
  });
  it("accepts preschool settings and rejects unsupported levels/ages", () => {
    expect(
      parseSettingsPatch({
        profile: {
          displayName: "Cô Anh",
          levels: ["preschool"],
          ageGroups: ["4-5"],
          defaultWorkspace: "preschool",
        },
      }).ok,
    ).toBe(true);
    expect(
      parseSettingsPatch({
        profile: { displayName: "Cô Anh", levels: ["university"] },
      }).ok,
    ).toBe(false);
    expect(
      parseSettingsPatch({
        profile: { displayName: "Cô Anh", ageGroups: ["12"] },
      }).ok,
    ).toBe(false);
  });
});
