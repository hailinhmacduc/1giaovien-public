import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { submitContribution } from "../lib/lesson-templates/contribution-service.js";

const templateId = "77777777-7777-4777-8777-777777777777";
const revisionId = "88888888-8888-4888-8888-888888888888";
const userId = "11111111-1111-4111-8111-111111111111";
const subjectId = "33333333-3333-4333-8333-333333333333";
const fixture = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../packages/ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8"));

function queryFor(data: unknown) {
  const builder = {
    select: vi.fn(() => builder),
    update: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    in: vi.fn(() => builder),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    maybeSingle: vi.fn(async () => ({ data, error: null })),
  };
  return builder;
}

function fakeDb() {
  const rpc = vi.fn(async (name: string) => {
    if (name === "share_lesson_template") {
      return {
        data: [{
          template_id: templateId,
          revision_id: revisionId,
          status: "PUBLISHED",
          visibility: "PUBLIC",
          quota_used: 1,
          quota_limit: 10,
          period_start: "2026-08-01",
        }],
        error: null,
      };
    }
    return { data: [], error: null };
  });
  const db = {
    rpc,
    from: vi.fn((table: string) => table === "lesson_templates"
      ? queryFor({
          id: templateId,
          title: "Mẫu giáo án",
          name: "Mẫu giáo án",
          summary: "Mô tả",
          topic: "Phép cộng",
          grade_id: 3,
          subject_id: subjectId,
          education_level: "PRIMARY",
          education_level_code: "primary",
          duration_minutes: 90,
          curriculum_version: null,
          textbook_series: null,
          source_type: "COMMUNITY",
          status: "DRAFT",
          visibility: "PRIVATE",
          current_published_revision_id: null,
          published_at: null,
          updated_at: "2026-08-28T00:00:00.000Z",
        })
      : queryFor({
          id: revisionId,
          revision_no: 1,
          structured_content: fixture,
          source_snapshot: { sourceType: "LESSON_PLAN" },
          source_file_path: null,
          status: "DRAFT",
          ai_precheck: null,
          moderation_summary: null,
          submitted_at: null,
          published_at: null,
        })),
  };
  return { db, rpc };
}

describe("direct lesson template sharing", () => {
  it("publishes directly through the quota transaction without an AI gateway", async () => {
    const { db, rpc } = fakeDb();
    const result = await submitContribution(db as never, userId, templateId, {
      rightsConfirmed: true,
      privacyConfirmed: true,
      termsAccepted: true,
    });

    expect(rpc).toHaveBeenCalledWith("share_lesson_template", {
      p_owner_user_id: userId,
      p_template_id: templateId,
      p_revision_id: revisionId,
    });
    expect(result).toMatchObject({
      templateId,
      revisionId,
      status: "PUBLISHED",
      visibility: "PUBLIC",
      quota: { used: 1, limit: 10, periodStart: "2026-08-01" },
    });
    expect(result).not.toHaveProperty("aiPrecheck");
  });
});
