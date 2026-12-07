import { NextResponse } from "next/server";
import { createServerSupabase } from "../supabase/server.js";
import { getWorkspaceSettings } from "../settings/settings-service.js";
import type { PreschoolPlan } from "./plans.js";
import type { PreschoolCalendarEvent } from "./events.js";

export async function preschoolAccess() {
  const db = await createServerSupabase();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user)
    return {
      response: NextResponse.json({ error: "unauthorized" }, { status: 401 }),
    };
  const workspace = await getWorkspaceSettings(db, user.id);
  const { data: profile, error } = await db
    .from("teacher_profiles")
    .select("onboarding_required")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw error;
  if (!workspace?.preschool_enabled || !profile || profile.onboarding_required)
    return {
      response: NextResponse.json(
        { error: "preschool_setup_required" },
        { status: 403 },
      ),
    };
  return { db, user };
}
export function planDto(row: Record<string, unknown>): PreschoolPlan {
  return {
    id: row.id as string,
    title: row.title as string,
    ageGroup: row.age_group as PreschoolPlan["ageGroup"],
    kind: row.kind as PreschoolPlan["kind"],
    content: row.content as PreschoolPlan["content"],
    scheduledDate: row.scheduled_date as string | null,
    scheduledTime:
      typeof row.scheduled_time === "string"
        ? row.scheduled_time.slice(0, 5)
        : null,
    revision: Number(row.revision),
    updatedAt: row.updated_at as string,
    archived: row.archived as boolean,
    generationStatus: (row.generation_status as PreschoolPlan["generationStatus"]) ?? "ready",
    generationSource: (row.generation_source as PreschoolPlan["generationSource"]) ?? null,
    generationError: typeof row.generation_error === "string" ? row.generation_error : null,
  };
}
export function eventDto(row: Record<string, unknown>): PreschoolCalendarEvent {
  const time = (value: unknown) => typeof value === "string" ? value.slice(0, 5) : null;
  return {
    id: row.id as string,
    title: row.title as string,
    ageGroup: row.age_group as PreschoolCalendarEvent["ageGroup"],
    type: row.event_type as PreschoolCalendarEvent["type"],
    eventDate: row.event_date as string,
    startTime: time(row.start_time),
    endTime: time(row.end_time),
    location: (row.location as string | null) ?? "",
    notes: (row.notes as string | null) ?? "",
    color: row.color as PreschoolCalendarEvent["color"],
    revision: Number(row.revision),
    updatedAt: row.updated_at as string,
  };
}
export async function boundedJson(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > 65536)
    throw new Error("too_large");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("invalid_json");
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 65536) {
        await reader.cancel();
        throw new Error("too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const buffer = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.length;
  }
  return JSON.parse(new TextDecoder().decode(buffer));
}
