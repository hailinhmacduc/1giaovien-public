import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  listZaloConnections,
  maskChatId,
  unlinkZaloConnection,
} from "../lib/admin/zalo-connections-service.js";

/** `chat_id` thật của Zalo là một chuỗi số dài; giá trị này mô phỏng đúng dạng đó. */
const FULL_CHAT_ID = "1234567890123456789";
const USER_ID = "11111111-1111-4111-8111-111111111111";

function rpcClient(handler: (name: string, args?: unknown) => { data: unknown; error: unknown }) {
  const rpc = vi.fn((name: string, args?: unknown) => Promise.resolve(handler(name, args)));
  return { db: { rpc } as unknown as SupabaseClient, rpc };
}

describe("maskChatId", () => {
  it("chỉ để lộ 8 ký tự đầu của một chat_id dài", () => {
    expect(maskChatId(FULL_CHAT_ID)).toBe("12345678…");
  });

  it("không bao giờ để lộ quá nửa chuỗi, kể cả với chat_id ngắn bất thường", () => {
    expect(maskChatId("123456")).toBe("123…");
    expect(maskChatId("1")).toBe("…");
    expect(maskChatId("")).toBe("…");
  });
});

describe("listZaloConnections", () => {
  it("che chat_id trước khi rời lớp dịch vụ", async () => {
    const { db, rpc } = rpcClient(() => ({
      data: [{
        owner_user_id: USER_ID,
        email: "teacher@example.test",
        chat_id: FULL_CHAT_ID,
        linked_at: "2026-09-09T02:00:00.000Z",
        digest_enabled: true,
        digest_send_at: "06:30:00",
        last_digest_sent_on: "2026-09-10",
      }],
      error: null,
    }));

    const connections = await listZaloConnections(db);

    expect(rpc).toHaveBeenCalledWith("admin_zalo_connections");
    expect(connections).toEqual([{
      ownerUserId: USER_ID,
      email: "teacher@example.test",
      chatIdMasked: "12345678…",
      linkedAt: "2026-09-09T02:00:00.000Z",
      digestEnabled: true,
      digestSendAt: "06:30",
      lastDigestSentOn: "2026-09-10",
    }]);
    // Khẳng định thẳng điều quan trọng nhất: chuỗi đầy đủ KHÔNG xuất hiện ở
    // bất kỳ đâu trong kết quả, kể cả một trường phụ nào đó bị bỏ quên.
    expect(JSON.stringify(connections)).not.toContain(FULL_CHAT_ID);
  });

  it("coi kết nối chưa có hàng tuỳ chọn là đang BẬT lúc 06:00", async () => {
    const { db } = rpcClient(() => ({
      data: [{
        owner_user_id: USER_ID,
        email: "teacher@example.test",
        chat_id: FULL_CHAT_ID,
        linked_at: "2026-09-09T02:00:00.000Z",
        digest_enabled: true,
        digest_send_at: "06:00:00",
        last_digest_sent_on: null,
      }],
      error: null,
    }));

    const connections = await listZaloConnections(db);

    expect(connections).toHaveLength(1);
    expect(connections[0]?.digestEnabled).toBe(true);
    expect(connections[0]?.digestSendAt).toBe("06:00");
    expect(connections[0]?.lastDigestSentOn).toBeNull();
  });

  it("ném lỗi của RPC thay vì trả danh sách rỗng", async () => {
    const { db } = rpcClient(() => ({ data: null, error: new Error("permission denied") }));

    await expect(listZaloConnections(db)).rejects.toThrow("permission denied");
  });
});

describe("unlinkZaloConnection", () => {
  it("trả true khi RPC báo đã xoá một hàng", async () => {
    const { db, rpc } = rpcClient(() => ({ data: 1, error: null }));

    await expect(unlinkZaloConnection(db, USER_ID)).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith("admin_unlink_zalo", { p_user_id: USER_ID });
  });

  it("trả false khi RPC báo xoá 0 hàng", async () => {
    const { db } = rpcClient(() => ({ data: 0, error: null }));

    await expect(unlinkZaloConnection(db, USER_ID)).resolves.toBe(false);
  });
});
