import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  ACCOUNT_DELETION_GRACE_DAYS,
  purgeAccountNow,
  requestAccountDeletion,
  restoreAccount,
} from "../lib/admin/admin-account-deletion.js";

const AUTH_USER = {
  id: "user-1",
  email: "teacher@example.test",
  created_at: "2026-08-01T00:00:00.000Z",
  last_sign_in_at: null,
  email_confirmed_at: "2026-08-01T00:00:00.000Z",
  banned_until: null,
};

/**
 * Chỉ dựng đúng phần Supabase mà hai hàm này chạm tới: bảng hàng chờ, và những
 * bảng mà việc đọc lại tài khoản cần sau khi đổi.
 */
function harness(queued: unknown = null, rpcResults: Record<string, { data?: unknown; error?: unknown }> = {}) {
  const inserts: Array<{ table: string; value: unknown }> = [];
  const deletedFrom: string[] = [];
  const removedPaths: Array<{ bucket: string; paths: string[] }> = [];
  const updateUserById = vi.fn(async () => ({ data: { user: AUTH_USER }, error: null }));
  const rpc = vi.fn(async (name: string) => {
    const result = rpcResults[name];
    if (result) return { data: result.data ?? null, error: result.error ?? null };
    return { data: name === "admin_account_storage_objects" ? [] : null, error: null };
  });

  const table = (name: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      maybeSingle: async () => ({ data: name === "account_deletion_requests" ? queued : null, error: null }),
      insert: async (value: unknown) => {
        inserts.push({ table: name, value });
        return { data: value, error: null };
      },
      delete: () => ({
        eq: async () => {
          deletedFrom.push(name);
          return { data: null, error: null };
        },
      }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return chain;
  };

  return {
    inserts,
    deletedFrom,
    removedPaths,
    updateUserById,
    rpc,
    client: {
      auth: {
        admin: {
          updateUserById,
          getUserById: vi.fn(async () => ({ data: { user: AUTH_USER }, error: null })),
        },
      },
      from: table,
      rpc,
      storage: {
        from: (bucket: string) => ({
          remove: async (paths: string[]) => {
            removedPaths.push({ bucket, paths });
            return { data: null, error: null };
          },
        }),
      },
    },
  };
}

describe("admin account deletion queue", () => {
  it("khóa tài khoản và xếp hàng chờ đúng 7 ngày", async () => {
    const test = harness();

    await requestAccountDeletion(test.client as never, "admin-1", "user-1");

    expect(test.updateUserById).toHaveBeenCalledWith("user-1", { ban_duration: "876000h" });
    const queued = test.inserts[0] as { table: string; value: { user_id: string; purge_after: string } };
    expect(queued.table).toBe("account_deletion_requests");
    expect(queued.value.user_id).toBe("user-1");
    const days = (Date.parse(queued.value.purge_after) - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(ACCOUNT_DELETION_GRACE_DAYS);
  });

  it("không cho admin tự xếp hàng chờ chính mình", async () => {
    const test = harness();

    await expect(requestAccountDeletion(test.client as never, "admin-1", "admin-1"))
      .rejects.toMatchObject({ code: "self_delete" });
    expect(test.updateUserById).not.toHaveBeenCalled();
  });

  it("gỡ khóa khi khôi phục", async () => {
    const test = harness({ user_id: "user-1" });

    await restoreAccount(test.client as never, "user-1");

    expect(test.deletedFrom).toContain("account_deletion_requests");
    expect(test.updateUserById).toHaveBeenCalledWith("user-1", { ban_duration: "none" });
  });

  it("báo not_found khi khôi phục tài khoản không nằm trong hàng chờ", async () => {
    const test = harness(null);

    await expect(restoreAccount(test.client as never, "user-1")).rejects.toMatchObject({ code: "not_found" });
    expect(test.updateUserById).not.toHaveBeenCalled();
  });
});

describe("xóa ngay không chờ hết ân hạn", () => {
  it("xóa file rồi mới gọi admin_purge_account", async () => {
    const test = harness(
      { user_id: "user-1" },
      {
        admin_account_storage_objects: {
          data: [
            { bucket_id: "materials", storage_path: "user-1/a.pdf" },
            { bucket_id: "materials", storage_path: "user-1/b.pdf" },
          ],
        },
      },
    );

    await purgeAccountNow(test.client as never, "admin-1", "user-1");

    expect(test.removedPaths).toEqual([{ bucket: "materials", paths: ["user-1/a.pdf", "user-1/b.pdf"] }]);
    const calls = test.rpc.mock.calls.map(([name]) => name);
    expect(calls).toEqual(["admin_account_storage_objects", "admin_purge_account"]);
  });

  it("chỉ xóa được tài khoản đã nằm trong hàng chờ", async () => {
    const test = harness(null);

    await expect(purgeAccountNow(test.client as never, "admin-1", "user-1"))
      .rejects.toMatchObject({ code: "not_found" });
    expect(test.rpc).not.toHaveBeenCalled();
  });

  it("không cho admin tự xóa chính mình", async () => {
    const test = harness({ user_id: "admin-1" });

    await expect(purgeAccountNow(test.client as never, "admin-1", "admin-1"))
      .rejects.toMatchObject({ code: "self_delete" });
    expect(test.rpc).not.toHaveBeenCalled();
  });

  it("đổi lỗi bảo vệ quản trị gốc thành mã mà route trả lời được", async () => {
    const test = harness(
      { user_id: "user-1" },
      { admin_purge_account: { error: { message: "admin_purge_root_admin_protected" } } },
    );

    await expect(purgeAccountNow(test.client as never, "admin-1", "user-1"))
      .rejects.toMatchObject({ code: "primary_admin_protected" });
  });
});
