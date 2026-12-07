import { afterEach, describe, expect, it, vi } from "vitest";
import { runPreschoolZaloDigest, runZaloDigest, startZaloDigestReconciler } from "../src/zalo-digest-reconciler.js";
import * as reconciler from "../src/zalo-digest-reconciler.js";

/** 23:30 UTC ngày 08 = 06:30 sáng Thứ Tư 09/09 ở Việt Nam. */
const NOW = new Date("2026-09-08T23:30:00.000Z");

type Row = Record<string, unknown>;

interface Fixture {
  prefs?: Row[];
  links?: Row[];
  terms?: Row[];
  periods?: Row[];
  entries?: Row[];
  overrides?: Row[];
  workspaces?: Row[];
  preschoolEvents?: Row[];
  preschoolPlans?: Row[];
  sendFails?: boolean;
}

const PERIOD: Row = {
  id: "p1", position: 1, label: "Tiết 1", start_time: "07:00:00", end_time: "07:45:00",
};

const ENTRY: Row = {
  id: "e1", term_id: "term-1", day_of_week: 4, period_id: "p1", kind: "lesson",
  title: "Hoá", subject_id: null, subject_label: "Hoá học", class_label: "8A1",
  room: "204", note: null, effective_from: "2026-09-01", effective_to: "2026-12-31",
};

function pref(overrides: Row = {}): Row {
  return {
    owner_user_id: "user-1",
    zalo_digest_enabled: true,
    digest_send_at: "06:00:00",
    last_digest_sent_on: null,
    ...overrides,
  };
}

function harness(fixture: Fixture) {
  const marks: Array<{ ownerUserId: string; patch: Row }> = [];
  const sent: Array<{ chatId: string; text: string }> = [];

  const dataFor = (table: string): Row[] => {
    switch (table) {
      case "timetable_notification_prefs": return fixture.prefs ?? [];
      case "timetable_zalo_links": return fixture.links ?? [{ chat_id: "chat-1" }];
      case "timetable_terms": return fixture.terms ?? [{ id: "term-1" }];
      case "timetable_periods": return fixture.periods ?? [PERIOD];
      case "timetable_entries": return fixture.entries ?? [ENTRY];
      case "timetable_overrides": return fixture.overrides ?? [];
      case "teacher_workspace_settings": return fixture.workspaces ?? [{ preschool_enabled: true }];
      case "preschool_calendar_events": return fixture.preschoolEvents ?? [];
      case "preschool_plans": return fixture.preschoolPlans ?? [];
      default: throw new Error(`unexpected table ${table}`);
    }
  };

  // Trình dựng truy vấn giả: mọi bộ lọc là no-op, dữ liệu đã được nạp sẵn cho
  // đúng từng bảng. Nhờ vậy test khẳng định LUẬT trong mã nguồn, chứ không
  // khẳng định lại hành vi của PostgREST.
  const builder = (table: string): Record<string, unknown> => {
    const rows = dataFor(table);
    const self: Record<string, unknown> = {
      select: () => self, eq: () => self, lte: () => self, gte: () => self,
      is: () => self, in: () => self, or: () => self, order: () => self,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) =>
        resolve({ data: rows, error: null }),
    };
    return self;
  };

  const db = {
    from(table: string) {
      const query = builder(table);
      if (table === "timetable_notification_prefs") {
        return {
          ...query,
          update: (patch: Row) => ({
            eq: async (_column: string, ownerUserId: string) => {
              marks.push({ ownerUserId, patch });
              return { error: null };
            },
          }),
        };
      }
      return query;
    },
  };

  const bot = {
    sendMessage: async (chatId: string, text: string) => {
      if (fixture.sendFails) throw new Error("zalo_bot_http_error: sendMessage → 500");
      sent.push({ chatId, text });
    },
  };

  return { db, bot, marks, sent };
}

const run = (test: ReturnType<typeof harness>) =>
  runZaloDigest(test.db as never, test.bot, { now: NOW, delayMs: 0 });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("runZaloDigest", () => {
  it("đúng giờ và có tiết thì gửi một tin rồi đặt last_digest_sent_on", async () => {
    const test = harness({ prefs: [pref()] });

    await run(test);

    expect(test.sent).toHaveLength(1);
    expect(test.sent[0]!.chatId).toBe("chat-1");
    expect(test.sent[0]!.text).toBe(
      "📢 Lịch dạy hôm nay — Thứ Tư, 09/09/2026\n\n✅ Tiết 1 · 07:00–07:45\nHoá · Lớp 8A1 · P.204\n---------\nTổng: 1 tiết",
    );
    expect(test.marks).toEqual([
      { ownerUserId: "user-1", patch: expect.objectContaining({ last_digest_sent_on: "2026-09-09" }) },
    ]);
  });

  it("Chủ Nhật có lịch (dạy thêm, họp) thì vẫn gửi bản tin", async () => {
    const test = harness({
      prefs: [pref()],
      entries: [{ ...ENTRY, day_of_week: 8, title: "Dạy thêm" }],
    });

    // 23:30 UTC Thứ Bảy 12/09 = 06:30 sáng Chủ Nhật 13/09 ở Việt Nam.
    await runZaloDigest(test.db as never, test.bot, { now: new Date("2026-09-12T23:30:00.000Z"), delayMs: 0 });

    expect(test.sent).toHaveLength(1);
    expect(test.sent[0]!.text).toContain("Chủ Nhật, 13/09/2026");
    expect(test.sent[0]!.text).toContain("Dạy thêm");
  });

  it("tiết đôi là một dòng trải hai tiết, và dòng Tổng đếm theo tiết", async () => {
    const test = harness({
      prefs: [pref()],
      periods: [PERIOD, { id: "p2", position: 2, label: "Tiết 2", start_time: "07:50:00", end_time: "08:35:00" }],
      entries: [{ ...ENTRY, period_span: 2 }],
    });

    await run(test);

    expect(test.sent[0]!.text).toBe(
      "📢 Lịch dạy hôm nay — Thứ Tư, 09/09/2026\n\n✅ Tiết 1–2 · 07:00–08:35\nHoá · Lớp 8A1 · P.204\n---------\nTổng: 2 tiết",
    );
  });

  it("ngày trống thì không gửi gì, nhưng vẫn đánh dấu đã xử lý", async () => {
    // Đánh dấu là bắt buộc: nếu không, vòng lặp sẽ dựng lại cả tuần lịch của
    // giáo viên đó mỗi phút suốt cả ngày Chủ Nhật.
    const test = harness({ prefs: [pref()], entries: [] });

    await run(test);

    expect(test.sent).toEqual([]);
    expect(test.marks).toEqual([
      { ownerUserId: "user-1", patch: expect.objectContaining({ last_digest_sent_on: "2026-09-09" }) },
    ]);
  });

  it("chưa tới giờ đã đặt thì không gửi", async () => {
    const test = harness({ prefs: [pref({ digest_send_at: "07:00:00" })] });

    await run(test);

    expect(test.sent).toEqual([]);
    expect(test.marks).toEqual([]);
  });

  it("hôm nay đã gửi rồi thì không gửi lại", async () => {
    const test = harness({ prefs: [pref({ last_digest_sent_on: "2026-09-09" })] });

    await run(test);

    expect(test.sent).toEqual([]);
    expect(test.marks).toEqual([]);
  });

  it("tắt nhận tin thì không gửi", async () => {
    const test = harness({ prefs: [pref({ zalo_digest_enabled: false })] });

    await run(test);

    expect(test.sent).toEqual([]);
    expect(test.marks).toEqual([]);
  });

  it("chưa kết nối Zalo thì bỏ qua và không đánh dấu", async () => {
    const test = harness({ prefs: [pref()], links: [] });

    await run(test);

    expect(test.sent).toEqual([]);
    expect(test.marks).toEqual([]);
  });

  it("gửi lỗi trong vòng 2 giờ thì KHÔNG đánh dấu, để lượt sau thử lại", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const test = harness({ prefs: [pref({ digest_send_at: "06:00:00" })], sendFails: true });

    await run(test);

    expect(test.marks).toEqual([]);
  });

  it("gửi lỗi quá 2 giờ thì đánh dấu và bỏ qua hẳn", async () => {
    // Một "bản tin sáng" đến lúc 6 giờ chiều còn tệ hơn là không đến.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const test = harness({ prefs: [pref({ digest_send_at: "04:00:00" })], sendFails: true });

    await run(test);

    expect(test.marks).toEqual([
      { ownerUserId: "user-1", patch: expect.objectContaining({ last_digest_sent_on: "2026-09-09" }) },
    ]);
  });

  it("một giáo viên lỗi không chặn những người còn lại", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const test = harness({ prefs: [pref({ owner_user_id: "user-1" }), pref({ owner_user_id: "user-2" })] });
    const original = test.bot.sendMessage;
    let first = true;
    test.bot.sendMessage = async (chatId: string, text: string) => {
      if (first) { first = false; throw new Error("boom"); }
      await original(chatId, text);
    };

    await run(test);

    expect(test.sent).toHaveLength(1);
    expect(test.marks).toEqual([
      { ownerUserId: "user-2", patch: expect.objectContaining({ last_digest_sent_on: "2026-09-09" }) },
    ]);
  });
});

describe("bản tin Zalo Mầm non", () => {
  it("có vòng gửi riêng để không thay đổi lịch dạy phổ thông", () => {
    expect(typeof (reconciler as Record<string, unknown>).runPreschoolZaloDigest).toBe("function");
  });
  it("gửi sự kiện và giáo án trong ngày mà không có tiết học", async () => {
    const test = harness({
      prefs: [pref({ preschool_zalo_digest_enabled: true, preschool_digest_send_at: "06:00:00", last_preschool_digest_sent_on: null })],
      preschoolEvents: [{ title: "Sinh nhật bé Na", event_type: "birthday", start_time: "15:00:00", end_time: "15:30:00", location: "Tại lớp" }],
      preschoolPlans: [{ title: "Bé khám phá lá cây", kind: "activity", scheduled_time: "09:00:00" }],
    });

    await runPreschoolZaloDigest(test.db as never, test.bot, { now: NOW, delayMs: 0 });

    expect(test.sent[0]!.text).toContain("🌈 Lịch Mầm non hôm nay");
    expect(test.sent[0]!.text).toContain("📘 09:00 · Bé khám phá lá cây");
    expect(test.sent[0]!.text).toContain("🎈 15:00–15:30 · Sinh nhật bé Na");
    expect(test.sent[0]!.text).not.toContain("Tiết");
    expect(test.marks).toEqual([{ ownerUserId: "user-1", patch: expect.objectContaining({ last_preschool_digest_sent_on: "2026-09-09" }) }]);
  });
});

describe("startZaloDigestReconciler", () => {
  it("tự tắt và ghi cảnh báo khi thiếu ZALO_BOT_TOKEN", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("ZALO_BOT_TOKEN", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");

    const reconciler = startZaloDigestReconciler();
    await reconciler.close();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("ZALO_BOT_TOKEN"));
  });

  it("tự tắt khi ZALO_BOT_TOKEN sai định dạng, và KHÔNG in giá trị token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("ZALO_BOT_TOKEN", "test-only-fixture");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");

    const reconciler = startZaloDigestReconciler();
    await reconciler.close();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("sai định dạng"));
    for (const call of warn.mock.calls) {
      expect(String(call[0])).not.toContain("test-only-fixture");
    }
  });

  it("tự tắt khi thiếu thông tin Supabase", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("ZALO_BOT_TOKEN", "123456:secret");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    const reconciler = startZaloDigestReconciler();
    await reconciler.close();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Supabase"));
  });
});
