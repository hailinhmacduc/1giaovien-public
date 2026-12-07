import { afterEach, describe, expect, it, vi } from "vitest";
import { cacheAdminRead, invalidateAdminReads } from "../lib/admin/admin-read-cache.js";

afterEach(() => { invalidateAdminReads(); vi.useRealTimers(); });

describe("authorized Admin read cache", () => {
  it("deduplicates matching actor/filter reads while isolating actors and filters", async () => {
    let calls = 0;
    const read = async () => ++calls;
    expect(await Promise.all([cacheAdminRead("store", "actor-a", ["one"], read), cacheAdminRead("store", "actor-a", ["one"], read)])).toEqual([1, 1]);
    expect(await cacheAdminRead("store", "actor-b", ["one"], read)).toBe(2);
    expect(await cacheAdminRead("store", "actor-a", ["two"], read)).toBe(3);
  });

  it("expires old values and lets failed reads retry", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const read = async () => ++calls;
    expect(await cacheAdminRead("analytics", "actor-a", [], read)).toBe(1);
    vi.advanceTimersByTime(16_000);
    expect(await cacheAdminRead("analytics", "actor-a", [], read)).toBe(2);
    await expect(cacheAdminRead("analytics", "actor-a", ["failure"], async () => { throw new Error("retry"); })).rejects.toThrow("retry");
    expect(await cacheAdminRead("analytics", "actor-a", ["failure"], read)).toBe(3);
  });

  it("does not let an invalidated in-flight read repopulate a newer cache", async () => {
    let finish!: (value: number) => void;
    const stale = cacheAdminRead("store", "actor-a", [], () => new Promise<number>(resolve => { finish = resolve; }));
    await Promise.resolve();
    invalidateAdminReads("store");
    expect(await cacheAdminRead("store", "actor-a", [], async () => 2)).toBe(2);
    finish(1);
    expect(await stale).toBe(1);
    expect(await cacheAdminRead("store", "actor-a", [], async () => 3)).toBe(2);
  });

  it("bounds memory entries", async () => {
    for (let index = 0; index < 201; index++) await cacheAdminRead("store", "actor-a", [index], async () => index);
    expect(await cacheAdminRead("store", "actor-a", [0], async () => 999)).toBe(999);
  });
});
