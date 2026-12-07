import { NextResponse } from "next/server";

import {
  MAX_SLIDE_INTAKE_BYTES,
  parseSlideIntakeFile,
  parseSlideIntakeIdempotencyKey,
} from "../../../../lib/slides/slide-intake-input.js";
import {
  createSlideIntake,
} from "../../../../lib/slides/slide-intake-upload.js";
import { slideIntakeErrorResponse } from "../../../../lib/slides/slide-intake-route-response.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: Request): Promise<Response> {
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const idempotency = parseSlideIntakeIdempotencyKey(request.headers.get("Idempotency-Key"));
  if (!idempotency.ok) return NextResponse.json({ error: idempotency.error }, { status: 400 });
  const declaredBytes = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredBytes) && declaredBytes > MAX_SLIDE_INTAKE_BYTES + 1024 * 1024) {
    return NextResponse.json({ error: "invalid_file_size" }, { status: 413 });
  }

  let file: File;
  try {
    const form = await request.formData();
    const candidate = form.get("file");
    if (!(candidate instanceof File)) {
      return NextResponse.json({ error: "file_required" }, { status: 400 });
    }
    file = candidate;
  } catch {
    return NextResponse.json({ error: "invalid_form_data" }, { status: 400 });
  }

  const parsed = await parseSlideIntakeFile(file);
  if (!parsed.ok) {
    const status = parsed.error === "invalid_file_size" ? 413 : 400;
    return NextResponse.json({ error: parsed.error }, { status });
  }

  try {
    const intake = await createSlideIntake({
      userId: user.id,
      idempotencyKey: idempotency.value,
      file: parsed,
    });
    return NextResponse.json({ intake }, {
      status: intake.replay && ["failed", "finalized", "expired"].includes(intake.status) ? 200 : 202,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return slideIntakeErrorResponse(error);
  }
}
