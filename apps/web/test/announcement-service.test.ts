import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));

import {
  AnnouncementServiceError,
  createAnnouncement,
  deleteAnnouncement,
  listTeacherAnnouncements,
  markAnnouncementsRead,
  parseAnnouncementInput,
  parseAnnouncementPatch,
  updateAnnouncement,
} from "../lib/announcements/announcement-service.js";

const actorId = "11111111-1111-4111-8111-111111111111";
const announcementId = "22222222-2222-4222-8222-222222222222";
const otherId = "33333333-3333-4333-8333-333333333333";

const feedRow = {
  id: announcementId,
  title: "Bảo trì hệ thống",
  body: "Hệ thống sẽ bảo trì tối thứ Bảy.",
  level: "warning",
  link_url: "/settings",
  link_label: "Xem chi tiết",
  pinned: true,
  publish_at: "2026-09-01T00:00:00.000Z",
};

/** Chuỗi truy vấn của feed: select -> eq -> lte -> or -> order -> order -> limit. */
function createFeedDb(rows: unknown[], readRows: Array<{ announcement_id: string }>) {
  const upsert = vi.fn().mockResolvedValue({ error: null });
  const from = vi.fn((table: string) => {
    if (table === "platform_announcements") {
      return {
        select: () => ({
          eq: () => ({
            lte: () => ({
              or: () => ({
                order: () => ({
                  order: () => ({ limit: vi.fn().mockResolvedValue({ data: rows, error: null }) }),
                }),
              }),
            }),
          }),
        }),
      };
    }
    return {
      select: () => ({ eq: () => ({ in: vi.fn().mockResolvedValue({ data: readRows, error: null }) }) }),
      upsert,
    };
  });
  return { db: { from } as unknown as SupabaseClient, upsert };
}

describe("parseAnnouncementInput", () => {
  it("nhận thông báo hợp lệ và mặc định là bản nháp", () => {
    const input = parseAnnouncementInput({ title: "  Xin chào  ", body: " Nội dung " });
    expect(input).toMatchObject({ title: "Xin chào", body: "Nội dung", level: "info", status: "draft", pinned: false });
    expect(input.publishAt).toBeNull();
  });

  it("tự đặt mốc đăng khi bấm đăng mà không hẹn giờ", () => {
    const before = Date.now();
    const input = parseAnnouncementInput({ title: "A", body: "B", status: "published" });
    expect(input.publishAt).not.toBeNull();
    expect(Date.parse(input.publishAt!)).toBeGreaterThanOrEqual(before);
  });

  it("từ chối tiêu đề rỗng, nội dung quá dài và mức độ lạ", () => {
    expect(() => parseAnnouncementInput({ title: "   ", body: "B" })).toThrow(AnnouncementServiceError);
    expect(() => parseAnnouncementInput({ title: "A", body: "x".repeat(4001) })).toThrow(AnnouncementServiceError);
    expect(() => parseAnnouncementInput({ title: "A", body: "B", level: "panic" })).toThrow(AnnouncementServiceError);
  });

  it("chặn liên kết không phải http(s) hoặc đường dẫn nội bộ", () => {
    expect(() => parseAnnouncementInput({ title: "A", body: "B", linkUrl: "javascript:alert(1)" })).toThrow(AnnouncementServiceError);
    expect(() => parseAnnouncementInput({ title: "A", body: "B", linkUrl: "//evil.example" })).toThrow(AnnouncementServiceError);
    expect(parseAnnouncementInput({ title: "A", body: "B", linkUrl: "/lessons" }).linkUrl).toBe("/lessons");
    expect(parseAnnouncementInput({ title: "A", body: "B", linkUrl: "https://1giaovien.example/tin" }).linkUrl).toBe("https://1giaovien.example/tin");
  });

  it("không cho gắn chữ liên kết khi chưa có liên kết", () => {
    expect(() => parseAnnouncementInput({ title: "A", body: "B", linkLabel: "Bấm đây" })).toThrow(AnnouncementServiceError);
  });

  it("từ chối hạn ẩn sớm hơn mốc đăng", () => {
    expect(() => parseAnnouncementInput({
      title: "A",
      body: "B",
      status: "published",
      publishAt: "2026-09-10T00:00:00.000Z",
      expiresAt: "2026-09-01T00:00:00.000Z",
    })).toThrow(AnnouncementServiceError);
  });
});

describe("parseAnnouncementPatch", () => {
  it("chỉ giữ các trường được gửi lên", () => {
    expect(parseAnnouncementPatch({ status: "archived" })).toEqual({ status: "archived" });
  });

  it("từ chối patch rỗng", () => {
    expect(() => parseAnnouncementPatch({})).toThrow(AnnouncementServiceError);
  });
});

describe("listTeacherAnnouncements", () => {
  it("đánh dấu mục đã đọc và đếm số chưa đọc", async () => {
    const { db } = createFeedDb([feedRow, { ...feedRow, id: otherId, pinned: false }], [{ announcement_id: otherId }]);
    const feed = await listTeacherAnnouncements(db, actorId);
    expect(feed.items).toHaveLength(2);
    expect(feed.items[0]?.read).toBe(false);
    expect(feed.items[1]?.read).toBe(true);
    expect(feed.unreadCount).toBe(1);
  });

  it("trả về danh sách rỗng mà không cần hỏi bảng đã đọc", async () => {
    const { db } = createFeedDb([], []);
    await expect(listTeacherAnnouncements(db, actorId)).resolves.toEqual({ items: [], unreadCount: 0 });
  });
});

describe("markAnnouncementsRead", () => {
  it("ghi đúng những mục chưa đọc khi không truyền danh sách", async () => {
    const { db, upsert } = createFeedDb([feedRow, { ...feedRow, id: otherId }], [{ announcement_id: otherId }]);
    await expect(markAnnouncementsRead(db, actorId)).resolves.toEqual({ readCount: 1 });
    expect(upsert).toHaveBeenCalledWith(
      [{ announcement_id: announcementId, user_id: actorId }],
      { onConflict: "announcement_id,user_id", ignoreDuplicates: true },
    );
  });

  it("từ chối id không phải uuid", async () => {
    const { db } = createFeedDb([], []);
    await expect(markAnnouncementsRead(db, actorId, ["không-phải-uuid"])).rejects.toBeInstanceOf(AnnouncementServiceError);
  });
});

describe("ghi dữ liệu", () => {
  const row = {
    id: announcementId,
    title: "A",
    body: "B",
    level: "info",
    link_url: null,
    link_label: null,
    pinned: false,
    status: "published",
    publish_at: "2026-09-01T00:00:00.000Z",
    expires_at: null,
    created_at: "2026-09-01T00:00:00.000Z",
    updated_at: "2026-09-01T00:00:00.000Z",
  };

  it("createAnnouncement trả về DTO có cờ live", async () => {
    const insert = vi.fn(() => ({ select: () => ({ single: vi.fn().mockResolvedValue({ data: row, error: null }) }) }));
    const db = { from: () => ({ insert }) } as unknown as SupabaseClient;
    const created = await createAnnouncement(db, actorId, parseAnnouncementInput({ title: "A", body: "B", status: "published" }));
    expect(created.live).toBe(true);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ created_by: actorId, updated_by: actorId, status: "published" }));
  });

  it("updateAnnouncement giữ mốc đăng cũ khi chỉ đổi trạng thái", async () => {
    const update = vi.fn(() => ({ eq: () => ({ select: () => ({ single: vi.fn().mockResolvedValue({ data: { ...row, status: "archived" }, error: null }) }) }) }));
    const db = {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }) }) }),
        update,
      }),
    } as unknown as SupabaseClient;
    const updated = await updateAnnouncement(db, announcementId, actorId, { status: "archived" });
    expect(updated.status).toBe("archived");
    expect(updated.live).toBe(false);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ publish_at: row.publish_at, updated_by: actorId }));
  });

  it("deleteAnnouncement báo not_found khi không có hàng nào bị xoá", async () => {
    const db = {
      from: () => ({ delete: () => ({ eq: () => ({ select: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) }) }) }) }),
    } as unknown as SupabaseClient;
    await expect(deleteAnnouncement(db, announcementId)).rejects.toMatchObject({ code: "not_found" });
  });
});
