import { createHash } from "node:crypto";
import type { StoreEventType } from "@soanday/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StoreError } from "./errors.js";
import type { StoreEventInput } from "./types.js";

export type StoreEventRequest = {
  userId: string;
  itemId: string;
  versionId: string | null;
  eventType: StoreEventType;
  idempotencyKey?: string | null;
};

export type StoreViewEvent = Pick<StoreEventRequest, "userId" | "itemId" | "versionId">;

export function createStoreEventInput(event: StoreEventRequest, now: Date = new Date()): StoreEventInput {
  if (event.eventType === "DOWNLOAD") validatedDownloadAction(event.idempotencyKey);
  const action = vietnamCalendarDate(now);
  const identifiers = event.eventType === "DOWNLOAD"
    ? [event.eventType, event.userId, event.itemId, event.versionId ?? "", action]
    : [event.eventType, event.userId, event.itemId, action];
  const dedupeKey = createHash("sha256")
    .update(identifiers.join("\u0000"), "utf8")
    .digest("hex");
  return {
    itemId: event.itemId,
    versionId: event.versionId,
    userId: event.userId,
    eventType: event.eventType,
    dedupeKey,
    metadata: {},
  };
}

export async function recordStoreEvent(
  serviceDb: SupabaseClient,
  event: StoreEventRequest | StoreEventInput,
  now: Date = new Date(),
): Promise<{ recorded: boolean }> {
  const input = isStoreEventInput(event) ? event : createStoreEventInput(event, now);
  const { error } = await serviceDb.from("store_events").insert({
    item_id: input.itemId,
    version_id: input.versionId,
    user_id: input.userId,
    event_type: input.eventType,
    dedupe_key: input.dedupeKey,
    metadata: {},
  });
  if (!error) return { recorded: true };
  if (error.code === "23505") return { recorded: false };
  throw error;
}

export async function recordStoreViewEvent(
  serviceDb: SupabaseClient,
  event: StoreViewEvent,
  now: Date = new Date(),
): Promise<{ recorded: boolean }> {
  return recordStoreEvent(serviceDb, { ...event, eventType: "VIEW" }, now);
}

function validatedDownloadAction(value: string | null | undefined): string {
  if (!value || !isUuid(value)) throw new StoreError("STORE_INVALID_INPUT");
  return value.toLowerCase();
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

function isStoreEventInput(event: StoreEventRequest | StoreEventInput): event is StoreEventInput {
  return "dedupeKey" in event;
}

function vietnamCalendarDate(date: Date): string {
  const values = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => values.find((value) => value.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
