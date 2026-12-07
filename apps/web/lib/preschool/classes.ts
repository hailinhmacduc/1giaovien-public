import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AGE_GROUPS, type AgeGroup } from "./workspace.js";

const ageGroupValues = AGE_GROUPS.map((item) => item.code) as [AgeGroup, ...AgeGroup[]];

export const preschoolAttendanceStatuses = [
  "present",
  "excused_absent",
  "unexcused_absent",
  "late",
] as const;
export type PreschoolAttendanceStatus = (typeof preschoolAttendanceStatuses)[number];

export const preschoolGenderValues = ["male", "female", "other"] as const;
export type PreschoolGender = (typeof preschoolGenderValues)[number];

export interface PreschoolClassListItem {
  id: string;
  name: string;
  ageGroup: AgeGroup;
  schoolYear: string;
  room: string | null;
  status: "active" | "archived";
  childCount: number;
}

export interface PreschoolClassDetail extends PreschoolClassListItem {
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PreschoolChild {
  id: string;
  classId: string;
  fullName: string;
  birthDate: string | null;
  gender: PreschoolGender | null;
  guardianName: string | null;
  guardianPhone: string | null;
  allergyNotes: string | null;
  observationNotes: string | null;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
}

export interface PreschoolAttendanceRecord {
  childId: string;
  status: PreschoolAttendanceStatus;
  note: string | null;
}

export interface PreschoolAttendanceDay {
  date: string;
  records: PreschoolAttendanceRecord[];
}

export class PreschoolClassValidationError extends Error {
  constructor(public readonly issues: unknown) {
    super("Preschool class input is invalid");
    this.name = "PreschoolClassValidationError";
  }
}

export class PreschoolClassNotFoundError extends Error {
  constructor(message = "Preschool class resource not found") {
    super(message);
    this.name = "PreschoolClassNotFoundError";
  }
}

const classSchema = z.object({
  name: z.string().trim().min(1).max(120),
  ageGroup: z.enum(ageGroupValues),
  schoolYear: z.string().trim().min(4).max(20),
  room: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

const childSchema = z.object({
  fullName: z.string().trim().min(1).max(160),
  birthDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  gender: z.enum(preschoolGenderValues).nullable().optional(),
  guardianName: z.string().trim().max(160).nullable().optional(),
  guardianPhone: z.string().trim().max(40).nullable().optional(),
  allergyNotes: z.string().trim().max(1000).nullable().optional(),
  observationNotes: z.string().trim().max(2000).nullable().optional(),
  status: z.enum(["active", "archived"]).optional(),
});

const attendanceRecordSchema = z.object({
  childId: z.string().uuid().or(z.string().min(1).max(80)),
  status: z.enum(preschoolAttendanceStatuses),
  note: z.string().trim().max(500).nullable().optional(),
});

export type PreschoolClassInput = z.infer<typeof classSchema>;
export type PreschoolChildInput = z.infer<typeof childSchema>;

function normalizeNullable(value: string | null | undefined): string | null {
  const normalized = typeof value === "string" ? value.trim() : "";
  return normalized ? normalized : null;
}

function parseWith<T>(schema: z.ZodType<T>, input: unknown, name: string): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new PreschoolClassValidationError({ name, issues: result.error.flatten() });
  return result.data;
}

export function parsePreschoolClassInput(input: unknown): PreschoolClassInput {
  const parsed = parseWith(classSchema, input, "class");
  return {
    ...parsed,
    room: normalizeNullable(parsed.room),
    notes: normalizeNullable(parsed.notes),
  };
}

export function parsePreschoolChildInput(input: unknown): PreschoolChildInput {
  const parsed = parseWith(childSchema, input, "child");
  return {
    ...parsed,
    birthDate: normalizeNullable(parsed.birthDate),
    gender: parsed.gender ?? null,
    guardianName: normalizeNullable(parsed.guardianName),
    guardianPhone: normalizeNullable(parsed.guardianPhone),
    allergyNotes: normalizeNullable(parsed.allergyNotes),
    observationNotes: normalizeNullable(parsed.observationNotes),
    status: parsed.status ?? "active",
  };
}

export function parsePreschoolChildUpdateInput(input: unknown): PreschoolChildInput {
  const parsed = parseWith(childSchema, input, "child");
  return {
    ...parsed,
    birthDate: normalizeNullable(parsed.birthDate),
    gender: parsed.gender ?? null,
    guardianName: normalizeNullable(parsed.guardianName),
    guardianPhone: normalizeNullable(parsed.guardianPhone),
    allergyNotes: normalizeNullable(parsed.allergyNotes),
    observationNotes: normalizeNullable(parsed.observationNotes),
  };
}

export function parsePreschoolAttendanceRecords(input: unknown): PreschoolAttendanceRecord[] {
  const parsed = parseWith(z.array(attendanceRecordSchema).max(500), input, "attendance");
  if (new Set(parsed.map((record) => record.childId)).size !== parsed.length) {
    throw new PreschoolClassValidationError({ name: "attendance", issues: "duplicate_child" });
  }
  return parsed.map((record) => ({
    childId: record.childId,
    status: record.status,
    note: normalizeNullable(record.note),
  }));
}

function extractCount(value: unknown): number {
  if (Array.isArray(value) && value[0] && typeof value[0] === "object") {
    return Number((value[0] as { count?: number }).count ?? 0);
  }
  return 0;
}

function classDto(row: Record<string, unknown>): PreschoolClassListItem {
  return {
    id: String(row.id),
    name: String(row.name),
    ageGroup: row.age_group as AgeGroup,
    schoolYear: String(row.school_year),
    room: (row.room as string | null) ?? null,
    status: row.status as PreschoolClassListItem["status"],
    childCount: extractCount(row.preschool_children),
  };
}

function childDto(row: Record<string, unknown>): PreschoolChild {
  return {
    id: String(row.id),
    classId: String(row.class_id),
    fullName: String(row.full_name),
    birthDate: (row.birth_date as string | null) ?? null,
    gender: (row.gender as PreschoolGender | null) ?? null,
    guardianName: (row.guardian_name as string | null) ?? null,
    guardianPhone: (row.guardian_phone as string | null) ?? null,
    allergyNotes: (row.allergy_notes as string | null) ?? null,
    observationNotes: (row.observation_notes as string | null) ?? null,
    status: row.status as PreschoolChild["status"],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function listPreschoolClasses(db: SupabaseClient): Promise<PreschoolClassListItem[]> {
  const { data, error } = await db
    .from("preschool_classes")
    .select("id,name,age_group,school_year,room,status,preschool_children(count)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row) => classDto(row as Record<string, unknown>));
}

export async function getPreschoolClass(db: SupabaseClient, classId: string): Promise<PreschoolClassDetail> {
  const { data, error } = await db
    .from("preschool_classes")
    .select("id,name,age_group,school_year,room,status,notes,created_at,updated_at,preschool_children(count)")
    .eq("id", classId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new PreschoolClassNotFoundError();
  const base = classDto(data as Record<string, unknown>);
  return {
    ...base,
    notes: (data.notes as string | null) ?? null,
    createdAt: String(data.created_at),
    updatedAt: String(data.updated_at),
  };
}

export async function createPreschoolClass(db: SupabaseClient, userId: string, input: unknown): Promise<string> {
  const parsed = parsePreschoolClassInput(input);
  const { data, error } = await db
    .from("preschool_classes")
    .insert({
      user_id: userId,
      name: parsed.name,
      age_group: parsed.ageGroup,
      school_year: parsed.schoolYear,
      room: parsed.room,
      notes: parsed.notes,
    })
    .select("id")
    .single();
  if (error) throw error;
  return String(data.id);
}

export async function updatePreschoolClass(db: SupabaseClient, classId: string, input: unknown): Promise<void> {
  const parsed = parsePreschoolClassInput(input);
  const { data, error } = await db
    .from("preschool_classes")
    .update({
      name: parsed.name,
      age_group: parsed.ageGroup,
      school_year: parsed.schoolYear,
      room: parsed.room,
      notes: parsed.notes,
    })
    .eq("id", classId)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new PreschoolClassNotFoundError();
}

export async function archivePreschoolClass(db: SupabaseClient, classId: string): Promise<void> {
  const { data, error } = await db
    .from("preschool_classes")
    .update({ status: "archived", archived_at: new Date().toISOString() })
    .eq("id", classId)
    .eq("status", "active")
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new PreschoolClassNotFoundError();
}

export async function listPreschoolChildren(db: SupabaseClient, classId: string): Promise<PreschoolChild[]> {
  const { data, error } = await db
    .from("preschool_children")
    .select("id,class_id,full_name,birth_date,gender,guardian_name,guardian_phone,allergy_notes,observation_notes,status,created_at,updated_at")
    .eq("class_id", classId)
    .order("status", { ascending: true })
    .order("full_name", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => childDto(row as Record<string, unknown>));
}

export async function createPreschoolChild(db: SupabaseClient, userId: string, classId: string, input: unknown): Promise<string> {
  const parsed = parsePreschoolChildInput(input);
  const { data, error } = await db
    .from("preschool_children")
    .insert({
      user_id: userId,
      class_id: classId,
      full_name: parsed.fullName,
      birth_date: parsed.birthDate,
      gender: parsed.gender,
      guardian_name: parsed.guardianName,
      guardian_phone: parsed.guardianPhone,
      allergy_notes: parsed.allergyNotes,
      observation_notes: parsed.observationNotes,
      status: parsed.status,
    })
    .select("id")
    .single();
  if (error) throw error;
  return String(data.id);
}

export async function updatePreschoolChild(db: SupabaseClient, classId: string, childId: string, input: unknown): Promise<void> {
  const parsed = parsePreschoolChildUpdateInput(input);
  const { data, error } = await db
    .from("preschool_children")
    .update({
      full_name: parsed.fullName,
      birth_date: parsed.birthDate,
      gender: parsed.gender,
      guardian_name: parsed.guardianName,
      guardian_phone: parsed.guardianPhone,
      allergy_notes: parsed.allergyNotes,
      observation_notes: parsed.observationNotes,
      ...(parsed.status ? { status: parsed.status } : {}),
    })
    .eq("id", childId)
    .eq("class_id", classId)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new PreschoolClassNotFoundError("Không tìm thấy trẻ trong lớp");
}

export async function getPreschoolAttendance(db: SupabaseClient, classId: string, date: string): Promise<PreschoolAttendanceDay> {
  const { data, error } = await db
    .from("preschool_attendance")
    .select("child_id,status,note")
    .eq("class_id", classId)
    .eq("attendance_date", date);
  if (error) throw error;
  return {
    date,
    records: (data ?? []).map((row) => ({
      childId: String(row.child_id),
      status: row.status as PreschoolAttendanceStatus,
      note: (row.note as string | null) ?? null,
    })),
  };
}

export async function savePreschoolAttendance(
  db: SupabaseClient,
  userId: string,
  classId: string,
  date: string,
  records: unknown,
): Promise<void> {
  const parsed = parsePreschoolAttendanceRecords(records);
  if (!parsed.length) return;
  const childIds = [...new Set(parsed.map((record) => record.childId))];
  const { data: children, error: childError } = await db
    .from("preschool_children")
    .select("id")
    .eq("class_id", classId)
    .eq("status", "active")
    .in("id", childIds);
  if (childError) throw childError;
  if ((children ?? []).length !== childIds.length) {
    throw new PreschoolClassValidationError({ name: "attendance", issues: "child_not_in_class" });
  }
  const { error } = await db.from("preschool_attendance").upsert(
    parsed.map((record) => ({
      user_id: userId,
      class_id: classId,
      child_id: record.childId,
      attendance_date: date,
      status: record.status,
      note: record.note,
    })),
    { onConflict: "class_id,child_id,attendance_date" },
  );
  if (error) throw error;
}
