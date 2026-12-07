import { describe, expect, it, vi } from "vitest";
import { createFakeGateway, type AIGateway } from "@soanday/ai-contracts";
import { runFastInteractiveAi } from "../src/jobs/run-fast-interactive-ai.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORGANIZATION_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ID = "ai-fast-33333333-3333-4333-8333-333333333333";

function job(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    kind: "homeroom_draft",
    jobId: JOB_ID,
    userId: USER_ID,
    organizationId: ORGANIZATION_ID,
    task: "weekly_summary",
    context: { aggregates: { student_count: 30 } },
    ...overrides,
  };
}

function dbWithMembership(isMember: boolean) {
  const usageRows: Array<Record<string, unknown>> = [];
  const db = {
    usageRows,
    from(table: string) {
      if (table === "organization_members") {
        const chain: Record<string, unknown> = {};
        chain.select = vi.fn().mockReturnValue(chain);
        chain.eq = vi.fn().mockReturnValue(chain);
        chain.maybeSingle = vi.fn().mockResolvedValue({
          data: isMember ? { organization_id: ORGANIZATION_ID } : null,
          error: null,
        });
        return chain;
      }
      if (table === "ai_usage_events") {
        return {
          insert: vi.fn().mockImplementation(async (value: Record<string, unknown>) => {
            usageRows.push(value);
            return { error: null };
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
  return db;
}

describe("fast interactive AI worker", () => {
  it("returns a schema-shaped homeroom draft and logs content-free usage", async () => {
    const db = dbWithMembership(true);

    const result = await runFastInteractiveAi(job(), {
      db: db as never,
      gateway: createFakeGateway(),
    });

    expect(result).toEqual({
      draft: {
        summary: "Tuần qua lớp duy trì nề nếp tốt, chuyên cần ổn định và có tiến bộ về học tập.",
        highlights: ["Nhiều em tích cực phát biểu", "Một số tổ dẫn đầu thi đua"],
        concerns: ["Vài em còn nghỉ học và chưa hoàn thành bài tập"],
        suggested_actions: ["Nhắc nhở các em còn chậm", "Liên hệ phụ huynh học sinh nghỉ nhiều"],
      },
    });
    expect(db.usageRows).toEqual([
      expect.objectContaining({
        organization_id: ORGANIZATION_ID,
        user_id: USER_ID,
        model_alias: "fast_json",
        provider: "fake",
        success: true,
      }),
    ]);
    expect(JSON.stringify(db.usageRows)).not.toContain("student_count");
  });

  it("rejects a malformed task before any model call", async () => {
    const gateway: AIGateway = { generateStructured: vi.fn() };

    await expect(runFastInteractiveAi(job({ task: "unsupported_task" }), {
      db: dbWithMembership(true) as never,
      gateway,
    })).rejects.toThrow("interactive_ai_error:invalid_interactive_ai_job");
    expect(gateway.generateStructured).not.toHaveBeenCalled();
  });

  it("rejects foreign organization membership before any model call", async () => {
    const gateway: AIGateway = { generateStructured: vi.fn() };

    await expect(runFastInteractiveAi(job(), {
      db: dbWithMembership(false) as never,
      gateway,
    })).rejects.toThrow("interactive_ai_error:not_found");
    expect(gateway.generateStructured).not.toHaveBeenCalled();
  });

  it.each([
    ["weekly_summary", { summary: "Thiếu hành động", highlights: [], concerns: [] }],
    ["student_monthly_comment", { comment: "Thiếu cải thiện", strengths: [] }],
    ["parent_message_draft", { subject: null }],
    ["intervention_recommendation", { priority: "cao", recommended_actions: [], follow_up_window_days: "7", rationale: "Sai kiểu" }],
    ["class_meeting_agenda", { sections: [{ title: "Đánh giá", duration_minutes: 10 }] }],
    ["gradebook_insight", { insights: [], students_to_watch: "HS-1", suggested_teaching_actions: [] }],
  ])("rejects output that violates the %s schema without success telemetry", async (task, invalidDraft) => {
    const db = dbWithMembership(true);
    const gateway: AIGateway = { generateStructured: vi.fn().mockResolvedValue(invalidDraft) };

    await expect(runFastInteractiveAi(job({ task }), {
      db: db as never,
      gateway,
    })).rejects.toThrow("interactive_ai_error:invalid_ai_output");
    expect(db.usageRows.some((row) => row.success === true)).toBe(false);
  });

  // Ẩn danh hoá là ranh giới bảo vệ dữ liệu trẻ em: tên thật không được rời hệ
  // thống sang mô hình bên thứ ba (Điều 20, Điều 24 Luật BVDLCN 2025), nhưng
  // giáo viên vẫn phải đọc được tên thật trong bản nháp.
  it("không gửi tên thật của học sinh — kể cả danh sách pii_names — sang mô hình", async () => {
    const captured: unknown[] = [];
    const gateway: AIGateway = {
      generateStructured: vi.fn().mockImplementation(async (_alias: string, input: unknown) => {
        captured.push(input);
        return { comment: "Em HS-1 tiến bộ rõ rệt.", strengths: ["HS-1 chăm chỉ"], improvements: [] };
      }),
    };

    const result = await runFastInteractiveAi(
      job({
        task: "student_monthly_comment",
        context: {
          student_display_name: "Nguyễn Văn An",
          events: { achievement: 2 },
          pii_names: ["Nguyễn Văn An"],
        },
      }),
      { db: dbWithMembership(true) as never, gateway },
    );

    const sent = JSON.stringify(captured);
    expect(sent).not.toContain("Nguyễn Văn An");
    expect(sent).not.toContain("pii_names");
    expect(sent).toContain("HS-1");
    // Bản nháp trả về cho giáo viên có lại tên thật.
    expect(result.draft).toEqual({
      comment: "Em Nguyễn Văn An tiến bộ rõ rệt.",
      strengths: ["Nguyễn Văn An chăm chỉ"],
      improvements: [],
    });
  });

  it("ẩn danh cả tên nằm lẫn trong văn bản tự do của nội dung sinh hoạt lớp", async () => {
    const captured: unknown[] = [];
    const gateway: AIGateway = {
      generateStructured: vi.fn().mockImplementation(async (_alias: string, input: unknown) => {
        captured.push(input);
        return { sections: [{ title: "Tuyên dương HS-2", duration_minutes: 5, bullets: ["HS-1 giúp bạn"] }] };
      }),
    };

    const result = await runFastInteractiveAi(
      job({
        task: "class_meeting_agenda",
        context: {
          weekly_summary: { highlights: ["Trần Thị Bình đạt giải nhì"], reminders: ["Nhắc Lê Văn Cường nộp bài"] },
          pii_names: ["Lê Văn Cường", "Trần Thị Bình"],
        },
      }),
      { db: dbWithMembership(true) as never, gateway },
    );

    const sent = JSON.stringify(captured);
    expect(sent).not.toContain("Trần Thị Bình");
    expect(sent).not.toContain("Lê Văn Cường");
    // Bí danh đánh theo độ dài giảm dần nên "Trần Thị Bình" là HS-1 và
    // "Lê Văn Cường" là HS-2, bất kể thứ tự trong pii_names.
    expect(result.draft).toEqual({
      sections: [{ title: "Tuyên dương Lê Văn Cường", duration_minutes: 5, bullets: ["Trần Thị Bình giúp bạn"] }],
    });
  });

  it("giữ nguyên hành vi cũ khi job không khai pii_names", async () => {
    const captured: unknown[] = [];
    const gateway: AIGateway = {
      generateStructured: vi.fn().mockImplementation(async (_alias: string, input: unknown) => {
        captured.push(input);
        return { summary: "Ổn định", highlights: [], concerns: [], suggested_actions: [] };
      }),
    };

    const result = await runFastInteractiveAi(job(), { db: dbWithMembership(true) as never, gateway });

    expect(JSON.stringify(captured)).toContain("student_count");
    expect(result.draft).toEqual({ summary: "Ổn định", highlights: [], concerns: [], suggested_actions: [] });
  });

  it("rejects a schema-valid result over 256 KiB without success telemetry", async () => {
    const db = dbWithMembership(true);
    const gateway: AIGateway = {
      generateStructured: vi.fn().mockResolvedValue({
        summary: "x".repeat(256 * 1024),
        highlights: [],
        concerns: [],
        suggested_actions: [],
      }),
    };

    await expect(runFastInteractiveAi(job(), {
      db: db as never,
      gateway,
    })).rejects.toThrow("interactive_ai_error:invalid_ai_output");
    expect(db.usageRows.some((row) => row.success === true)).toBe(false);
  });
});
