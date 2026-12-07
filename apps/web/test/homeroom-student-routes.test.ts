import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomeroomNotFoundError, HomeroomValidationError } from "../lib/homeroom/errors.js";
import { addStudent, getStudentProfile } from "../lib/homeroom/students.js";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  db: {
    auth: { getUser: vi.fn() },
    rpc: vi.fn(),
    from: vi.fn(),
  },
  createServerSupabase: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({
  createServerSupabase: mocks.createServerSupabase,
}));

import { POST } from "../app/api/homeroom/students/[classId]/route.js";
import { PATCH } from "../app/api/homeroom/students/[classId]/[studentId]/route.js";

const classId = "11111111-1111-4111-8111-111111111111";
const studentId = "22222222-2222-4222-8222-222222222222";
const groupId = "33333333-3333-4333-8333-333333333333";
const otherClassId = "55555555-5555-4555-8555-555555555555";
const otherGroupId = "66666666-6666-4666-8666-666666666666";
const user = { id: "44444444-4444-4444-8444-444444444444" };
const classContext = { params: Promise.resolve({ classId }) };
const studentContext = { params: Promise.resolve({ classId, studentId }) };

beforeEach(() => {
  mocks.createServerSupabase.mockReset();
  mocks.db.auth.getUser.mockReset();
  mocks.db.rpc.mockReset();
  mocks.db.from.mockReset();
  mocks.createServerSupabase.mockResolvedValue(mocks.db);
  mocks.db.auth.getUser.mockResolvedValue({ data: { user }, error: null });
  mocks.db.rpc.mockResolvedValue({ data: studentId, error: null });
});

describe("homeroom student JSON routes", () => {
  it("rejects malformed JSON with the stable invalid_input response", async () => {
    const response = await POST(new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    }), classContext);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_input" });
    expect(mocks.db.rpc).not.toHaveBeenCalled();
  });

  it("keeps an empty required student name observable as a 400 response", async () => {
    const response = await POST(new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ full_name: "" }),
    }), classContext);

    expect(response.status).toBe(400);
    expect(mocks.db.rpc).not.toHaveBeenCalled();
  });

  it("sends normalized complete input only to the add-student RPC", async () => {
    const response = await POST(new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        full_name: "  Nguyễn Minh Anh  ",
        student_code: " HS-01 ",
        phone: "0900 000 000",
        nickname: "  Anh  ",
        group_id: groupId,
        guardians: [{ full_name: " Bố Anh ", phone: "0900 000 000", address: " Huế ", preferred_channel: " phone ", is_primary: true }],
      }),
    }), classContext);

    expect(response.status).toBe(201);
    expect(mocks.db.rpc).toHaveBeenCalledWith("homeroom_add_student", {
      p_class_id: classId,
      p_profile: {
        full_name: "Nguyễn Minh Anh",
        student_code: "HS-01",
        gender: null,
        date_of_birth: null,
        email: null,
        phone: "0900000000",
        nickname: "Anh",
        identifying_features: null,
        contact_address: null,
        ethnicity: null,
        birth_place: null,
        permanent_address: null,
        father_name: null,
        father_occupation: null,
        mother_name: null,
        mother_occupation: null,
        health_note: null,
        policy_group: null,
        youth_union_status: null,
        group_id: groupId,
        guardians: [{
          full_name: "Bố Anh",
          relationship: null,
          phone: "0900000000",
          email: null,
          address: "Huế",
          preferred_channel: "phone",
          is_primary: true,
          is_emergency: false,
        }],
      },
    });
    expect(mocks.db.from).not.toHaveBeenCalledWith("homeroom_students");
  });

  it("rejects arbitrary PATCH columns before calling the save RPC", async () => {
    const response = await PATCH(new Request("http://localhost/api", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ full_name: "Nguyễn Minh Anh", status: "inactive" }),
    }), studentContext);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_input" });
    expect(mocks.db.rpc).not.toHaveBeenCalled();
    expect(mocks.db.from).not.toHaveBeenCalledWith("homeroom_students");
  });

  it("uses the save-profile RPC for a normalized PATCH instead of a direct update", async () => {
    const response = await PATCH(new Request("http://localhost/api", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ full_name: "  Nguyễn Minh Anh ", guardians: [] }),
    }), studentContext);

    expect(response.status).toBe(200);
    expect(mocks.db.rpc).toHaveBeenCalledWith("homeroom_save_student_profile", expect.objectContaining({
      p_class_id: classId,
      p_student_id: studentId,
      p_profile: expect.objectContaining({ full_name: "Nguyễn Minh Anh", guardians: [] }),
    }));
    expect(mocks.db.from).not.toHaveBeenCalledWith("homeroom_students");
  });

  it("maps a duplicate student code from the RPC to a validation error", async () => {
    mocks.db.rpc.mockResolvedValueOnce({ data: null, error: { code: "23505", message: "duplicate key" } });

    await expect(addStudent(mocks.db as never, classId, {
      fullName: "Nguyễn Minh Anh",
      studentCode: "HS-01",
      gender: null,
      dateOfBirth: null,
      email: null,
      phone: null,
      nickname: null,
      identifyingFeatures: null,
      contactAddress: null,
      ethnicity: null,
      birthPlace: null,
      permanentAddress: null,
      fatherName: null,
      fatherOccupation: null,
      motherName: null,
      motherOccupation: null,
      healthNote: null,
      policyGroup: null,
      youthUnionStatus: null,
      groupId: null,
      guardians: [],
    })).rejects.toBeInstanceOf(HomeroomValidationError);
  });

  it.each([
    ["POST", () => POST(new Request("http://localhost/api", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ full_name: "Nguyễn Minh Anh" }),
    }), classContext)],
    ["PATCH", () => PATCH(new Request("http://localhost/api", {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ full_name: "Nguyễn Minh Anh" }),
    }), studentContext)],
  ])("returns a stable forbidden response when the manager RPC denies %s", async (_method, invoke) => {
    mocks.db.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "homeroom_class_forbidden" } });

    const response = await invoke();

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "forbidden" });
  });
});

function profileQueryDb(options: { activeInRequestedClass: boolean }) {
  const student = {
    id: studentId,
    full_name: "Nguyễn Minh Anh",
    student_code: null,
    gender: null,
    date_of_birth: null,
    email: null,
    phone: null,
    nickname: null,
    identifying_features: null,
    contact_address: null,
    photo_path: null,
    status: "active",
  };

  const from = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      },
      is: () => chain,
      order: () => chain,
      limit: () => chain,
      in: () => chain,
      maybeSingle: async () => ({ data: resultFor(table, filters, options, student), error: null }),
      then: <T>(resolve: (value: { data: unknown; error: null }) => T) => resolve({ data: resultFor(table, filters, options, student), error: null }),
    };
    return chain;
  };
  return { from };
}

function resultFor(
  table: string,
  filters: Array<[string, unknown]>,
  options: { activeInRequestedClass: boolean },
  student: Record<string, unknown>,
) {
  const hasRequestedClass = filters.some(([column, value]) => column === "class_id" && value === classId);
  const hasGroupClassScope = filters.some(([column, value]) => column === "homeroom_groups.class_id" && value === classId);
  if (table === "homeroom_class_memberships") {
    return options.activeInRequestedClass && hasRequestedClass ? { student_id: studentId, homeroom_students: student } : null;
  }
  if (table === "homeroom_students") return student;
  if (table === "homeroom_group_memberships") {
    const groups = [
      { classId, groupId, name: "Tổ 1" },
      { classId: otherClassId, groupId: otherGroupId, name: "Tổ lớp khác" },
    ] as const;
    const selected = hasGroupClassScope ? groups[0]! : groups[1]!;
    return { group_id: selected.groupId, homeroom_groups: { name: selected.name } };
  }
  if (table === "homeroom_attendance_sessions") return [];
  if (table === "homeroom_events") {
    const hasRequestedClass = filters.some(([column, value]) => column === "class_id" && value === classId);
    return hasRequestedClass
      ? [{ id: "event-a", category: "praise", description: "Lớp A", occurred_at: "2026-08-23T00:00:00.000Z", points_delta: 1 }]
      : [{ id: "event-b", category: "warning", description: "Lớp B", occurred_at: "2026-08-22T00:00:00.000Z", points_delta: -1 }];
  }
  return null;
}

describe("getStudentProfile class scope", () => {
  it("does not return a profile for a student outside the requested active class membership", async () => {
    await expect(getStudentProfile(profileQueryDb({ activeInRequestedClass: false }) as never, classId, studentId))
      .rejects.toBeInstanceOf(HomeroomNotFoundError);
  });

  it("uses the requested class group when one student is active in two classes", async () => {
    const profile = await getStudentProfile(profileQueryDb({ activeInRequestedClass: true }) as never, classId, studentId);

    expect(profile.group_id).toBe(groupId);
    expect(profile.group_name).toBe("Tổ 1");
    expect(profile.group_name).not.toBe("Tổ lớp khác");
  });

  it("returns only recent events from the requested class for a student in two classes", async () => {
    const profile = await getStudentProfile(profileQueryDb({ activeInRequestedClass: true }) as never, classId, studentId);

    expect(profile.recent_events).toEqual([
      { id: "event-a", category: "praise", description: "Lớp A", occurred_at: "2026-08-23T00:00:00.000Z", points_delta: 1 },
    ]);
  });
});
