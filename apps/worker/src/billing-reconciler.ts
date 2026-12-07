import { createServiceSupabase } from "./supabase.js";

export interface BillingReconciler {
  close(): Promise<void>;
}

/**
 * Applies period-end cancellation/downgrade transitions without requiring a
 * provider-specific cron product. Railway's worker is long-lived, so this is
 * the authoritative execution loop for billing_apply_scheduled_changes.
 */
export function startBillingReconciler(intervalMs = 5 * 60_000): BillingReconciler {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.warn("[billing] scheduled-change reconciler disabled: Supabase service credentials are missing");
    return { close: async () => undefined };
  }

  const client = createServiceSupabase();
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const { data, error } = await client.rpc("billing_apply_scheduled_changes");
      if (error) throw error;
      const applied = Number(data ?? 0);
      if (applied > 0) console.log(`[billing] applied ${applied} scheduled subscription change(s)`);
    } catch (error) {
      console.error("[billing] scheduled-change reconciliation failed", error instanceof Error ? error.message : error);
    } finally {
      running = false;
    }
  };

  void run();
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref();
  return {
    close: async () => {
      clearInterval(timer);
      // A run already in flight is allowed to finish; the RPC is transactional
      // and uses SKIP LOCKED, so a second worker cannot double-apply it.
      while (running) await new Promise((resolve) => setTimeout(resolve, 25));
    },
  };
}
