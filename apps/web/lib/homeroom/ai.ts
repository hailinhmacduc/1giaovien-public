import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { HomeroomAiTask } from "@soanday/domain";
import { enqueueInteractiveAi, type EnqueuedInteractiveAiJob } from "../ai/interactive-jobs.js";

/**
 * Đọc tên của toàn bộ học sinh đang học trong lớp, để route gắn vào `pii_names`
 * cho worker ẩn danh hoá. Cần cho các tác vụ mà ngữ cảnh là văn bản tự do do
 * giáo viên nhập (mô tả sự kiện, nội dung nhắc việc) — những chỗ tên học sinh
 * hay xuất hiện lẫn trong câu mà không có trường riêng.
 */
export async function loadClassStudentNames(db: SupabaseClient, classId: string): Promise<string[]> {
  const { data } = await db
    .from("homeroom_class_memberships")
    .select("status, homeroom_students(full_name)")
    .eq("class_id", classId)
    .eq("status", "active");
  const rows = (data ?? []) as Array<{ homeroom_students?: { full_name?: string | null } | null }>;
  return rows.map((row) => row.homeroom_students?.full_name ?? "").filter((name) => name.length > 0);
}

/**
 * Single enqueue-only entry point for every Sổ chủ nhiệm AI call. Context is
 * built by the authenticated route and must already be minimized. Provider
 * construction and model execution belong exclusively to the fast worker.
 */
export async function enqueueHomeroomDraft(input: {
  userId: string;
  organizationId: string;
  task: HomeroomAiTask;
  context: Record<string, unknown>;
}): Promise<EnqueuedInteractiveAiJob> {
  return enqueueInteractiveAi({
    version: 1,
    kind: "homeroom_draft",
    jobId: `ai-fast-${randomUUID()}`,
    userId: input.userId,
    organizationId: input.organizationId,
    task: input.task,
    context: input.context,
  });
}
