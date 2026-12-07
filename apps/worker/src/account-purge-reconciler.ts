import type { SupabaseClient } from "@supabase/supabase-js";
import { purgeAccountData } from "@soanday/db";
import { createServiceSupabase } from "./supabase.js";

export interface AccountPurgeReconciler {
  close(): Promise<void>;
}

const BATCH = 20;

/** Lấy những tài khoản đã hết ân hạn rồi xóa từng cái bằng đúng đường xóa chung. */
export async function purgeDueAccounts(client: SupabaseClient): Promise<number> {
  const due = await client
    .from("account_deletion_requests")
    .select("user_id")
    .lte("purge_after", new Date().toISOString())
    .limit(BATCH);
  if (due.error) throw due.error;

  let purged = 0;
  for (const row of due.data ?? []) {
    const userId = (row as { user_id: string }).user_id;
    try {
      await purgeAccountData(client, userId);
      purged += 1;
    } catch (error) {
      // Một tài khoản hỏng không được chặn những tài khoản còn lại trong lô.
      console.error("[account-purge] account failed", userId, error instanceof Error ? error.message : error);
    }
  }
  return purged;
}

/**
 * Worker sống dài hạn nên đây là vòng chạy chính thức, không cần cron riêng —
 * cùng khuôn với startBillingReconciler.
 */
export function startAccountPurgeReconciler(intervalMs = 15 * 60_000): AccountPurgeReconciler {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.warn("[account-purge] disabled: Supabase service credentials are missing");
    return { close: async () => undefined };
  }

  const client = createServiceSupabase();
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const purged = await purgeDueAccounts(client);
      if (purged > 0) console.log(`[account-purge] purged ${purged} account(s)`);
    } catch (error) {
      console.error("[account-purge] run failed", error instanceof Error ? error.message : error);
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
      // Lượt đang chạy được để chạy xong: admin_purge_account là một
      // transaction, cắt giữa chừng không để lại tài khoản xóa nửa vời.
      while (running) await new Promise((resolve) => setTimeout(resolve, 25));
    },
  };
}
