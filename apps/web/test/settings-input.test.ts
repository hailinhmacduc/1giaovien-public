import { describe, expect, it } from "vitest";
import { describeUsernameProblem, parseProfileSetupInput, parseSettingsPatch } from "../lib/settings/settings-input.js";

describe("parseSettingsPatch", () => {
  it("normalizes only the allowlisted profile and preference fields", () => {
    expect(parseSettingsPatch({
      profile: { displayName: "  Cô Minh Anh  " },
      preferences: {
        defaultGradeId: 3,
        defaultSubjectId: "11111111-1111-1111-1111-111111111111",
        defaultDurationMinutes: 45,
        remindLesson: false,
        curriculumUpdates: true,
        materialSuggestions: false,
        theme: "system",
      },
    })).toEqual({
      ok: true,
      value: {
        profile: { displayName: "Cô Minh Anh" },
        preferences: {
          defaultGradeId: 3,
          defaultSubjectId: "11111111-1111-1111-1111-111111111111",
          defaultDurationMinutes: 45,
          remindLesson: false,
          curriculumUpdates: true,
          materialSuggestions: false,
          theme: "system",
        },
      },
    });
  });

  it.each([
    ["unknown keys", { profile: { displayName: "Cô Minh Anh", role: "admin" } }],
    ["oversized display name", { profile: { displayName: "x".repeat(121) } }],
    ["invalid grade", { preferences: { defaultGradeId: 13 } }],
    ["invalid subject id", { preferences: { defaultSubjectId: "toan-lop-3" } }],
    ["invalid duration", { preferences: { defaultDurationMinutes: 0 } }],
    ["invalid theme", { preferences: { theme: "dark" } }],
    ["empty payload", {}],
  ])("rejects %s", (_label, payload) => {
    expect(parseSettingsPatch(payload).ok).toBe(false);
  });
});

describe("parseProfileSetupInput", () => {
  it("accepts profile setup without a password for an existing email account", () => {
    expect(parseProfileSetupInput({ username: "emailteacher", teacherName: "Cô Email", levels: ["primary"] })).toEqual({
      ok: true,
      value: { username: "emailteacher", teacherName: "Cô Email", levels: ["primary"], ageGroups: [] },
    });
  });

  it("normalizes a profile setup payload without exposing the linked email or password", () => {
    expect(parseProfileSetupInput({ username: "  Minh.Anh  ", teacherName: "  Cô Minh Anh  ", password: "Passw0rd!", levels: ["primary"] })).toEqual({
      ok: true,
      value: { username: "minh.anh", teacherName: "Cô Minh Anh", password: "Passw0rd!", levels: ["primary"], ageGroups: [] },
    });
  });

  it.each([
    ["short username", { username: "ab", teacherName: "Cô Minh Anh", password: "Passw0rd!" }],
    ["invalid username characters", { username: "minh anh", teacherName: "Cô Minh Anh", password: "Passw0rd!" }],
    ["empty teacher name", { username: "minhanh", teacherName: "   ", password: "Passw0rd!" }],
    ["short password", { username: "minhanh", teacherName: "Cô Minh Anh", password: "1234567" }],
    ["unknown field", { username: "minhanh", teacherName: "Cô Minh Anh", password: "Passw0rd!", email: "x@example.com" }],
  ])("rejects %s", (_label, payload) => {
    expect(parseProfileSetupInput(payload).ok).toBe(false);
  });
});

describe("describeUsernameProblem", () => {
  it.each([
    ["Nguyễn Văn Đức", "Tên đăng nhập phải viết liền, không dấu, ví dụ “nguyen.van.duc”."],
    ["minh anh", "Tên đăng nhập phải viết liền, không có dấu cách, ví dụ “minh.anh”."],
    ["giáoviên", "Tên đăng nhập phải viết không dấu tiếng Việt, ví dụ “giaovien”."],
    ["co@minh!", "Tên đăng nhập không được chứa ký tự “@”, “!”. Chỉ dùng chữ thường a–z, số, dấu chấm (.), gạch ngang (-) hoặc gạch dưới (_)."],
    ["2minh", "Tên đăng nhập phải bắt đầu bằng một chữ cái (a–z), không bắt đầu bằng số hay ký hiệu."],
    ["ab", "Tên đăng nhập cần ít nhất 3 ký tự."],
    ["", "Vui lòng nhập tên đăng nhập."],
  ])("explains why %j is rejected", (value, message) => {
    expect(describeUsernameProblem(value)).toBe(message);
  });

  it("agrees with the server schema on every sample", () => {
    const samples = ["minh.anh", "co_lan-2", "abc", "a".repeat(32), "a".repeat(33), "2minh", "minh anh", "giáoviên", ".minh", "MinhAnh", "co@minh", "ab"];
    for (const username of samples) {
      const serverAccepts = parseProfileSetupInput({ username, teacherName: "Cô", levels: ["primary"] }).ok;
      expect({ username, valid: describeUsernameProblem(username) === null }).toEqual({ username, valid: serverAccepts });
    }
  });
});
