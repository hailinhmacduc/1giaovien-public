import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));

vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));

import { cleanupHomeroomStudentIntakeFixture } from "../e2e/local-fixture.js";

const fixture = {
  classId: "11111111-1111-4111-8111-111111111111",
  groupId: "22222222-2222-4222-8222-222222222222",
  studentId: "33333333-3333-4333-8333-333333333333",
};

describe("homeroom intake E2E fixture cleanup", () => {
  it("hard-deletes only its captured child-to-parent fixture chain", async () => {
    const deletes: Array<{ table: string; filters: Array<[string, string]> }> = [];
    const remove = vi.fn(async () => ({ data: [], error: null }));

    const client = {
      from: vi.fn((table: string) => ({
        select: (columns: string) => {
          const query = {
            eq: () => query,
            maybeSingle: async () => (
              table === "homeroom_students" && columns === "photo_path"
                ? { data: { photo_path: "students/test-org/test-student/test-photo.png" }, error: null }
                : { data: null, error: null }
            ),
          };
          return query;
        },
        delete: () => {
          const filters: Array<[string, string]> = [];
          const query = {
            eq: (column: string, value: string) => {
              filters.push([column, value]);
              return query;
            },
            then: <T>(resolve: (value: { error: null }) => T | PromiseLike<T>) => {
              deletes.push({ table, filters });
              return Promise.resolve({ error: null }).then(resolve);
            },
          };
          return query;
        },
      })),
      storage: { from: vi.fn(() => ({ remove })) },
    };
    mocks.createClient.mockReturnValue(client);

    await cleanupHomeroomStudentIntakeFixture({
      supabaseUrl: "http://127.0.0.1:54321",
      serviceRoleKey: "local-only-test-key",
      fixture,
    });

    expect(remove).toHaveBeenCalledWith(["students/test-org/test-student/test-photo.png"]);
    expect(deletes).toEqual([
      { table: "homeroom_group_memberships", filters: [["group_id", fixture.groupId], ["student_id", fixture.studentId]] },
      { table: "homeroom_class_memberships", filters: [["class_id", fixture.classId], ["student_id", fixture.studentId]] },
      { table: "homeroom_students", filters: [["id", fixture.studentId]] },
      { table: "homeroom_groups", filters: [["id", fixture.groupId], ["class_id", fixture.classId]] },
      { table: "homeroom_classes", filters: [["id", fixture.classId]] },
    ]);
    expect(deletes.map(({ table }) => table)).not.toContain("organizations");
  });
});
