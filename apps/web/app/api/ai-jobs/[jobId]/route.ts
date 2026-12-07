import { NextResponse } from "next/server";
import {
  isInteractiveAiSerializedValueWithinLimit,
  parseAuthoringInteractiveAiJob,
  parseFastInteractiveAiJob,
  QUEUE,
} from "@soanday/domain";
import { getQueue } from "../../../../lib/queue.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

export const runtime = "nodejs";

const fastJobIdPattern = /^ai-fast-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const authoringJobIdPattern = /^ai-authoring-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export async function GET(_request: Request, context: { params: Promise<{ jobId: string }> }) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { jobId } = await context.params;
  const queueName = queueForJobId(jobId);
  if (!queueName) return notFound();

  try {
    const job = await getQueue(queueName).getJob(jobId);
    if (!job) return notFound();
    const payload = queueName === QUEUE.interactiveFast
      ? parseFastInteractiveAiJob(job.data)
      : parseAuthoringInteractiveAiJob(job.data);
    if (payload.userId !== user.id) return notFound();

    const state = await job.getState();
    if (state === "completed") {
      if (!isInteractiveAiSerializedValueWithinLimit(job.returnvalue)) {
        return NextResponse.json({ error: "invalid_ai_output" }, { status: 502 });
      }
      return NextResponse.json({ status: "completed", result: job.returnvalue });
    }
    if (state === "failed") {
      return NextResponse.json({ status: "failed", error: publicFailureCode(job.failedReason) });
    }
    return NextResponse.json({ status: state === "active" ? "running" : "queued" }, { status: 202 });
  } catch (error) {
    if (error instanceof Error && error.message === "invalid_interactive_ai_job") return notFound();
    console.error("GET /api/ai-jobs/[jobId] failed", error);
    return NextResponse.json({ error: "ai_unavailable" }, { status: 503 });
  }
}

function queueForJobId(jobId: string): typeof QUEUE.interactiveFast | typeof QUEUE.interactiveAuthoring | undefined {
  if (fastJobIdPattern.test(jobId)) return QUEUE.interactiveFast;
  if (authoringJobIdPattern.test(jobId)) return QUEUE.interactiveAuthoring;
  return undefined;
}

function notFound() {
  return NextResponse.json({ error: "not_found" }, { status: 404 });
}

function publicFailureCode(reason: string | undefined): string {
  const candidate = reason?.match(/^interactive_ai_error:([a-z][a-z0-9_]{2,63})$/u)?.[1];
  return candidate ?? "ai_unavailable";
}
