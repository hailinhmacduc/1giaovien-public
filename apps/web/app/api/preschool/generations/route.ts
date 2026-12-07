import { z } from "zod";
import { NextResponse } from "next/server";
import { preschoolGenerationInputSchema } from "@soanday/ai-contracts/src/preschool.js";
import { billingErrorResponse, BillingError, toBillingError } from "../../../../lib/billing/errors.js";
import { boundedJson, preschoolAccess } from "../../../../lib/preschool/api.js";
import { requestPreschoolGeneration } from "../../../../lib/preschool/generation.js";

export async function POST(request: Request): Promise<Response> {
  try {
    const access = await preschoolAccess();
    if ("response" in access && access.response) return access.response;
    if (!("db" in access) || !("user" in access) || !access.db || !access.user) {
      return NextResponse.json({ error: "generation_temporarily_unavailable" }, { status: 503 });
    }
    const body = await boundedJson(request).catch((error: unknown) => {
      // Only request parsing is a definitive rejection; a later internal
      // SyntaxError must remain ambiguous so clients retain their run key.
      if (error instanceof SyntaxError) throw new Error("invalid_json");
      throw error;
    });
    const input = preschoolGenerationInputSchema.parse(body);
    const key = z.string().uuid().parse(request.headers.get("Idempotency-Key"));
    const run = await requestPreschoolGeneration({
      userDb: access.db,
      userId: access.user.id,
      runId: key,
      input,
    });
    return NextResponse.json({ run }, {
      status: run.status === "completed" || run.status === "failed" ? 200 : 202,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof z.ZodError || (error instanceof Error && ["invalid_json", "too_large"].includes(error.message))) {
      return NextResponse.json({ error: "invalid_generation_request" }, { status: 400 });
    }
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    // PostgreSQL RAISE uses P0001; its exact domain message carries the denial.
    // Keep arbitrary SQL messages/details private and leave shared billing unchanged.
    if (code === "P0001" && error && typeof error === "object"
      && "message" in error && error.message === "QUOTA_EXHAUSTED") {
      const exhausted = new BillingError("QUOTA_EXHAUSTED", "Gói hiện tại đã hết lượt soạn giáo án AI.");
      return NextResponse.json(billingErrorResponse(exhausted), { status: exhausted.status });
    }
    if (code === "preschool_generation_conflict") {
      return NextResponse.json({ error: "generation_conflict" }, { status: 409 });
    }
    if (code === "preschool_generation_unavailable") {
      return NextResponse.json({ error: "generation_temporarily_unavailable" }, { status: 503 });
    }
    const billing = error instanceof BillingError ? error : toBillingError(error);
    if (!(error instanceof BillingError) && billing.code === "BILLING_SCHEMA_UNAVAILABLE") {
      return NextResponse.json(
        billingErrorResponse(new BillingError(
          "BILLING_SCHEMA_UNAVAILABLE",
          "Dịch vụ tạo bản nháp đang tạm thời gián đoạn.",
        )),
        { status: 503 },
      );
    }
    return NextResponse.json(billingErrorResponse(billing), { status: billing.status });
  }
}
