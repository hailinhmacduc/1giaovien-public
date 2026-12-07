import { describe, expect, it, vi } from "vitest";
import { purgeDueAccounts } from "../src/account-purge-reconciler.js";

function harness(
  due: Array<{ user_id: string }>,
  objects: Array<{ bucket_id: string; storage_path: string }>,
) {
  const calls: string[] = [];
  const removed: Array<{ bucket: string; paths: string[] }> = [];
  type RpcResult = { data: unknown; error: { message: string } | null };
  const rpc = vi.fn(async (name: string): Promise<RpcResult> => {
    calls.push(name);
    if (name === "admin_account_storage_objects") return { data: objects, error: null };
    return { data: null, error: null };
  });
  return {
    calls,
    removed,
    rpc,
    client: {
      rpc,
      from: () => ({
        select: () => ({ lte: () => ({ limit: async () => ({ data: due, error: null }) }) }),
      }),
      storage: {
        from: (bucket: string) => ({
          remove: async (paths: string[]) => {
            removed.push({ bucket, paths });
            return { data: null, error: null };
          },
        }),
      },
    },
  };
}

describe("account purge reconciler", () => {
  it("xóa file storage trước khi xóa hàng database", async () => {
    const test = harness([{ user_id: "user-1" }], [{ bucket_id: "materials", storage_path: "org/a.pdf" }]);

    const purged = await purgeDueAccounts(test.client as never);

    expect(purged).toBe(1);
    expect(test.removed).toEqual([{ bucket: "materials", paths: ["org/a.pdf"] }]);
    // Đường dẫn file chỉ tồn tại chừng nào hàng database còn: đảo thứ tự là bỏ
    // rác vĩnh viễn trên đĩa.
    expect(test.calls).toEqual(["admin_account_storage_objects", "admin_purge_account"]);
  });

  it("một tài khoản lỗi không chặn tài khoản còn lại", async () => {
    const test = harness([{ user_id: "user-1" }, { user_id: "user-2" }], []);
    test.rpc.mockImplementationOnce(async () => ({ data: null, error: { message: "boom" } }));

    const purged = await purgeDueAccounts(test.client as never);

    expect(purged).toBe(1);
  });

  it("gom đường dẫn theo từng bucket", async () => {
    const test = harness([{ user_id: "user-1" }], [
      { bucket_id: "materials", storage_path: "org/a.pdf" },
      { bucket_id: "materials", storage_path: "org/b.pdf" },
      { bucket_id: "derivatives", storage_path: "org/c.docx" },
    ]);

    await purgeDueAccounts(test.client as never);

    expect(test.removed).toEqual([
      { bucket: "materials", paths: ["org/a.pdf", "org/b.pdf"] },
      { bucket: "derivatives", paths: ["org/c.docx"] },
    ]);
  });
});
