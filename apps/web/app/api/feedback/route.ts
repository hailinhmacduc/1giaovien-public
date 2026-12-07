import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import {
  FEEDBACK_MAX_ATTACHMENTS,
  FEEDBACK_MAX_ATTACHMENT_BYTES,
  parseFeedbackInput,
} from "../../../lib/feedback/feedback-contract.js";
import {
  createFeedback,
  FeedbackServiceError,
  type FeedbackAttachmentUpload,
} from "../../../lib/feedback/feedback-service.js";

export const runtime = "nodejs";

/**
 * Nhận góp ý từ nút "Góp ý" neo ở mọi trang.
 *
 * Không có cổng chặn gói cước ở đây: người báo được lỗi nặng nhất thường là
 * người đang không dùng được app, có khi vì chính chuyện gói cước.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "invalid_form" }, { status: 400 });
  }

  const parsed = parseFeedbackInput({
    kind: form.get("kind"),
    severity: form.get("severity"),
    ideaKind: form.get("ideaKind"),
    area: form.get("area"),
    title: form.get("title"),
    body: form.get("body"),
    contact: form.get("contact"),
    pagePath: form.get("pagePath"),
    userAgent: request.headers.get("user-agent"),
    viewport: form.get("viewport"),
  });
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const files = form.getAll("attachments").filter((entry): entry is File => entry instanceof File && entry.size > 0);
  if (files.length > FEEDBACK_MAX_ATTACHMENTS) return NextResponse.json({ error: "attachment_rejected" }, { status: 400 });
  const attachments: FeedbackAttachmentUpload[] = [];
  for (const file of files) {
    if (file.size > FEEDBACK_MAX_ATTACHMENT_BYTES) return NextResponse.json({ error: "attachment_rejected" }, { status: 400 });
    attachments.push({
      fileName: file.name || "anh.png",
      mimeType: file.type || "image/png",
      bytes: Buffer.from(await file.arrayBuffer()),
    });
  }

  try {
    const created = await createFeedback({
      db: supabase,
      service: createServiceSupabase(),
      userId: user.id,
      userEmail: user.email ?? null,
      input: parsed.value,
      attachments,
    });
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof FeedbackServiceError) return NextResponse.json({ error: error.code }, { status: error.status });
    console.error("POST /api/feedback failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
