import { describe, it, expect } from "vitest";
import { admin, makeTeacher } from "./helpers.js";

describe("RLS cross-tenant isolation", () => {
  it("User B cannot read User A's lesson plan with a client key", async () => {
    const a = await makeTeacher(`a_${Date.now()}@t.test`);
    const b = await makeTeacher(`b_${Date.now()}@t.test`);
    const { data: lp } = await admin.from("lesson_plans").insert({
      organization_id: a.orgId, owner_user_id: a.userId, title: "A bài", grade_id: 3,
      subject_id: "11111111-1111-1111-1111-111111111111", education_level_code: "primary", duration_minutes: 40,
    }).select().single();

    const asA = await a.client.from("lesson_plans").select("*").eq("id", lp!.id);
    const asB = await b.client.from("lesson_plans").select("*").eq("id", lp!.id);

    expect(asA.data?.length).toBe(1);   // owner sees it
    expect(asB.data?.length).toBe(0);   // other tenant sees nothing (RLS filters rows)
  });

  it("User B cannot read User A's lesson plan version with a client key", async () => {
    const a = await makeTeacher(`a_${Date.now()}@t.test`);
    const b = await makeTeacher(`b_${Date.now()}@t.test`);
    const { data: lp } = await admin.from("lesson_plans").insert({
      organization_id: a.orgId, owner_user_id: a.userId, title: "A bài", grade_id: 3,
      subject_id: "11111111-1111-1111-1111-111111111111", education_level_code: "primary", duration_minutes: 40,
    }).select().single();
    const { data: version } = await admin.from("lesson_plan_versions").insert({
      lesson_plan_id: lp!.id, version_number: 1, content: { blocks: [] },
    }).select().single();

    const asA = await a.client.from("lesson_plan_versions").select("*").eq("id", version!.id);
    const asB = await b.client.from("lesson_plan_versions").select("*").eq("id", version!.id);

    expect(asA.data?.length).toBe(1);   // owner's org sees it
    expect(asB.data?.length).toBe(0);   // other tenant sees nothing (RLS filters rows)
  });

  it("User B cannot read User A's AI usage events with a client key", async () => {
    const a = await makeTeacher(`a_${Date.now()}@t.test`);
    const b = await makeTeacher(`b_${Date.now()}@t.test`);
    const { data: usage } = await admin.from("ai_usage_events").insert({
      organization_id: a.orgId, user_id: a.userId, model_alias: "fast_json", provider: "fake", success: true,
    }).select().single();

    const asA = await a.client.from("ai_usage_events").select("*").eq("id", usage!.id);
    const asB = await b.client.from("ai_usage_events").select("*").eq("id", usage!.id);

    expect(asA.data?.length).toBe(1);   // owner can read own usage event
    expect(asB.data?.length).toBe(0);   // other tenant sees nothing (RLS filters rows)
  });
});
