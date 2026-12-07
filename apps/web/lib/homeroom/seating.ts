import type { SupabaseClient } from "@supabase/supabase-js";
import { planSeating, resolveSeatingGrid, type SeatAssignment, type SeatablePlanStudent, type SeatingMode } from "@soanday/domain";
import { HomeroomNotFoundError } from "./errors.js";

/**
 * Seating chart service (docs/04 Screen 13). A layout is a versioned grid of
 * seats by class/term; a student occupies at most one seat per layout (DB
 * partial unique index). Move/swap go through the transactional RPCs
 * (homeroom_move_seat / homeroom_swap_seats) which null intermediate values so
 * the unique index is never transiently violated. Moving a seat never changes
 * a student's tổ.
 */

export interface SeatCell {
  id: string;
  row_no: number;
  col_no: number;
  seat_label: string | null;
  student_id: string | null;
  student_name: string | null;
  /** Để ảnh vẽ đúng giới tính và trùng với ảnh ở các màn khác. */
  gender: string | null;
  group_name: string | null;
  color_token: string | null;
}

export interface SeatingLayoutView {
  layoutId: string;
  name: string;
  rows: number;
  cols: number;
  seats: SeatCell[];
  unseated: Array<{ id: string; full_name: string; gender: string | null; color_token: string | null; group_name: string | null }>;
}

const DEFAULT_COLS = 6;
const MIN_ROWS = 6;

/**
 * Lưới mặc định phải đủ chỗ cho sĩ số thật: lớp Việt Nam thường 40–50 em,
 * lưới 6×6 cố định chỉ có 36 chỗ nên các em cuối danh sách không có chỗ ngồi.
 */
export function resolveDefaultGrid(activeStudentCount: number): { rows: number; cols: number } {
  const cols = DEFAULT_COLS;
  const rows = Math.max(MIN_ROWS, Math.ceil(Math.max(activeStudentCount, 0) / cols));
  return { rows, cols };
}

/** Returns the active layout, creating a default grid on first visit. */
export async function getActiveSeatingLayout(
  db: SupabaseClient,
  classId: string,
  term?: string | null,
): Promise<SeatingLayoutView> {
  const { data: cls, error: clsErr } = await db
    .from("homeroom_classes")
    .select("school_year")
    .eq("id", classId)
    .maybeSingle();
  if (clsErr) throw clsErr;
  if (!cls) throw new HomeroomNotFoundError("Không tìm thấy lớp");

  let { data: layout, error: layoutErr } = await db
    .from("homeroom_seating_layouts")
    .select("id, name")
    .eq("class_id", classId)
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (layoutErr) throw layoutErr;

  if (!layout) {
    const { count } = await db
      .from("homeroom_class_memberships")
      .select("student_id", { count: "exact", head: true })
      .eq("class_id", classId)
      .eq("status", "active");
    const grid = resolveDefaultGrid(count ?? 0);
    layout = await createLayout(db, classId, {
      rows: grid.rows,
      cols: grid.cols,
      name: "Sơ đồ mặc định",
      term: term ?? null,
      schoolYear: cls.school_year as string,
    });
  }

  return loadLayoutView(db, classId, layout.id as string, layout.name as string);
}

/** Deactivates existing layouts and creates a fresh empty grid. */
/**
 * `assignments` cho phép dựng lưới và xếp người trong **đúng một lệnh insert**.
 * Bản trước tạo lưới rỗng rồi gọi RPC `homeroom_move_seat` lần lượt cho từng
 * em — 38 lượt đi–về tuần tự tới Supabase cho một lớp bình thường, và đó là lý
 * do bấm "Tự xếp theo tổ" phải ngồi chờ.
 */
export async function createLayout(
  db: SupabaseClient,
  classId: string,
  opts: { rows: number; cols: number; name: string; term?: string | null; schoolYear?: string; assignments?: readonly SeatAssignment[] },
): Promise<{ id: string; name: string }> {
  let schoolYear = opts.schoolYear;
  if (!schoolYear) {
    const { data: cls } = await db.from("homeroom_classes").select("school_year").eq("id", classId).maybeSingle();
    schoolYear = (cls?.school_year as string) ?? "";
  }

  await db.from("homeroom_seating_layouts").update({ is_active: false }).eq("class_id", classId).eq("is_active", true);

  const { data: created, error: createErr } = await db
    .from("homeroom_seating_layouts")
    .insert({ class_id: classId, school_year: schoolYear, term: opts.term ?? null, name: opts.name, is_active: true })
    .select("id, name")
    .single();
  if (createErr) throw createErr;

  const studentAt = new Map<string, string>();
  for (const seat of opts.assignments ?? []) studentAt.set(`${seat.row}-${seat.col}`, seat.studentId);

  const seats: Array<{ layout_id: string; row_no: number; col_no: number; student_id: string | null }> = [];
  for (let r = 1; r <= opts.rows; r += 1) {
    for (let c = 1; c <= opts.cols; c += 1) {
      seats.push({ layout_id: created.id as string, row_no: r, col_no: c, student_id: studentAt.get(`${r}-${c}`) ?? null });
    }
  }
  const { error: seatErr } = await db.from("homeroom_seats").insert(seats);
  if (seatErr) throw seatErr;

  return { id: created.id as string, name: created.name as string };
}

async function loadLayoutView(db: SupabaseClient, classId: string, layoutId: string, name: string): Promise<SeatingLayoutView> {
  const { data: seats, error: seatsErr } = await db
    .from("homeroom_seats")
    .select("id, row_no, col_no, seat_label, student_id")
    .eq("layout_id", layoutId)
    .order("row_no")
    .order("col_no");
  if (seatsErr) throw seatsErr;

  const rows = seats && seats.length > 0 ? Math.max(...seats.map((s) => s.row_no as number)) : 0;
  const cols = seats && seats.length > 0 ? Math.max(...seats.map((s) => s.col_no as number)) : 0;

  // Names + group colors for every active member of the class.
  const { data: members } = await db
    .from("homeroom_class_memberships")
    .select("student_id, homeroom_students(id, full_name, gender)")
    .eq("class_id", classId)
    .eq("status", "active");

  const { data: groupRows } = await db
    .from("homeroom_group_memberships")
    .select("student_id, homeroom_groups!inner(name, color_token, class_id)")
    .is("ended_at", null)
    .eq("homeroom_groups.class_id", classId);

  const groupByStudent = new Map<string, { name: string | null; color_token: string | null }>();
  for (const g of groupRows ?? []) {
    const grp = (g as Record<string, unknown>).homeroom_groups as { name?: string; color_token?: string } | null;
    groupByStudent.set(g.student_id as string, { name: grp?.name ?? null, color_token: grp?.color_token ?? null });
  }

  const nameByStudent = new Map<string, string>();
  const genderByStudent = new Map<string, string | null>();
  for (const m of members ?? []) {
    const stu = (m as Record<string, unknown>).homeroom_students as { id?: string; full_name?: string; gender?: string | null } | null;
    if (stu?.id) {
      nameByStudent.set(stu.id, stu.full_name ?? "Học sinh");
      genderByStudent.set(stu.id, stu.gender ?? null);
    }
  }

  const seatCells: SeatCell[] = (seats ?? []).map((s) => {
    const sid = (s.student_id as string) ?? null;
    const grp = sid ? groupByStudent.get(sid) : undefined;
    return {
      id: s.id as string,
      row_no: s.row_no as number,
      col_no: s.col_no as number,
      seat_label: (s.seat_label as string) ?? null,
      student_id: sid,
      student_name: sid ? nameByStudent.get(sid) ?? "Học sinh" : null,
      gender: sid ? genderByStudent.get(sid) ?? null : null,
      group_name: grp?.name ?? null,
      color_token: grp?.color_token ?? null,
    };
  });

  const seatedIds = new Set(seatCells.filter((s) => s.student_id).map((s) => s.student_id as string));
  const unseated = [...nameByStudent.entries()]
    .filter(([id]) => !seatedIds.has(id))
    .map(([id, full_name]) => ({
      id,
      full_name,
      gender: genderByStudent.get(id) ?? null,
      color_token: groupByStudent.get(id)?.color_token ?? null,
      group_name: groupByStudent.get(id)?.name ?? null,
    }));

  return { layoutId, name, rows, cols, seats: seatCells, unseated };
}

/** Danh sách học sinh đang học kèm tổ, đủ để dựng kế hoạch xếp chỗ. */
export async function listSeatablePlanStudents(db: SupabaseClient, classId: string): Promise<SeatablePlanStudent[]> {
  const { data: members, error } = await db
    .from("homeroom_class_memberships")
    .select("student_id, homeroom_students(id, full_name)")
    .eq("class_id", classId)
    .eq("status", "active");
  if (error) throw error;

  const { data: groupRows } = await db
    .from("homeroom_group_memberships")
    .select("student_id, homeroom_groups!inner(name, class_id)")
    .is("ended_at", null)
    .eq("homeroom_groups.class_id", classId);
  const groupByStudent = new Map<string, string | null>();
  for (const row of groupRows ?? []) {
    const group = (row as Record<string, unknown>).homeroom_groups as { name?: string } | null;
    groupByStudent.set(row.student_id as string, group?.name ?? null);
  }

  const out: SeatablePlanStudent[] = [];
  for (const member of members ?? []) {
    const student = (member as Record<string, unknown>).homeroom_students as { id?: string; full_name?: string } | null;
    if (!student?.id) continue;
    out.push({
      id: student.id,
      fullName: student.full_name ?? "Học sinh",
      groupName: groupByStudent.get(student.id) ?? null,
    });
  }
  return out;
}

/**
 * Dựng lại sơ đồ và xếp hết học sinh trong một lượt.
 *
 * Lưới tự nới cho đủ sĩ số (xem `resolveSeatingGrid`), nên màn hình không còn
 * phải từ chối giáo viên bằng câu "lưới này không đủ chỗ".
 */
export async function rebuildSeatingLayout(
  db: SupabaseClient,
  classId: string,
  opts: { cols: number; rows?: number; mode: SeatingMode | "empty"; name?: string; term?: string | null },
): Promise<SeatingLayoutView> {
  const students = await listSeatablePlanStudents(db, classId);
  const grid = resolveSeatingGrid({ studentCount: students.length, cols: opts.cols, rows: opts.rows });
  const assignments =
    opts.mode === "empty" ? [] : planSeating({ students, rows: grid.rows, cols: grid.cols, mode: opts.mode });
  const created = await createLayout(db, classId, {
    rows: grid.rows,
    cols: grid.cols,
    name: opts.name || "Sơ đồ lớp",
    term: opts.term ?? null,
    assignments,
  });
  return loadLayoutView(db, classId, created.id, created.name);
}

export async function moveSeat(db: SupabaseClient, layoutId: string, studentId: string, row: number, col: number): Promise<void> {
  const { error } = await db.rpc("homeroom_move_seat", { p_layout_id: layoutId, p_student_id: studentId, p_row: row, p_col: col });
  if (error) throw error;
}

export async function swapSeats(db: SupabaseClient, layoutId: string, studentA: string, studentB: string): Promise<void> {
  const { error } = await db.rpc("homeroom_swap_seats", { p_layout_id: layoutId, p_student_a: studentA, p_student_b: studentB });
  if (error) throw error;
}

export async function clearSeat(db: SupabaseClient, layoutId: string, row: number, col: number): Promise<void> {
  const { error } = await db
    .from("homeroom_seats")
    .update({ student_id: null })
    .eq("layout_id", layoutId)
    .eq("row_no", row)
    .eq("col_no", col);
  if (error) throw error;
}
