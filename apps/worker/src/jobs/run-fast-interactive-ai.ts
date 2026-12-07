import { UnrecoverableError } from "bullmq";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildHomeroomAiInput,
  createGateway,
  HOMEROOM_AI_SCHEMAS,
  isHomeroomAiOutput,
  type AIGateway,
} from "@soanday/ai-contracts";
import {
  createNameMask,
  isInteractiveAiSerializedValueWithinLimit,
  parseFastInteractiveAiJob,
  splitHomeroomPiiNames,
} from "@soanday/domain";
import { gatewayUsage, logAiUsage } from "../ai-usage.js";
import { createServiceSupabase } from "../supabase.js";

export interface FastInteractiveAiDependencies {
  gateway?: AIGateway;
  db?: SupabaseClient;
}

/**
 * Executes one validated, tenant-owned homeroom draft outside the web request.
 *
 * This is the single place where a homeroom context crosses over to a
 * third-party model, so it is also the single place that enforces
 * pseudonymisation: every real pupil/guardian name the route listed under
 * `pii_names` becomes "HS-1", "HS-2"… before the payload leaves, and the model
 * output is un-masked here so the teacher still reads real names. Keeping both
 * halves in one function means the name→pseudonym map never has to be stored
 * anywhere. Legal basis: khoản 3 Điều 3 (tối thiểu), Điều 20 (chuyển dữ liệu
 * xuyên biên giới) và Điều 24 (dữ liệu trẻ em) Luật Bảo vệ dữ liệu cá nhân 2025.
 */
export async function runFastInteractiveAi(
  raw: unknown,
  dependencies: FastInteractiveAiDependencies = {},
): Promise<{ draft: unknown }> {
  let job;
  try {
    job = parseFastInteractiveAiJob(raw);
  } catch {
    throw new UnrecoverableError("interactive_ai_error:invalid_interactive_ai_job");
  }

  const db = dependencies.db ?? createServiceSupabase();
  const membership = await db
    .from("organization_members")
    .select("organization_id")
    .eq("organization_id", job.organizationId)
    .eq("user_id", job.userId)
    .maybeSingle();
  if (membership.error) throw membership.error;
  if (!membership.data) throw new UnrecoverableError("interactive_ai_error:not_found");

  const gateway = dependencies.gateway ?? createGateway();
  // `pii_names` is stripped here, so neither the names list nor any real name
  // reaches `buildHomeroomAiInput` — the model only ever sees pseudonyms.
  const { names, context } = splitHomeroomPiiNames(job.context);
  const mask = createNameMask(names);
  try {
    const masked = await gateway.generateStructured(
      "fast_json",
      buildHomeroomAiInput(job.task, mask.mask(context)),
      HOMEROOM_AI_SCHEMAS[job.task],
    );
    // Validate the model's own output before un-masking: the shape check must
    // not depend on whether a name substitution happened.
    if (!isHomeroomAiOutput(job.task, masked)) {
      throw new Error("interactive_ai_error:invalid_ai_output");
    }
    const result = { draft: mask.unmask(masked) };
    if (!isInteractiveAiSerializedValueWithinLimit(result)) {
      throw new Error("interactive_ai_error:invalid_ai_output");
    }
    await logAiUsage(db, {
      organizationId: job.organizationId,
      userId: job.userId,
      provider: process.env.AI_PROVIDER ?? "fake",
      alias: "fast_json",
      success: true,
      usage: gatewayUsage(gateway),
    });
    return result;
  } catch (error) {
    await logAiUsage(db, {
      organizationId: job.organizationId,
      userId: job.userId,
      provider: process.env.AI_PROVIDER ?? "fake",
      alias: "fast_json",
      success: false,
      usage: gatewayUsage(gateway),
    });
    throw error;
  }
}
