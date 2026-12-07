// Local/dev demo seed for the Sổ chủ nhiệm module. Creates a demo teacher and a
// fully-populated class (6A1) so every screen renders like the mockups. NEVER
// run against production. Idempotent-ish: it deletes and recreates the demo
// class each run (by name) but reuses the demo auth user.
//
// Run: node packages/db/scripts/seed-homeroom-demo.mjs
//   (loads repo-root .env for local Supabase URL + service role key + DATABASE_URL)
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { assertLocalPostgresTarget, assertResolvedLocalPostgresTarget } from "./local-target-safety.mjs";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DB_URL = process.env.DATABASE_URL;
if (!SUPABASE_URL || !SERVICE_KEY || !DB_URL) { console.error("missing env (SUPABASE URL / SERVICE ROLE / DATABASE_URL)"); process.exit(1); }
assertLocalPostgresTarget(DB_URL);
const authOrigin = new URL(SUPABASE_URL);
if (!["http:", "https:"].includes(authOrigin.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(authOrigin.hostname)) {
  throw new Error("Demo seed requires a local Supabase origin");
}

const DEMO_EMAIL = "demo-gvcn@1giaovien.test";
const DEMO_PASSWORD = process.env.LOCAL_DEMO_PASSWORD;
if (!DEMO_PASSWORD || DEMO_PASSWORD.length < 12) throw new Error("Provide LOCAL_DEMO_PASSWORD (at least 12 characters) for the local seed");
const TEACHER_NAME = "Giáo viên mẫu";

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const db = new pg.Client({ connectionString: DB_URL });
assertResolvedLocalPostgresTarget(db.connectionParameters);
await db.connect();

// ---- 1. Demo teacher (reuse if present) ----
let userId;
{
  const { data: list } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  const existing = list?.users?.find((u) => u.email === DEMO_EMAIL);
  if (existing) userId = existing.id;
  else {
    const { data, error } = await admin.auth.admin.createUser({ email: DEMO_EMAIL, password: DEMO_PASSWORD, email_confirm: true });
    if (error) throw error;
    userId = data.user.id;
  }
}
console.log("demo teacher:", DEMO_EMAIL, userId);

// ---- 2. Org + membership + profile ----
let orgId = (await db.query("select organization_id from organization_members where user_id=$1 limit 1", [userId])).rows[0]?.organization_id;
if (!orgId) {
  orgId = (await db.query("insert into organizations (name) values ($1) returning id", ["Trường THCS Demo"])).rows[0].id;
  await db.query("insert into organization_members (organization_id, user_id, role) values ($1,$2,'owner') on conflict do nothing", [orgId, userId]);
}
await db.query(
  "insert into teacher_profiles (user_id, full_name, school) values ($1,$2,$3) on conflict (user_id) do update set full_name=excluded.full_name, school=excluded.school",
  [userId, TEACHER_NAME, "Trường THCS Demo"],
);

// ---- 3. Fresh demo class ----
await db.query("delete from homeroom_classes where organization_id=$1 and name=$2", [orgId, "6A1"]);
const classId = (await db.query(
  "insert into homeroom_classes (organization_id, name, grade_level, education_level, school_year, room, homeroom_teacher_id, status) values ($1,'6A1','6','LOWER_SECONDARY','2026-2027','A2.05',$2,'active') returning id",
  [orgId, userId],
)).rows[0].id;

// ---- 4. Groups ----
const groupIds = {};
for (let i = 1; i <= 4; i++) {
  const gid = (await db.query("insert into homeroom_groups (class_id, name, color_token, sort_order) values ($1,$2,$3,$4) returning id", [classId, `Tổ ${i}`, ["brand","teal","amber","violet"][i-1], i-1])).rows[0].id;
  groupIds[i] = gid;
}

// ---- 5. Students (42) ----
const HO = ["Nguyễn","Trần","Lê","Phạm","Hoàng","Vũ","Đặng","Bùi","Đỗ","Hồ","Ngô","Dương","Lý","Phan","Võ"];
const DEM = ["Văn","Thị","Hữu","Đức","Minh","Gia","Bảo","Ngọc","Quang","Thanh","Hải","Anh"];
const TEN = ["An","Bình","Châu","Dũng","Giang","Hà","Hùng","Khang","Linh","Mai","Nam","Phong","Quân","Sơn","Trang","Uyên","Vy","Yến","Khánh","Lan","Long","Ngân","Phúc","Quỳnh"];
function pick(arr, i) { return arr[i % arr.length]; }
const students = [];
for (let i = 0; i < 42; i++) {
  const name = `${pick(HO,i*7+1)} ${pick(DEM,i*3+2)} ${pick(TEN,i*5+3)}`;
  const gender = i % 2 === 0 ? "male" : "female";
  const code = `MS${String(i + 1).padStart(3, "0")}`;
  const sid = (await db.query(
    "insert into homeroom_students (organization_id, student_code, full_name, gender, date_of_birth) values ($1,$2,$3,$4,$5) returning id",
    [orgId, code, name, gender, `2014-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`],
  )).rows[0].id;
  await db.query("insert into homeroom_class_memberships (class_id, student_id) values ($1,$2)", [classId, sid]);
  const g = (i % 4) + 1;
  await db.query("insert into homeroom_group_memberships (group_id, student_id, created_by) values ($1,$2,$3)", [groupIds[g], sid, userId]);
  // one guardian each
  await db.query(
    "insert into homeroom_guardians (organization_id, student_id, full_name, relationship, phone, is_primary) values ($1,$2,$3,$4,$5,true)",
    [orgId, sid, `PH ${name.split(" ").slice(-1)[0]}`, gender === "male" ? "Bố" : "Mẹ", null],
  );
  students.push({ id: sid, name, code, group: g });
}

// class roles
await db.query("insert into homeroom_role_assignments (class_id, student_id, role_code, created_by) values ($1,$2,'lop_truong',$3)", [classId, students[0].id, userId]);
await db.query("insert into homeroom_role_assignments (class_id, student_id, role_code, created_by) values ($1,$2,'lop_pho_hoc_tap',$3)", [classId, students[1].id, userId]);
for (let g = 1; g <= 4; g++) {
  const leader = students.find((s) => s.group === g);
  await db.query("insert into homeroom_role_assignments (class_id, student_id, role_code, created_by) values ($1,$2,'to_truong',$3)", [classId, leader.id, userId]);
}

// ---- 6. Attendance (last 5 school days) ----
const today = new Date();
for (let d = 4; d >= 0; d--) {
  const day = new Date(today); day.setDate(today.getDate() - d);
  const dateIso = day.toISOString().slice(0, 10);
  const sid = (await db.query("insert into homeroom_attendance_sessions (class_id, attendance_date, session_code, status, saved_by, saved_at) values ($1,$2,'day','saved',$3, now()) returning id", [classId, dateIso, userId])).rows[0].id;
  for (let i = 0; i < students.length; i++) {
    let status = "present"; let late = null;
    const roll = (i + d * 7) % 40;
    if (roll === 0) status = "unexcused_absent";
    else if (roll === 1) status = "excused_absent";
    else if (roll === 2) { status = "late"; late = 5 + (i % 10); }
    await db.query("insert into homeroom_attendance_records (session_id, student_id, status, late_minutes, updated_by) values ($1,$2,$3,$4,$5)", [sid, students[i].id, status, late, userId]);
  }
}

// ---- 7. Gradebook (Toán) ----
const gradebookId = (await db.query(
  "insert into homeroom_gradebooks (class_id, subject_id, school_year, term, engine, assessment_mode, assessment_policy_version, created_by) values ($1,'11111111-1111-1111-1111-111111111111','2026-2027','HK1','SECONDARY_NUMERIC','NUMERIC','VN-MOET-TT27-TT22-2026-08',$2) returning id",
  [classId, userId],
)).rows[0].id;
const cols = [
  ["TX1", "regular", 10, 1, "REGULAR", 1, "ORAL"],
  ["TX2", "regular", 10, 1, "REGULAR", 2, "WRITTEN"],
  ["GK", "midterm", 10, 2, "MIDTERM", null, null],
  ["CK", "final", 10, 3, "FINAL", null, null],
];
const colIds = [];
for (let i = 0; i < cols.length; i++) {
  const cid = (await db.query("insert into homeroom_grade_columns (gradebook_id, name, assessment_type, max_score, weight, sort_order, kind, sequence_no, source_type) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id", [gradebookId, cols[i][0], cols[i][1], cols[i][2], cols[i][3], i, cols[i][4], cols[i][5], cols[i][6]])).rows[0].id;
  colIds.push(cid);
}
for (let i = 0; i < students.length; i++) {
  for (let c = 0; c < colIds.length; c++) {
    const base = 5 + ((i * 3 + c * 2) % 5) + Math.round(((i % 3) - 1) * 0.5 * 10) / 10;
    const score = Math.max(2, Math.min(10, base));
    await db.query("insert into homeroom_grade_entries (grade_column_id, student_id, score, updated_by) values ($1,$2,$3,$4)", [colIds[c], students[i].id, score, userId]);
  }
}

// ---- 8. Competition rules + event ledger ----
const rules = [
  ["Điểm 10", "học tập", "student", 5],
  ["Phát biểu", "học tập", "student", 2],
  ["Đi muộn", "nề nếp", "student", -2],
  ["Vệ sinh tốt", "nề nếp", "group", 5],
  ["Ồn ào", "nề nếp", "group", -3],
];
const ruleIds = [];
for (const r of rules) {
  const rid = (await db.query("insert into homeroom_competition_rules (organization_id, class_id, name, category, allowed_scope, default_points, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id", [orgId, classId, ...r, userId])).rows[0].id;
  ruleIds.push(rid);
}
const cats = ["achievement","achievement","violation","achievement","behavior"];
for (let k = 0; k < 60; k++) {
  const r = k % rules.length;
  const scope = rules[r][2] === "group" ? "group" : "student";
  const st = students[(k * 13) % students.length];
  const day = new Date(today); day.setDate(today.getDate() - (k % 14));
  await db.query(
    "insert into homeroom_events (organization_id, class_id, category, subtype, target_scope, student_id, group_id, rule_id, points_delta, description, occurred_at, recorded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
    [orgId, classId, cats[r], rules[r][0], scope, scope === "student" ? st.id : null, scope === "group" ? groupIds[(k % 4) + 1] : null, ruleIds[r], rules[r][3], rules[r][0], day.toISOString(), userId],
  );
}

// ---- 9. Alert cases (3) ----
for (let i = 0; i < 3; i++) {
  const st = students[i * 5];
  const score = [78, 55, 41][i];
  const level = ["high","medium","watch"][i];
  await db.query(
    "insert into homeroom_alert_cases (organization_id, class_id, student_id, risk_score, risk_level, reasons, status, assigned_to) values ($1,$2,$3,$4,$5,$6,$7,$8)",
    [orgId, classId, st.id, score, level, JSON.stringify([{ factor: "attendance", points: 18, detail: "Nghỉ nhiều" }, { factor: "academic", points: 24, detail: "Điểm TB thấp" }]), i === 0 ? "monitoring" : "detected", userId],
  );
}

// ---- 10. Seating layout (6x7) ----
const layoutId = (await db.query("insert into homeroom_seating_layouts (class_id, school_year, term, name, created_by) values ($1,'2026-2027','HK1','Sơ đồ mặc định',$2) returning id", [classId, userId])).rows[0].id;
let si = 0;
for (let row = 1; row <= 6; row++) {
  for (let col = 1; col <= 7; col++) {
    const st = students[si++];
    await db.query("insert into homeroom_seats (layout_id, row_no, col_no, seat_label, student_id) values ($1,$2,$3,$4,$5)", [layoutId, row, col, `${row}-${col}`, st ? st.id : null]);
  }
}

// ---- 11. Weekly meeting draft ----
const ws = new Date(today); ws.setDate(today.getDate() - today.getDay() + 1);
const we = new Date(ws); we.setDate(ws.getDate() + 6);
await db.query(
  "insert into homeroom_weekly_meetings (class_id, week_start, week_end, status, summary_data, agenda_content, checklist, created_by) values ($1,$2,$3,'draft',$4,$5,$6,$7) on conflict (class_id, week_start) do nothing",
  [classId, ws.toISOString().slice(0,10), we.toISOString().slice(0,10), JSON.stringify({ note: "Tuần ổn định" }), JSON.stringify({ sections: [] }), JSON.stringify([{ text: "Chuẩn bị sinh hoạt", done: false }]), userId],
);

await db.end();
console.log(`\n✅ Seeded demo class 6A1 (classId=${classId}) for ${DEMO_EMAIL}`);
