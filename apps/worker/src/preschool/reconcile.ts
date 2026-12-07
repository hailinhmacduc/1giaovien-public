import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceSupabase } from "../supabase.js";

export interface PreschoolGenerationReconcileResult {
  processed: number;
  failed: number;
}

export async function reconcileExpiredPreschoolGenerations(
  db: SupabaseClient,
  options: { now?: Date; logError?: (message: string, error: unknown) => void } = {},
): Promise<PreschoolGenerationReconcileResult> {
  const rows = await db.from("preschool_generation_runs")
    .select("id")
    .in("status", ["queued", "running"])
    .lte("expires_at", (options.now ?? new Date()).toISOString())
    .order("expires_at", { ascending: true })
    .limit(50);
  if (rows.error) throw rows.error;
  let processed = 0;
  let failed = 0;
  for (const row of rows.data ?? []) {
    try {
      const result = await db.rpc("preschool_generation_settle", {
        p_run_id: row.id,
        p_status: "failed",
        p_result: null,
        p_error: "generation_expired",
      });
      if (result.error) throw result.error;
      processed += 1;
    } catch (error) {
      failed += 1;
      (options.logError ?? console.error)("preschool_generation_reconcile_failed", error);
    }
  }
  return { processed, failed };
}

export interface PreschoolGenerationReconciler {
  close(): Promise<void>;
}

export function startPreschoolGenerationReconciler(options: {
  db?: SupabaseClient;
  intervalMs?: number;
  runOnce?: () => Promise<PreschoolGenerationReconcileResult>;
  logError?: (message: string, error: unknown) => void;
} = {}): PreschoolGenerationReconciler {
  const db = options.runOnce ? null : options.db ?? createServiceSupabase();
  const runOnce = options.runOnce ?? (() => reconcileExpiredPreschoolGenerations(db!, { logError: options.logError }));
  let active: Promise<unknown> | null = null;
  let closed = false;
  const tick = () => {
    if (closed || active) return;
    active = runOnce()
      .catch((error) => (options.logError ?? console.error)("preschool_generation_reconciler_tick_failed", error))
      .finally(() => { active = null; });
  };
  const timer = setInterval(tick, options.intervalMs ?? 60_000);
  timer.unref();
  return {
    async close() {
      closed = true;
      clearInterval(timer);
      await active;
    },
  };
}
