import { beforeEach, describe, expect, it, vi } from "vitest";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORGANIZATION_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ID = "ai-fast-33333333-3333-4333-8333-333333333333";

const mocks = vi.hoisted(() => ({
  assertEntitlement: vi.fn(),
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  enqueueHomeroomDraft: vi.fn(),
  generateHomeroomDraft: vi.fn(),
  getCaseDetail: vi.fn(),
  getClassOverview: vi.fn(),
  getGradebook: vi.fn(),
  getWeeklyClassSummary: vi.fn(),
  listEvents: vi.fn(),
  loadClassStudentNames: vi.fn(),
  resolveOrganizationId: vi.fn(),
}));

vi.mock("../lib/billing/service.js", () => ({ assertEntitlement: mocks.assertEntitlement }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/homeroom/ai.js", () => ({
  enqueueHomeroomDraft: mocks.enqueueHomeroomDraft,
  generateHomeroomDraft: mocks.generateHomeroomDraft,
  loadClassStudentNames: mocks.loadClassStudentNames,
}));
vi.mock("../lib/homeroom/context.js", () => ({ resolveOrganizationId: mocks.resolveOrganizationId }));
vi.mock("../lib/homeroom/overview.js", () => ({ getClassOverview: mocks.getClassOverview }));
vi.mock("../lib/homeroom/events.js", () => ({ listEvents: mocks.listEvents }));
vi.mock("../lib/homeroom/risk-engine.js", () => ({ getCaseDetail: mocks.getCaseDetail }));
vi.mock("../lib/homeroom/weekly-meeting.js", () => ({
  getWeeklyClassSummary: mocks.getWeeklyClassSummary,
  weekStartOf: () => "2026-08-31",
}));
vi.mock("../lib/homeroom/gradebook.js", () => ({ getGradebook: mocks.getGradebook }));

import { POST as weeklySummary } from "../app/api/homeroom/classes/[classId]/ai/weekly-summary/route.js";
import { POST as studentComment } from "../app/api/homeroom/development/[classId]/ai-comment/route.js";
import { POST as parentMessage } from "../app/api/homeroom/parents/[classId]/draft-message/route.js";
import { POST as intervention } from "../app/api/homeroom/attention/cases/[caseId]/suggest/route.js";
import { POST as meetingAgenda } from "../app/api/homeroom/weekly-meeting/[classId]/agenda/route.js";
import { POST as gradebookInsight } from "../app/api/homeroom/gradebook/[classId]/insight/route.js";

const queueResponse = { jobId: JOB_ID, statusUrl: `/api/ai-jobs/${JOB_ID}` };

function request(url: string, body?: unknown): Request {
  return new Request(url, {
    method: "POST",
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
}

async function expectQueued(
  response: Response,
  expected: { task: string; context: Record<string, unknown> },
): Promise<void> {
  expect(response.status).toBe(202);
  await expect(response.json()).resolves.toEqual(queueResponse);
  expect(mocks.generateHomeroomDraft).not.toHaveBeenCalled();
  expect(mocks.enqueueHomeroomDraft).toHaveBeenCalledWith({
    userId: USER_ID,
    organizationId: ORGANIZATION_ID,
    task: expected.task,
    context: expected.context,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  const studentQuery = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { full_name: "Nguyễn An" }, error: null }),
  };
  studentQuery.select.mockReturnValue(studentQuery);
  studentQuery.eq.mockReturnValue(studentQuery);
  const db = {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: USER_ID } } }) },
    from: vi.fn().mockReturnValue(studentQuery),
  };
  mocks.createServerSupabase.mockResolvedValue(db);
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.assertEntitlement.mockResolvedValue(undefined);
  mocks.resolveOrganizationId.mockResolvedValue(ORGANIZATION_ID);
  mocks.enqueueHomeroomDraft.mockResolvedValue(queueResponse);
  mocks.loadClassStudentNames.mockResolvedValue(["Nguyễn An", "Trần Bình"]);
  // Keeps the legacy synchronous implementation executable during the RED
  // run, where each test must fail on the observable 200-vs-202 boundary.
  mocks.generateHomeroomDraft.mockImplementation(async (task: string) => ({
    weekly_summary: { summary: "legacy", highlights: [], concerns: [], suggested_actions: [] },
    student_monthly_comment: { comment: "legacy", strengths: [], improvements: [] },
    parent_message_draft: { subject: null, message: "legacy" },
    intervention_recommendation: { priority: "low", recommended_actions: [], follow_up_window_days: 7, rationale: "legacy" },
    class_meeting_agenda: { sections: [] },
    gradebook_insight: { insights: [], students_to_watch: [], suggested_teaching_actions: [] },
  })[task]);
});

describe("queued homeroom AI routes", () => {
  it("queues the weekly summary with aggregate-only context", async () => {
    mocks.getClassOverview.mockResolvedValue({
      todayIso: "2026-08-31",
      studentCount: 32,
      attendanceToday: { present: 30, absent: 1, late: 1, presentRate: 0.9375 },
      classAverage: 8.2,
      competitionTotal: 18,
      groupRanking: [{ name: "Tổ 1", total: 10 }],
      recentEvents: [{ id: "private-event" }],
      attentionCases: [{ id: "private-case" }],
    });

    const response = await weeklySummary(request("http://localhost/api/homeroom/classes/class-1/ai/weekly-summary"), {
      params: Promise.resolve({ classId: "class-1" }),
    });

    await expectQueued(response, {
      task: "weekly_summary",
      context: {
        period: { start: "2026-08-31", end: "2026-08-31" },
        aggregates: {
          student_count: 32,
          attendance_today: { present: 30, absent: 1, late: 1, present_rate: 93.8 },
          class_average: 8.2,
          competition_total: 18,
          group_ranking: [{ name: "Tổ 1", total: 10 }],
          recent_event_count: 1,
          attention_case_count: 1,
        },
      },
    });
  });

  it("queues the monthly comment with only display name and event counts", async () => {
    mocks.listEvents.mockResolvedValue([
      { category: "achievement", note: "private note" },
      { category: "achievement", note: "another private note" },
      { category: "violation", note: "private note" },
    ]);

    const response = await studentComment(
      request("http://localhost/api/homeroom/development/class-1/ai-comment", { studentId: "student-1" }),
      { params: Promise.resolve({ classId: "class-1" }) },
    );

    // `pii_names` đi kèm để worker ẩn danh hoá tên trước khi gọi mô hình bên
    // thứ ba; chính worker bóc khoá này ra nên mô hình không thấy tên thật.
    await expectQueued(response, {
      task: "student_monthly_comment",
      context: {
        student_display_name: "Nguyễn An",
        events: { achievement: 2, violation: 1 },
        pii_names: ["Nguyễn An"],
      },
    });
  });

  it("queues a parent-message draft without guardian contact details", async () => {
    const response = await parentMessage(request("http://localhost/api/homeroom/parents/class-1/draft-message", {
      message_type: "attendance",
      student_display_name: "Nguyễn An",
      facts: { absent_days: 2 },
      tone: "professional",
    }));

    await expectQueued(response, {
      task: "parent_message_draft",
      context: {
        message_type: "attendance",
        student_display_name: "Nguyễn An",
        facts: { absent_days: 2 },
        tone: "professional",
        pii_names: ["Nguyễn An"],
      },
    });
  });

  it("queues an intervention draft with risk facts but no student identity", async () => {
    mocks.getCaseDetail.mockResolvedValue({
      case: { risk_score: 72, reasons: [{ code: "attendance", points: 20 }], student_id: "private-student" },
      interventions: [
        { action_type: "meeting", status_to: "monitoring", note: "private note" },
        { action_type: "call", status_to: "intervening", note: "private note" },
      ],
    });

    const response = await intervention(request("http://localhost/api/homeroom/attention/cases/case-1/suggest"), {
      params: Promise.resolve({ caseId: "case-1" }),
    });

    await expectQueued(response, {
      task: "intervention_recommendation",
      context: {
        risk_score: 72,
        risk_reasons: [{ code: "attendance", points: 20 }],
        recent_interventions: [
          { action_type: "meeting", status_to: "monitoring" },
          { action_type: "call", status_to: "intervening" },
        ],
      },
    });
  });

  it("queues the meeting agenda with deterministic weekly aggregates", async () => {
    mocks.getWeeklyClassSummary.mockResolvedValue({
      attendance: { presentRate: 0.875 },
      studyAverage: 7.8,
      competitionDelta: 4,
      highlights: ["Tổ 1 tiến bộ"],
      reminders: ["Chuẩn bị văn nghệ"],
      events: [
        { description: "Họp phụ huynh", category: "meeting", private_note: "secret" },
        { description: null, category: "competition", private_note: "secret" },
      ],
    });

    const response = await meetingAgenda(
      request("http://localhost/api/homeroom/weekly-meeting/class-1/agenda?week=2026-08-31"),
      { params: Promise.resolve({ classId: "class-1" }) },
    );

    await expectQueued(response, {
      task: "class_meeting_agenda",
      context: {
        weekly_summary: {
          attendance_rate: 87.5,
          study_average: 7.8,
          competition_delta: 4,
          highlights: ["Tổ 1 tiến bộ"],
          reminders: ["Chuẩn bị văn nghệ"],
        },
        upcoming_events: [{ label: "Họp phụ huynh" }, { label: "competition" }],
        // Nội dung nổi bật / nhắc việc là văn bản giáo viên gõ tay, hay lẫn tên
        // học sinh, nên cả danh sách lớp được gửi kèm để worker che hết.
        pii_names: ["Nguyễn An", "Trần Bình"],
      },
    });
  });

  it("queues gradebook insight with anonymized student references", async () => {
    mocks.getGradebook.mockResolvedValue({
      school_year: "2026-2027",
      engine: "SECONDARY_NUMERIC",
      assessment_mode: "numeric",
      education_level: "LOWER_SECONDARY",
      policy_version: "2026-v1",
      distribution: [{ label: "8-10", count: 12 }],
      missingAssessmentCount: 2,
      rows: [
        { student_id: "private-id", full_name: "Nguyễn An", average: 8.5, result: "PASS", provisional: false },
      ],
    });

    const response = await gradebookInsight(
      request("http://localhost/api/homeroom/gradebook/class-1/insight?subject=math&term=HK1"),
      { params: Promise.resolve({ classId: "class-1" }) },
    );

    await expectQueued(response, {
      task: "gradebook_insight",
      context: {
        subject: "math",
        period: { term: "HK1", school_year: "2026-2027" },
        engine: "SECONDARY_NUMERIC",
        assessment_mode: "numeric",
        education_level: "LOWER_SECONDARY",
        policy_version: "2026-v1",
        distribution: [{ label: "8-10", count: 12 }],
        missing_assessment_count: 2,
        anonymized_students: [{ ref: "HS-1", average: 8.5, result: "PASS", provisional: false }],
      },
    });
  });
});
