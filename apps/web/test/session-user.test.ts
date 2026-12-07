import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, type Session, type SupabaseClient, type User } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { getSessionUser } from "../lib/auth/session-user.js";

const user = { id: "teacher-1" } as User;
type GetUserResult = { data: { user: User | null }; error: Error | null };

function client(results: GetUserResult[], session: Session | null = null) {
  const getUser = vi.fn();
  for (const result of results) getUser.mockResolvedValueOnce(result);
  const getSession = vi.fn().mockResolvedValue({ data: { session }, error: null });
  return { db: { auth: { getUser, getSession } } as unknown as SupabaseClient, getUser, getSession };
}
const ok = (u: User | null): GetUserResult => ({ data: { user: u }, error: null });
const failed = (error: Error): GetUserResult => ({ data: { user: null }, error });
const storedSession = (expiresInSeconds: number): Session =>
  ({ user, expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds }) as Session;

describe("getSessionUser", () => {
  it("returns the user without a second Auth call when the first read succeeds", async () => {
    const { db, getUser } = client([ok(user)]);
    expect(await getSessionUser(db, [0])).toBe(user);
    expect(getUser).toHaveBeenCalledTimes(1);
  });

  it("retries a transient Auth outage instead of treating it as signed out", async () => {
    // A 504 from Auth used to redirect a signed-in teacher to /login.
    const { db, getUser } = client([failed(new AuthRetryableFetchError("gateway timeout", 504)), ok(user)]);
    expect(await getSessionUser(db, [0])).toBe(user);
    expect(getUser).toHaveBeenCalledTimes(2);
  });

  it("retries with backoff through a longer Auth outage", async () => {
    const outage = failed(new AuthRetryableFetchError("gateway timeout", 504));
    const { db, getUser } = client([outage, outage, ok(user)]);
    expect(await getSessionUser(db, [0, 0])).toBe(user);
    expect(getUser).toHaveBeenCalledTimes(3);
  });

  it("trusts an unexpired stored session when Auth stays unreachable", async () => {
    const outage = failed(new AuthRetryableFetchError("gateway timeout", 504));
    const { db, getUser } = client([outage, outage], storedSession(3600));
    expect(await getSessionUser(db, [0])).toBe(user);
    expect(getUser).toHaveBeenCalledTimes(2);
  });

  it("gives up when Auth stays down and the stored session is missing or expired", async () => {
    const outage = failed(new AuthRetryableFetchError("gateway timeout", 504));
    for (const session of [null, storedSession(-60)]) {
      const { db, getUser } = client([outage, outage], session);
      expect(await getSessionUser(db, [0])).toBeNull();
      expect(getUser).toHaveBeenCalledTimes(2);
    }
  });

  it("does not retry a real session error", async () => {
    for (const error of [new AuthSessionMissingError(), new AuthApiError("invalid JWT", 401, "bad_jwt")]) {
      const { db, getUser } = client([failed(error)]);
      expect(await getSessionUser(db, [0])).toBeNull();
      expect(getUser).toHaveBeenCalledTimes(1);
    }
  });
});
