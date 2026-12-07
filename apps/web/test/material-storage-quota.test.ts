import { describe, expect, it } from "vitest";

import {
  evaluateMaterialStorage,
  materialStorageLimitBytes,
  readMaterialStorageUsedBytes,
  toMaterialStorageQuota,
} from "../lib/materials/material-storage-quota.js";

const MB = 1024 * 1024;

describe("material storage limits per plan", () => {
  it.each([
    ["LITE", 0],
    ["STANDARD", 50 * MB],
    ["PRO", 200 * MB],
    ["TEAM", 150 * MB],
  ] as const)("gives %s a %d byte library", (plan, expected) => {
    expect(materialStorageLimitBytes(plan)).toBe(expected);
  });

  it("gives an account without an active subscription no storage at all", () => {
    expect(materialStorageLimitBytes(null)).toBe(0);
  });
});

describe("evaluateMaterialStorage", () => {
  it("refuses every upload on a plan that has no library", () => {
    const quota = toMaterialStorageQuota("LITE", 0);
    expect(evaluateMaterialStorage(quota, 1)).toEqual({ ok: false, reason: "plan_excluded" });
  });

  it("refuses an upload that would cross the limit", () => {
    const quota = toMaterialStorageQuota("PRO", 199 * MB);
    expect(evaluateMaterialStorage(quota, 2 * MB)).toEqual({ ok: false, reason: "quota_exceeded" });
  });

  it("allows an upload that exactly fills the remaining space", () => {
    const quota = toMaterialStorageQuota("TEAM", 149 * MB);
    expect(evaluateMaterialStorage(quota, 1 * MB)).toEqual({ ok: true });
  });

  it("never reports negative headroom once a library is already over its limit", () => {
    const quota = toMaterialStorageQuota("STANDARD", 80 * MB);
    expect(quota.remainingBytes).toBe(0);
    expect(evaluateMaterialStorage(quota, 1)).toEqual({ ok: false, reason: "quota_exceeded" });
  });
});

describe("readMaterialStorageUsedBytes", () => {
  function stubDb(rows: Array<{ size_bytes: number | string }>) {
    const calls: Record<string, unknown> = {};
    return {
      calls,
      from(table: string) {
        calls.table = table;
        return {
          select(columns: string) {
            calls.columns = columns;
            return {
              eq(column: string, value: string) {
                calls.column = column;
                calls.value = value;
                return Promise.resolve({ data: rows, error: null });
              },
            };
          },
        };
      },
    };
  }

  it("sums only the files the user uploaded", async () => {
    const db = stubDb([{ size_bytes: 1_000 }, { size_bytes: "2500" }]);
    await expect(readMaterialStorageUsedBytes(db as never, "user-1")).resolves.toBe(3_500);
    expect(db.calls).toMatchObject({ table: "source_documents", column: "uploaded_by_user_id", value: "user-1" });
  });

  it("treats an empty library as zero bytes", async () => {
    const db = stubDb([]);
    await expect(readMaterialStorageUsedBytes(db as never, "user-1")).resolves.toBe(0);
  });
});
