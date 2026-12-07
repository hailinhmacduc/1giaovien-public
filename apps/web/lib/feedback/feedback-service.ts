import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FEEDBACK_ATTACHMENT_MIME_TYPES,
  FEEDBACK_DAILY_LIMIT,
  FEEDBACK_MAX_ATTACHMENTS,
  FEEDBACK_MAX_ATTACHMENT_BYTES,
  type FeedbackInput,
} from "./feedback-contract.js";
import { sendFeedbackToTelegram, type FeedbackTelegramResult } from "./feedback-telegram.js";
import { getAccountEntitlement } from "../licensing/account-entitlement.js";

const BUCKET = "feedback";

export type FeedbackServiceErrorCode = "daily_limit_reached" | "attachment_rejected";

export class FeedbackServiceError extends Error {
  constructor(readonly code: FeedbackServiceErrorCode, readonly status: number) {
    super(code);
    this.name = "FeedbackServiceError";
  }
}

export interface FeedbackAttachmentUpload {
  fileName: string;
  mimeType: string;
  bytes: Buffer;
}

export interface FeedbackCreated {
  code: string;
  telegramStatus: "sent" | "failed" | "not_configured";
}

/** Tên file người dùng đặt có thể chứa dấu, khoảng trắng, dấu gạch chéo. */
function safeFileName(name: string): string {
  const cleaned = name.normalize("NFC").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/-+/g, "-").slice(-60);
  return cleaned.replace(/^-|-$/g, "") || "anh.png";
}

function assertAttachments(attachments: readonly FeedbackAttachmentUpload[]): void {
  if (attachments.length > FEEDBACK_MAX_ATTACHMENTS) throw new FeedbackServiceError("attachment_rejected", 400);
  for (const attachment of attachments) {
    if (attachment.bytes.byteLength > FEEDBACK_MAX_ATTACHMENT_BYTES) throw new FeedbackServiceError("attachment_rejected", 400);
    if (!FEEDBACK_ATTACHMENT_MIME_TYPES.includes(attachment.mimeType as (typeof FEEDBACK_ATTACHMENT_MIME_TYPES)[number])) {
      throw new FeedbackServiceError("attachment_rejected", 400);
    }
  }
}

/**
 * Nhận một góp ý: lưu hàng trước, báo Telegram sau.
 *
 * Thứ tự đó là cố ý. Telegram trả HTTP 200 cho cả lỗi nghiệp vụ và có lúc
 * không với tới được; nếu gửi trước mới ghi thì một lần nhóm chat lỗi là mất
 * hẳn góp ý của giáo viên. Ghi trước thì Telegram hỏng chỉ còn là một cột
 * trạng thái để gửi lại, còn giáo viên vẫn thấy "đã gửi" — vì đúng là đã lưu.
 */
export async function createFeedback(args: {
  db: SupabaseClient;
  service: SupabaseClient;
  userId: string;
  userEmail: string | null;
  input: FeedbackInput;
  attachments?: readonly FeedbackAttachmentUpload[];
  now?: Date;
  send?: typeof sendFeedbackToTelegram;
  resolvePlan?: (userId: string) => Promise<string | null>;
}): Promise<FeedbackCreated> {
  const { db, service, userId, input } = args;
  const attachments = args.attachments ?? [];
  const now = args.now ?? new Date();
  const send = args.send ?? sendFeedbackToTelegram;

  assertAttachments(attachments);

  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await service
    .from("platform_feedback")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", since);
  if (countError) throw countError;
  if ((count ?? 0) >= FEEDBACK_DAILY_LIMIT) throw new FeedbackServiceError("daily_limit_reached", 429);

  const [profile, membership, plan] = await Promise.all([
    db.from("teacher_profiles").select("full_name").eq("user_id", userId).maybeSingle(),
    db.from("organization_members").select("organization_id").eq("user_id", userId).limit(1).maybeSingle(),
    (args.resolvePlan ?? (async (id: string) => (await getAccountEntitlement(id)).plan))(userId).catch(() => null),
  ]);

  const feedbackId = randomUUID();
  const organizationId = (membership.data?.organization_id as string | undefined) ?? null;
  const uploaded: Array<{ path: string; name: string; size: number; mimeType: string }> = [];

  for (const [index, attachment] of attachments.entries()) {
    const path = `${organizationId ?? "no-org"}/${feedbackId}/${index + 1}-${safeFileName(attachment.fileName)}`;
    const { error } = await service.storage.from(BUCKET).upload(path, attachment.bytes, {
      contentType: attachment.mimeType,
      upsert: false,
    });
    if (error) {
      // Ảnh chỉ là phần phụ: mất ảnh vẫn hơn mất góp ý, nên chỉ ghi log.
      console.error("feedback attachment upload failed", { name: error.name, message: error.message });
      continue;
    }
    uploaded.push({ path, name: attachment.fileName, size: attachment.bytes.byteLength, mimeType: attachment.mimeType });
  }

  const { data: row, error: insertError } = await service
    .from("platform_feedback")
    .insert({
      id: feedbackId,
      kind: input.kind,
      severity: input.severity,
      idea_kind: input.ideaKind,
      area: input.area,
      title: input.title,
      body: input.body,
      contact: input.contact,
      attachments: uploaded,
      page_path: input.pagePath,
      user_agent: input.userAgent,
      viewport: input.viewport,
      user_id: userId,
      organization_id: organizationId,
      user_name: (profile.data?.full_name as string | undefined) ?? null,
      user_email: args.userEmail,
      user_plan: plan,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    })
    .select("code, created_at")
    .single();
  if (insertError) {
    if (uploaded.length > 0) {
      await service.storage.from(BUCKET).remove(uploaded.map((file) => file.path)).then(() => undefined, () => undefined);
    }
    throw insertError;
  }

  const code = row.code as string;
  let result: FeedbackTelegramResult | null = null;
  let failure: string | null = null;
  try {
    result = await send(
      {
        code,
        kind: input.kind,
        severity: input.severity,
        ideaKind: input.ideaKind,
        area: input.area,
        title: input.title,
        body: input.body,
        contact: input.contact,
        pagePath: input.pagePath,
        userAgent: input.userAgent,
        viewport: input.viewport,
        userName: (profile.data?.full_name as string | undefined) ?? null,
        userEmail: args.userEmail,
        userPlan: plan,
        attachmentCount: uploaded.length,
        createdAt: new Date((row.created_at as string | null) ?? now.toISOString()),
      },
      attachments.map((attachment) => ({ fileName: attachment.fileName, mimeType: attachment.mimeType, bytes: attachment.bytes })),
    );
  } catch (error) {
    failure = error instanceof Error ? error.message.slice(0, 500) : "unknown";
    console.error("feedback telegram send failed", { code, error });
  }

  const telegramStatus: FeedbackCreated["telegramStatus"] =
    result?.status === "sent" ? "sent" : result?.status === "not_configured" ? "not_configured" : "failed";

  const { error: updateError } = await service
    .from("platform_feedback")
    .update({
      telegram_status: telegramStatus,
      telegram_error: failure,
      telegram_message_id: result?.status === "sent" ? result.messageId : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", feedbackId);
  if (updateError) console.error("feedback telegram status update failed", { code, error: updateError });

  return { code, telegramStatus };
}
