import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Thông báo toàn hệ thống. Admin Console soạn ở `/admin/announcements`, giáo
 * viên đọc qua chuông trên header. Cả hai chiều đi qua service client sau khi
 * route đã xác thực phiên, vì hai bảng chỉ mở cho service_role.
 */

export type AnnouncementLevel = "info" | "success" | "warning" | "critical";
export type AnnouncementStatus = "draft" | "published" | "archived";

export const ANNOUNCEMENT_LEVELS: readonly AnnouncementLevel[] = ["info", "success", "warning", "critical"];
export const ANNOUNCEMENT_STATUSES: readonly AnnouncementStatus[] = ["draft", "published", "archived"];

/** Số thông báo tối đa chuông tải về một lần. */
export const ANNOUNCEMENT_FEED_LIMIT = 20;

export type AdminAnnouncement = {
  id: string;
  title: string;
  body: string;
  level: AnnouncementLevel;
  linkUrl: string | null;
  linkLabel: string | null;
  pinned: boolean;
  status: AnnouncementStatus;
  publishAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Đã đăng, đã tới giờ và chưa hết hạn — tức là giáo viên đang thấy. */
  live: boolean;
};

export type AdminAnnouncementList = {
  items: AdminAnnouncement[];
  page: number;
  pageSize: number;
  total: number;
};

export type TeacherAnnouncement = {
  id: string;
  title: string;
  body: string;
  level: AnnouncementLevel;
  linkUrl: string | null;
  linkLabel: string | null;
  pinned: boolean;
  publishedAt: string;
  read: boolean;
};

export type TeacherAnnouncementFeed = {
  items: TeacherAnnouncement[];
  unreadCount: number;
};

export type AnnouncementInput = {
  title: string;
  body: string;
  level: AnnouncementLevel;
  linkUrl: string | null;
  linkLabel: string | null;
  pinned: boolean;
  status: AnnouncementStatus;
  publishAt: string | null;
  expiresAt: string | null;
};

export type AnnouncementPatch = Partial<AnnouncementInput>;

export class AnnouncementServiceError extends Error {
  constructor(readonly code: "invalid_input" | "not_found" | "database") {
    super(code);
    this.name = "AnnouncementServiceError";
  }
}

const COLUMNS =
  "id, title, body, level, link_url, link_label, pinned, status, publish_at, expires_at, created_at, updated_at";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type AnnouncementRow = {
  id: string;
  title: string;
  body: string;
  level: string;
  link_url: string | null;
  link_label: string | null;
  pinned: boolean;
  status: string;
  publish_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
};

function invalid(): never {
  throw new AnnouncementServiceError("invalid_input");
}

export function parseAnnouncementId(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) invalid();
  return (value as string).toLowerCase();
}

function parseText(value: unknown, min: number, max: number): string {
  if (typeof value !== "string") invalid();
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) invalid();
  return trimmed;
}

function parseOptionalText(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid();
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > max) invalid();
  return trimmed;
}

/**
 * Chỉ nhận đường dẫn nội bộ hoặc http(s). Chặn `javascript:` và bạn bè vì link
 * này được render thành thẻ <a> trong chuông của mọi giáo viên.
 */
function parseLinkUrl(value: unknown): string | null {
  const raw = parseOptionalText(value, 500);
  if (raw === null) return null;
  if (raw.startsWith("/")) {
    if (raw.startsWith("//")) invalid();
    return raw;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return invalid();
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") invalid();
  return parsed.toString();
}

function parseLevel(value: unknown): AnnouncementLevel {
  if (typeof value !== "string" || !ANNOUNCEMENT_LEVELS.includes(value as AnnouncementLevel)) invalid();
  return value as AnnouncementLevel;
}

function parseStatus(value: unknown): AnnouncementStatus {
  if (typeof value !== "string" || !ANNOUNCEMENT_STATUSES.includes(value as AnnouncementStatus)) invalid();
  return value as AnnouncementStatus;
}

function parseBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") invalid();
  return value;
}

function parseTimestamp(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") invalid();
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) invalid();
  return new Date(timestamp).toISOString();
}

/**
 * Bản đăng luôn phải có mốc bắt đầu; khi Admin không hẹn giờ thì mốc đó là ngay
 * bây giờ. Ràng buộc này khớp `platform_announcements_publish_at_check`.
 */
function resolveWindow(
  status: AnnouncementStatus,
  publishAt: string | null,
  expiresAt: string | null,
): { publishAt: string | null; expiresAt: string | null } {
  const resolvedPublishAt = status === "published" ? (publishAt ?? new Date().toISOString()) : publishAt;
  if (expiresAt !== null && resolvedPublishAt !== null && Date.parse(expiresAt) <= Date.parse(resolvedPublishAt)) invalid();
  return { publishAt: resolvedPublishAt, expiresAt };
}

export function parseAnnouncementInput(body: unknown): AnnouncementInput {
  if (!body || typeof body !== "object") invalid();
  const source = body as Record<string, unknown>;
  const linkUrl = parseLinkUrl(source.linkUrl);
  const linkLabel = parseOptionalText(source.linkLabel, 80);
  if (linkLabel !== null && linkUrl === null) invalid();
  const status = source.status === undefined ? "draft" : parseStatus(source.status);
  const window = resolveWindow(status, parseTimestamp(source.publishAt), parseTimestamp(source.expiresAt));
  return {
    title: parseText(source.title, 1, 160),
    body: parseText(source.body, 1, 4000),
    level: source.level === undefined ? "info" : parseLevel(source.level),
    linkUrl,
    linkLabel,
    pinned: source.pinned === undefined ? false : parseBoolean(source.pinned),
    status,
    publishAt: window.publishAt,
    expiresAt: window.expiresAt,
  };
}

export function parseAnnouncementPatch(body: unknown): AnnouncementPatch {
  if (!body || typeof body !== "object") invalid();
  const source = body as Record<string, unknown>;
  const patch: AnnouncementPatch = {};
  if (source.title !== undefined) patch.title = parseText(source.title, 1, 160);
  if (source.body !== undefined) patch.body = parseText(source.body, 1, 4000);
  if (source.level !== undefined) patch.level = parseLevel(source.level);
  if (source.pinned !== undefined) patch.pinned = parseBoolean(source.pinned);
  if (source.status !== undefined) patch.status = parseStatus(source.status);
  if (source.linkUrl !== undefined) patch.linkUrl = parseLinkUrl(source.linkUrl);
  if (source.linkLabel !== undefined) patch.linkLabel = parseOptionalText(source.linkLabel, 80);
  if (source.publishAt !== undefined) patch.publishAt = parseTimestamp(source.publishAt);
  if (source.expiresAt !== undefined) patch.expiresAt = parseTimestamp(source.expiresAt);
  if (Object.keys(patch).length === 0) invalid();
  return patch;
}

function isLive(row: Pick<AnnouncementRow, "status" | "publish_at" | "expires_at">, nowMs: number): boolean {
  if (row.status !== "published" || row.publish_at === null) return false;
  if (Date.parse(row.publish_at) > nowMs) return false;
  return row.expires_at === null || Date.parse(row.expires_at) > nowMs;
}

function toAdminAnnouncement(row: AnnouncementRow, nowMs: number): AdminAnnouncement {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    level: (ANNOUNCEMENT_LEVELS.includes(row.level as AnnouncementLevel) ? row.level : "info") as AnnouncementLevel,
    linkUrl: row.link_url,
    linkLabel: row.link_label,
    pinned: row.pinned,
    status: (ANNOUNCEMENT_STATUSES.includes(row.status as AnnouncementStatus) ? row.status : "draft") as AnnouncementStatus,
    publishAt: row.publish_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    live: isLive(row, nowMs),
  };
}

export async function listAdminAnnouncements(
  db: SupabaseClient,
  options: { page?: number; pageSize?: number; status?: AnnouncementStatus | "all" } = {},
): Promise<AdminAnnouncementList> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 20;
  if (!Number.isInteger(page) || page < 1 || page > 100_000 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) invalid();
  const status = options.status ?? "all";
  if (status !== "all") parseStatus(status);

  let query = db.from("platform_announcements").select(COLUMNS, { count: "exact" });
  if (status !== "all") query = query.eq("status", status);
  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw new AnnouncementServiceError("database");

  const nowMs = Date.now();
  return {
    items: ((data ?? []) as AnnouncementRow[]).map((row) => toAdminAnnouncement(row, nowMs)),
    page,
    pageSize,
    total: count ?? 0,
  };
}

export async function createAnnouncement(db: SupabaseClient, actorId: string, input: AnnouncementInput): Promise<AdminAnnouncement> {
  const { data, error } = await db
    .from("platform_announcements")
    .insert({
      title: input.title,
      body: input.body,
      level: input.level,
      link_url: input.linkUrl,
      link_label: input.linkLabel,
      pinned: input.pinned,
      status: input.status,
      publish_at: input.publishAt,
      expires_at: input.expiresAt,
      created_by: actorId,
      updated_by: actorId,
    })
    .select(COLUMNS)
    .single();
  if (error || !data) throw new AnnouncementServiceError("database");
  return toAdminAnnouncement(data as AnnouncementRow, Date.now());
}

export async function updateAnnouncement(
  db: SupabaseClient,
  id: string,
  actorId: string,
  patch: AnnouncementPatch,
): Promise<AdminAnnouncement> {
  const announcementId = parseAnnouncementId(id);
  const current = await db.from("platform_announcements").select(COLUMNS).eq("id", announcementId).maybeSingle();
  if (current.error) throw new AnnouncementServiceError("database");
  if (!current.data) throw new AnnouncementServiceError("not_found");
  const row = current.data as AnnouncementRow;

  const status = patch.status ?? (row.status as AnnouncementStatus);
  const window = resolveWindow(
    status,
    patch.publishAt !== undefined ? patch.publishAt : row.publish_at,
    patch.expiresAt !== undefined ? patch.expiresAt : row.expires_at,
  );
  const linkUrl = patch.linkUrl !== undefined ? patch.linkUrl : row.link_url;
  const linkLabel = patch.linkLabel !== undefined ? patch.linkLabel : row.link_label;
  if (linkLabel !== null && linkUrl === null) invalid();

  const { data, error } = await db
    .from("platform_announcements")
    .update({
      title: patch.title ?? row.title,
      body: patch.body ?? row.body,
      level: patch.level ?? row.level,
      link_url: linkUrl,
      link_label: linkLabel,
      pinned: patch.pinned ?? row.pinned,
      status,
      publish_at: window.publishAt,
      expires_at: window.expiresAt,
      updated_at: new Date().toISOString(),
      updated_by: actorId,
    })
    .eq("id", announcementId)
    .select(COLUMNS)
    .single();
  if (error || !data) throw new AnnouncementServiceError("database");
  return toAdminAnnouncement(data as AnnouncementRow, Date.now());
}

export async function deleteAnnouncement(db: SupabaseClient, id: string): Promise<{ id: string }> {
  const announcementId = parseAnnouncementId(id);
  const { data, error } = await db.from("platform_announcements").delete().eq("id", announcementId).select("id").maybeSingle();
  if (error) throw new AnnouncementServiceError("database");
  if (!data) throw new AnnouncementServiceError("not_found");
  return { id: announcementId };
}

/**
 * Danh sách chuông cho một giáo viên: các thông báo đã đăng, đã tới giờ, chưa
 * hết hạn — ghim lên đầu, mới nhất trước. Chưa đọc = chưa có hàng trong
 * `platform_announcement_reads`.
 */
export async function listTeacherAnnouncements(
  db: SupabaseClient,
  userId: string,
  options: { limit?: number } = {},
): Promise<TeacherAnnouncementFeed> {
  const limit = options.limit ?? ANNOUNCEMENT_FEED_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) invalid();
  const nowIso = new Date().toISOString();

  const { data, error } = await db
    .from("platform_announcements")
    .select("id, title, body, level, link_url, link_label, pinned, publish_at")
    .eq("status", "published")
    .lte("publish_at", nowIso)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order("pinned", { ascending: false })
    .order("publish_at", { ascending: false })
    .limit(limit);
  if (error) throw new AnnouncementServiceError("database");

  const rows = (data ?? []) as Array<{
    id: string;
    title: string;
    body: string;
    level: string;
    link_url: string | null;
    link_label: string | null;
    pinned: boolean;
    publish_at: string | null;
  }>;
  if (rows.length === 0) return { items: [], unreadCount: 0 };

  const reads = await db
    .from("platform_announcement_reads")
    .select("announcement_id")
    .eq("user_id", userId)
    .in("announcement_id", rows.map((row) => row.id));
  if (reads.error) throw new AnnouncementServiceError("database");
  const readIds = new Set(((reads.data ?? []) as Array<{ announcement_id: string }>).map((row) => row.announcement_id));

  const items = rows.map((row) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    level: (ANNOUNCEMENT_LEVELS.includes(row.level as AnnouncementLevel) ? row.level : "info") as AnnouncementLevel,
    linkUrl: row.link_url,
    linkLabel: row.link_label,
    pinned: row.pinned,
    publishedAt: row.publish_at ?? nowIso,
    read: readIds.has(row.id),
  }));
  return { items, unreadCount: items.filter((item) => !item.read).length };
}

/**
 * Đánh dấu đã đọc. Không truyền `ids` nghĩa là đọc hết những gì đang hiển thị,
 * đúng hành vi của nút "Đánh dấu đã đọc tất cả" trên chuông.
 */
export async function markAnnouncementsRead(
  db: SupabaseClient,
  userId: string,
  ids?: readonly string[],
): Promise<{ readCount: number }> {
  let targets: string[];
  if (ids === undefined) {
    const feed = await listTeacherAnnouncements(db, userId);
    targets = feed.items.filter((item) => !item.read).map((item) => item.id);
  } else {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > ANNOUNCEMENT_FEED_LIMIT) invalid();
    targets = ids.map((id) => parseAnnouncementId(id));
  }
  if (targets.length === 0) return { readCount: 0 };

  const { error } = await db
    .from("platform_announcement_reads")
    .upsert(
      targets.map((announcementId) => ({ announcement_id: announcementId, user_id: userId })),
      { onConflict: "announcement_id,user_id", ignoreDuplicates: true },
    );
  if (error) throw new AnnouncementServiceError("database");
  return { readCount: targets.length };
}
