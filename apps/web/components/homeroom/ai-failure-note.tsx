import Link from "next/link";
import { InteractiveAiRequestError } from "../../lib/ai/poll-interactive-job.js";

// requestQueuedAi lower-cases the server's billing codes (ENTITLEMENT_DISABLED …).
const PLAN_BLOCKS: Record<string, string> = {
  subscription_required: "Tài khoản chưa có gói đang hoạt động.",
  entitlement_disabled: "Tính năng AI này chưa có trong gói hiện tại.",
  entitlement_demo_only: "Tính năng AI này đang ở chế độ dùng thử của gói hiện tại.",
  quota_exhausted: "Bạn đã dùng hết lượt AI của gói trong kỳ này.",
};

/**
 * The reason an AI request was refused by the plan, or null for any other
 * failure. A plan refusal is not fixed by "thử lại", so the caller shows it
 * with a way to upgrade instead of the generic retry line.
 */
export function aiPlanBlockMessage(error: unknown): string | null {
  return error instanceof InteractiveAiRequestError ? PLAN_BLOCKS[error.code] ?? null : null;
}

export function AiFailureNote({ planBlock, fallback, className }: { planBlock: string | null; fallback: string; className: string }) {
  return (
    <p role="alert" className={className}>
      {planBlock ? (
        <>
          {planBlock}{" "}
          <Link href="/pricing" className="font-semibold underline underline-offset-2">Xem gói cước</Link>
        </>
      ) : fallback}
    </p>
  );
}
