import { describe, expect, it } from "vitest";
import { parseStudentProfileInput } from "../src/homeroom/student-profile.js";

describe("student profile input", () => {
  it("normalizes one detailed student and two guardians without losing contact fields", () => {
    expect(parseStudentProfileInput({
      full_name: "  Trần Hữu Dũng  ", student_code: " HS-01 ", gender: "male",
      date_of_birth: "2014-01-01", nickname: "Dũng con", identifying_features: "Cao, gầy",
      contact_address: "12 Lê Lợi", group_id: "11111111-1111-4111-8111-111111111111",
      guardians: [
        { full_name: "Trần Văn An", relationship: "Bố", phone: "0900 000 000", is_primary: true },
        { full_name: "Lê Thị Bình", relationship: "Mẹ", email: "me@example.test" },
      ],
    })).toEqual(expect.objectContaining({
      fullName: "Trần Hữu Dũng", studentCode: "HS-01", nickname: "Dũng con",
      guardians: expect.arrayContaining([
        expect.objectContaining({ fullName: "Trần Văn An", phone: "0900000000", isPrimary: true }),
        expect.objectContaining({ fullName: "Lê Thị Bình", email: "me@example.test" }),
      ]),
    }));
  });

  it("rejects a malformed date, non-UUID group, and a guardian without a name", () => {
    expect(() => parseStudentProfileInput({ full_name: "A", date_of_birth: "01/01/2014", group_id: "to-1", guardians: [{}] }))
      .toThrow(/date_of_birth|group_id|guardian/i);
  });

  it("omits an unspecified guardian ID from the JSON-safe output", () => {
    const profile = parseStudentProfileInput({
      full_name: "A",
      guardians: [{ full_name: "Bố A" }],
    });

    expect(profile.guardians[0]).not.toHaveProperty("id");
  });

  it("treats a blank guardian ID as unspecified", () => {
    const profile = parseStudentProfileInput({
      full_name: "A",
      guardians: [{ id: "  ", full_name: "Bố A" }],
    });

    expect(profile.guardians[0]).not.toHaveProperty("id");
  });

  it("trims a nonblank gender before validating it", () => {
    expect(parseStudentProfileInput({ full_name: "A", gender: " male " }).gender).toBe("male");
  });

  it("normalizes blank optional date, gender, and group fields to null", () => {
    expect(parseStudentProfileInput({
      full_name: "A",
      gender: "   ",
      date_of_birth: " ",
      group_id: "",
    })).toMatchObject({
      gender: null,
      dateOfBirth: null,
      groupId: null,
    });
  });
});
