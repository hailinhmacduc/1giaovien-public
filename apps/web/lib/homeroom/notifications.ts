import type { SupabaseClient } from "@supabase/supabase-js";
import type { HomeroomParentNotificationLog } from "@soanday/db";

/**
 * Parent-notification logging (screen 08, docs/09). The repo has NO email/SMS
 * transport, so this module is HONEST about it: a message is only ever recorded
 * as a `draft` (composed, not sent) or `unsupported` (no channel wired). It
 * NEVER writes `sent`. When a real transport is added later, implement
 * `NotificationTransport` and call it before flipping status to `queued`/`sent`.
 */

/** Pluggable transport. None is wired today, so the default records only. */
export interface NotificationTransport {
  readonly channel: string;
  send(input: { to: string; content: string }): Promise<{ providerRef: string }>;
}

export interface CreateNotificationInput {
  classId: string;
  studentId?: string | null;
  guardianId?: string | null;
  notificationType: string;
  channel?: string | null;
  content: string;
}

/**
 * Records a parent-notification draft. Because there is no transport, status is
 * `draft` (a channel was chosen but nothing was dispatched) or `unsupported`
 * (no channel). The teacher sees the truthful status; no message is claimed as
 * delivered.
 */
export async function createNotificationDraft(
  db: SupabaseClient,
  userId: string,
  input: CreateNotificationInput,
): Promise<HomeroomParentNotificationLog> {
  const status = input.channel ? "draft" : "unsupported";
  const { data, error } = await db
    .from("homeroom_parent_notification_logs")
    .insert({
      class_id: input.classId,
      student_id: input.studentId ?? null,
      guardian_id: input.guardianId ?? null,
      notification_type: input.notificationType,
      channel: input.channel ?? null,
      status,
      content: input.content,
      created_by: userId,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as HomeroomParentNotificationLog;
}

export async function listNotificationLogs(db: SupabaseClient, classId: string) {
  const { data, error } = await db
    .from("homeroom_parent_notification_logs")
    .select("*")
    .eq("class_id", classId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []) as HomeroomParentNotificationLog[];
}
