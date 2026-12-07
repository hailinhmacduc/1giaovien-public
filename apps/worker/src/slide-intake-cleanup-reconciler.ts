import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createServiceSupabase } from "./supabase.js";

const BUCKET = "slide-intakes";
const MAX_BATCH = 50;
const LEASE_MS = 15 * 60_000;

export interface ClaimedSlideIntakeCleanup {
  id: string;
  status: string;
  storagePath: string | null;
  lessonPlanId: string | null;
  lessonPlanVersionId: string | null;
  cleanupToken: string;
}

export interface SlideIntakeCleanupDependencies {
  listCandidates(now: Date, limit: number, staleBefore: Date): Promise<string[]>;
  claim(id: string, token: string, staleBefore: Date): Promise<ClaimedSlideIntakeCleanup | null>;
  removeExact(path: string): Promise<void>;
  tombstone(row: ClaimedSlideIntakeCleanup, now: Date): Promise<void>;
  deleteAbandoned(id: string, cleanupToken: string): Promise<void>;
  markFailure(id: string, cleanupToken: string, errorCode: string): Promise<void>;
  randomUuid(): string;
  logError(intakeId: string, errorCode: string): void;
}

export interface SlideIntakeCleanupResult {
  processed: number;
  deleted: number;
  tombstoned: number;
  failed: number;
}

function throwIfError(error: { message?: string } | null): void {
  if (error) throw new Error(error.message ?? "slide_intake_cleanup_database_error");
}

function productionDependencies(db: SupabaseClient): SlideIntakeCleanupDependencies {
  return {
    async listCandidates(now, limit, staleBefore) {
      const result = await db.from("slide_intakes").select("id")
        .lte("expires_at", now.toISOString())
        .is("cleaned_at", null)
        .or(`cleanup_started_at.is.null,cleanup_started_at.lt.${staleBefore.toISOString()}`)
        .order("expires_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(Math.min(MAX_BATCH, Math.max(1, limit)));
      throwIfError(result.error);
      return (result.data ?? []).map((row) => row.id as string);
    },
    async claim(id, token, staleBefore) {
      const result = await db.from("slide_intakes").update({
        status: "cleanup_pending",
        cleanup_token: token,
        cleanup_started_at: new Date().toISOString(),
      }).eq("id", id)
        .is("cleaned_at", null)
        .or(`cleanup_started_at.is.null,cleanup_started_at.lt.${staleBefore.toISOString()}`)
        .select("id,status,storage_path,lesson_plan_id,lesson_plan_version_id,cleanup_token")
        .maybeSingle();
      throwIfError(result.error);
      if (!result.data) return null;
      return {
        id: result.data.id as string,
        status: result.data.status as string,
        storagePath: result.data.storage_path as string | null,
        lessonPlanId: result.data.lesson_plan_id as string | null,
        lessonPlanVersionId: result.data.lesson_plan_version_id as string | null,
        cleanupToken: result.data.cleanup_token as string,
      };
    },
    async removeExact(path) {
      const result = await db.storage.from(BUCKET).remove([path]);
      if (result.error) throw result.error;
    },
    async tombstone(row, now) {
      const result = await db.from("slide_intakes").update({
        status: "expired",
        storage_path: null,
        extracted_text: null,
        analysis: null,
        processing_token: null,
        processing_started_at: null,
        cleanup_token: null,
        cleanup_started_at: null,
        cleaned_at: now.toISOString(),
        error_code: null,
      }).eq("id", row.id).eq("cleanup_token", row.cleanupToken);
      throwIfError(result.error);
    },
    async deleteAbandoned(id, cleanupToken) {
      const result = await db.from("slide_intakes").delete()
        .eq("id", id).eq("cleanup_token", cleanupToken);
      throwIfError(result.error);
    },
    async markFailure(id, cleanupToken, errorCode) {
      const result = await db.from("slide_intakes").update({
        status: "cleanup_pending",
        error_code: errorCode,
        cleanup_token: null,
        cleanup_started_at: null,
      }).eq("id", id).eq("cleanup_token", cleanupToken);
      throwIfError(result.error);
    },
    randomUuid: randomUUID,
    logError(intakeId, errorCode) {
      console.error("slide_intake_cleanup_failed", { intakeId, errorCode });
    },
  };
}

function verifiedNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { status?: unknown; statusCode?: unknown; message?: unknown };
  return record.status === 404
    || record.statusCode === 404
    || (typeof record.message === "string" && /(?:not[ _-]?found|does not exist)/iu.test(record.message));
}

export async function reconcileExpiredSlideIntakes(
  db: SupabaseClient,
  now: Date = new Date(),
  limit = MAX_BATCH,
  provided?: SlideIntakeCleanupDependencies,
): Promise<SlideIntakeCleanupResult> {
  const dependencies = provided ?? productionDependencies(db);
  const boundedLimit = Math.min(MAX_BATCH, Math.max(1, Math.floor(limit)));
  const staleBefore = new Date(now.getTime() - LEASE_MS);
  const ids = await dependencies.listCandidates(now, boundedLimit, staleBefore);
  const result: SlideIntakeCleanupResult = { processed: 0, deleted: 0, tombstoned: 0, failed: 0 };

  for (const id of ids.slice(0, boundedLimit)) {
    const row = await dependencies.claim(id, dependencies.randomUuid(), staleBefore);
    if (!row) continue;
    result.processed += 1;
    try {
      if (row.storagePath) {
        try {
          await dependencies.removeExact(row.storagePath);
        } catch (error) {
          if (!verifiedNotFound(error)) throw error;
        }
      }
      const linked = row.lessonPlanId !== null || row.lessonPlanVersionId !== null;
      if (linked) {
        await dependencies.tombstone(row, now);
        result.tombstoned += 1;
      } else {
        await dependencies.deleteAbandoned(row.id, row.cleanupToken);
        result.deleted += 1;
      }
    } catch {
      result.failed += 1;
      await dependencies.markFailure(row.id, row.cleanupToken, "storage_delete_failed").catch(() => undefined);
      dependencies.logError(row.id, "storage_delete_failed");
    }
  }
  return result;
}

export interface SlideIntakeCleanupReconciler {
  close(): Promise<void>;
}

export function startSlideIntakeCleanupReconciler(options: {
  db?: SupabaseClient;
  intervalMs?: number;
  runOnce?: () => Promise<SlideIntakeCleanupResult>;
  logError?: (message: string) => void;
} = {}): SlideIntakeCleanupReconciler {
  if (!options.runOnce && (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)) {
    console.warn("[slide-intake-cleanup] disabled: Supabase service credentials are missing");
    return { close: async () => undefined };
  }
  const db = options.runOnce ? null : options.db ?? createServiceSupabase();
  const runOnce = options.runOnce ?? (() => reconcileExpiredSlideIntakes(db!));
  let active: Promise<unknown> | null = null;
  let closed = false;
  const tick = () => {
    if (closed || active) return;
    active = runOnce()
      .catch(() => (options.logError ?? console.error)("slide_intake_cleanup_tick_failed"))
      .finally(() => { active = null; });
  };
  tick();
  const timer = setInterval(tick, options.intervalMs ?? 60 * 60_000);
  timer.unref();
  return {
    async close() {
      closed = true;
      clearInterval(timer);
      await active;
    },
  };
}
