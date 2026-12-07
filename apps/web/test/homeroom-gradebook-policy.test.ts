import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHomeroomClass } from "../lib/homeroom/classes.js";

describe("homeroom class assessment policy setup", () => {
  it("requires an explicit education level and attaches the versioned policy", async () => {
    const db = { rpc: vi.fn().mockResolvedValue({ data: "class-1", error: null }) } as unknown as SupabaseClient;

    await expect(createHomeroomClass(db, {
      name: "3A1",
      grade_level: "3",
      school_year: "2026-2027",
    })).rejects.toMatchObject({ issues: [{ field: "education_level" }] });
    expect(db.rpc).not.toHaveBeenCalled();

    await expect(createHomeroomClass(db, {
      name: "3A1",
      grade_level: "3",
      education_level: "PRIMARY",
      school_year: "2026-2027",
    })).resolves.toBe("class-1");
    expect(db.rpc).toHaveBeenCalledWith("homeroom_create_class", expect.objectContaining({
      payload: expect.objectContaining({
        education_level: "PRIMARY",
        assessment_policy_version: "VN-MOET-TT27-TT22-2026-08",
      }),
    }));
  });
});
