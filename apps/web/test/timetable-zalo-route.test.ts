import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createServerSupabase: vi.fn() }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));

import { GET as statusGet } from "../app/api/timetable/zalo/status/route.js";
import { POST as linkCodePost } from "../app/api/timetable/zalo/link-code/route.js";
import { DELETE as linkDelete } from "../app/api/timetable/zalo/link/route.js";
import { PATCH as prefsPatch } from "../app/api/timetable/zalo/prefs/route.js";
import { POST as testSendPost } from "../app/api/timetable/zalo/test-send/route.js";

const USER = "user-1";
const CHAT_ID = "a1b2c3d4";

type Row = Record<string, unknown>;

/**
 * Một Supabase giả đủ thật để LUẬT chạy được, chứ không phải một bộ đếm lời
 * gọi: "tái dùng mã còn hạn" và "xoá liên kết nhưng giữ tuỳ chọn" chỉ có ý
 * nghĩa khi có trạng thái thật để đọc lại sau khi ghi.
 */
function fakeDb(tables: Record<string, Row[]>, userId: string | null) {
  const from = (table: string) => {
    const rows = tables[table] ?? (tables[table] = []);
    let mode: "select" | "insert" | "upsert" | "delete" = "select";
    let payload: Row | null = null;
    let headCount = false;
    let limit: number | null = null;
    let order: { column: string; ascending: boolean } | null = null;
    const filters: ((row: Row) => boolean)[] = [];

    const matching = (): Row[] => rows.filter((row) => filters.every((predicate) => predicate(row)));

    const resolve = (): { data: unknown; error: null; count?: number } => {
      if (mode === "insert" && payload) {
        rows.push({ ...payload });
        return { data: [{ ...payload }], error: null };
      }
      if (mode === "upsert" && payload) {
        const existing = rows.find((row) => row.owner_user_id === payload?.owner_user_id);
        if (existing) {
          Object.assign(existing, payload);
          return { data: [{ ...existing }], error: null };
        }
        // Mặc định của migration 0140 cho hàng mới.
        const created = { zalo_digest_enabled: true, digest_send_at: "06:00:00", ...payload };
        rows.push(created);
        return { data: [{ ...created }], error: null };
      }
      if (mode === "delete") {
        for (const row of matching()) rows.splice(rows.indexOf(row), 1);
        return { data: null, error: null };
      }
      const found = matching();
      if (headCount) return { data: null, error: null, count: found.length };
      const sorted = order
        ? [...found].sort((a, b) => {
            const left = String(a[order?.column ?? ""] ?? "");
            const right = String(b[order?.column ?? ""] ?? "");
            return (order?.ascending ? 1 : -1) * left.localeCompare(right);
          })
        : found;
      return { data: limit === null ? sorted : sorted.slice(0, limit), error: null };
    };

    const first = (): Row | null => {
      const result = resolve();
      const list = Array.isArray(result.data) ? (result.data as Row[]) : [];
      return list[0] ?? null;
    };

    const chain = {
      select(_columns?: string, options?: { head?: boolean }) {
        if (options?.head) headCount = true;
        return chain;
      },
      insert(next: Row) { mode = "insert"; payload = next; return chain; },
      upsert(next: Row) { mode = "upsert"; payload = next; return chain; },
      delete() { mode = "delete"; return chain; },
      eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return chain; },
      is(column: string, value: unknown) {
        filters.push((row) => (row[column] ?? null) === value);
        return chain;
      },
      order(column: string, options?: { ascending?: boolean }) {
        order = { column, ascending: options?.ascending !== false };
        return chain;
      },
      limit(value: number) { limit = value; return chain; },
      maybeSingle: async () => ({ data: first(), error: null }),
      single: async () => {
        const row = first();
        return row
          ? { data: row, error: null }
          : { data: null, error: { code: "PGRST116", message: "no rows" } };
      },
      then(resolveFn: (value: unknown) => unknown) { return Promise.resolve(resolve()).then(resolveFn); },
    };
    return chain;
  };

  return {
    auth: { getUser: async () => ({ data: { user: userId === null ? null : { id: userId } }, error: null }) },
    from,
  };
}

let tables: Record<string, Row[]>;

/** Truy cập có kiểm dưới noUncheckedIndexedAccess: một bảng chưa gieo tự gọi tên nó ra. */
function table(name: string): Row[] {
  const rows = tables[name];
  if (!rows) throw new Error(`bảng ${name} chưa được gieo`);
  return rows;
}

function signIn(userId: string | null): void {
  mocks.createServerSupabase.mockResolvedValue(fakeDb(tables, userId));
}

function request(method: string, body?: unknown): Request {
  return new Request("http://localhost/api/timetable/zalo", {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
}

const originalToken = process.env.ZALO_BOT_TOKEN;

beforeEach(() => {
  vi.clearAllMocks();
  tables = {
    timetable_zalo_links: [],
    timetable_zalo_link_codes: [],
    timetable_notification_prefs: [],
  };
  signIn(USER);
});

afterEach(() => {
  if (originalToken === undefined) delete process.env.ZALO_BOT_TOKEN;
  else process.env.ZALO_BOT_TOKEN = originalToken;
});

describe("mọi route Zalo khi chưa đăng nhập", () => {
  it("trả 401 chứ không lộ gì của người khác", async () => {
    signIn(null);
    const responses = await Promise.all([
      statusGet(),
      linkCodePost(),
      linkDelete(),
      prefsPatch(request("PATCH", { digestSendAt: "07:00" })),
      testSendPost(),
    ]);
    for (const response of responses) expect(response.status).toBe(401);
  });
});

describe("POST /api/timetable/zalo/link-code", () => {
  it("tái dùng mã đang còn hạn thay vì đổi mã mỗi lần bấm", async () => {
    const first = await (await linkCodePost()).json();
    const second = await (await linkCodePost()).json();

    expect(first.code).toMatch(/^TKB-[A-Z2-9]{6}$/);
    expect(second.code).toBe(first.code);
    expect(tables.timetable_zalo_link_codes).toHaveLength(1);
  });

  it("sinh mã mới khi mã cũ đã hết hạn", async () => {
    const first = await (await linkCodePost()).json();
    const stored = table("timetable_zalo_link_codes")[0];
    if (!stored) throw new Error("mã đầu tiên không được ghi");
    stored.expires_at = new Date(Date.now() - 60_000).toISOString();

    const second = await (await linkCodePost()).json();
    expect(second.code).not.toBe(first.code);
    expect(tables.timetable_zalo_link_codes).toHaveLength(2);
  });

  it("GET /status hiện lại đúng mã đang chờ, không sinh thêm mã nào", async () => {
    const issued = await (await linkCodePost()).json();
    const status = await (await statusGet()).json();

    expect(status).toMatchObject({ linked: false, pendingCode: issued.code });
    expect(status.botName).toBeTruthy();
    // Địa chỉ mở bot do MÁY CHỦ cấp, không ghi cứng trong hộp thoại: đổi bot
    // thì chỉ đổi biến môi trường, không phải sửa mã nguồn rồi deploy lại.
    expect(status.botChatUrl).toMatch(/^https:\/\/zalo\.me\//);
    expect(tables.timetable_zalo_link_codes).toHaveLength(1);
  });
});

describe("PATCH /api/timetable/zalo/prefs", () => {
  it.each(["25:00", "6:0", "07:60", "sáng sớm", ""])(
    "từ chối giờ nhận sai dạng %j bằng 400, không đẩy xuống Postgres",
    async (value) => {
      const response = await prefsPatch(request("PATCH", { digestSendAt: value }));
      expect(response.status).toBe(400);
      expect(tables.timetable_notification_prefs).toHaveLength(0);
    },
  );

  it("lưu giờ nhận hợp lệ và trả về trạng thái sau khi lưu", async () => {
    const response = await prefsPatch(request("PATCH", { digestSendAt: "05:30", digestEnabled: false }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ digestEnabled: false, digestSendAt: "05:30" });
    expect(table("timetable_notification_prefs")[0]).toMatchObject({
      owner_user_id: USER, digest_send_at: "05:30", zalo_digest_enabled: false,
    });
  });
});

describe("DELETE /api/timetable/zalo/link", () => {
  // Giờ nhận là lựa chọn cá nhân đã cân nhắc; ngắt kết nối là chuyện của kênh
  // gửi. Nối lại mà thấy giờ quay về 06:00 là một mất mát khó hiểu.
  it("xoá liên kết nhưng giữ nguyên tuỳ chọn nhận tin", async () => {
    tables.timetable_zalo_links = [{ owner_user_id: USER, chat_id: CHAT_ID }];
    tables.timetable_notification_prefs = [
      { owner_user_id: USER, zalo_digest_enabled: true, digest_send_at: "05:30:00" },
    ];

    const response = await linkDelete();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(tables.timetable_zalo_links).toHaveLength(0);
    expect(tables.timetable_notification_prefs).toHaveLength(1);
    expect(table("timetable_notification_prefs")[0]).toMatchObject({ digest_send_at: "05:30:00" });
  });
});

describe("POST /api/timetable/zalo/test-send", () => {
  it("nói rõ chưa kết nối thay vì im lặng", async () => {
    const response = await testSendPost();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ sent: false, reason: "chua_ket_noi" });
  });

  // Thiếu cấu hình máy chủ là chuyện của quản trị, không phải lỗi của giáo
  // viên — và một 500 thì không nói được điều đó.
  it("nói rõ máy chủ chưa cấu hình ZALO_BOT_TOKEN, không ném 500", async () => {
    tables.timetable_zalo_links = [{ owner_user_id: USER, chat_id: CHAT_ID }];
    delete process.env.ZALO_BOT_TOKEN;

    const response = await testSendPost();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ sent: false, reason: "chua_cau_hinh" });
  });
});
