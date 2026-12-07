import { describe, expect, it } from "vitest";
import { hasActiveFeedToken } from "../lib/timetable/feed-token.js";

/** Matches the exact chain `hasActiveFeedToken` calls: .select(..., {count, head}).eq().is(). */
function fakeDb(count: number | null, error: { message: string } | null = null) {
  const capturedFilters: Record<string, unknown> = {};
  return {
    from: (_table: string) => ({
      select: (_columns: string, _opts: { count: string; head: boolean }) => ({
        eq: (column: string, value: unknown) => {
          capturedFilters[column] = value;
          return {
            is: (column2: string, value2: unknown) => {
              capturedFilters[column2] = value2;
              return Promise.resolve({ count, error, data: null });
            },
          };
        },
      }),
    }),
    capturedFilters,
  };
}

describe("hasActiveFeedToken", () => {
  it("reports true when at least one active row exists, without reading the token value", async () => {
    const harness = fakeDb(1);
    expect(await hasActiveFeedToken(harness as never, "user-1")).toBe(true);
    expect(harness.capturedFilters).toEqual({ owner_user_id: "user-1", revoked_at: null });
  });

  it("reports false when there is no active row", async () => {
    expect(await hasActiveFeedToken(fakeDb(0) as never, "user-1")).toBe(false);
  });

  it("reports false rather than throwing when the count comes back null", async () => {
    expect(await hasActiveFeedToken(fakeDb(null) as never, "user-1")).toBe(false);
  });

  it("propagates a database error instead of silently reporting false", async () => {
    await expect(hasActiveFeedToken(fakeDb(null, { message: "boom" }) as never, "user-1")).rejects.toMatchObject({ message: "boom" });
  });
});
