// Seed a fully-populated sample class ("6A1 (mẫu)") into an EXISTING account,
// by email. Additive only — never deletes existing data. Intended to be run
// against production via `railway run` so a real teacher can see every screen
// populated like the mockups. The created class is real, editable data marked
// settings.is_sample=true (the teacher can archive it any time).
//
// Run: railway run --service worker node packages/db/scripts/seed-homeroom-account.mjs <email>
import pg from "pg";

const email = process.argv[2] || process.env.HOMEROOM_SEED_EMAIL;
const url = process.env.DATABASE_URL;
if (!email) { console.error("usage: node seed-homeroom-account.mjs <email>"); process.exit(1); }
if (!url) { console.error("DATABASE_URL required (run via railway run)"); process.exit(1); }

const db = new pg.Client({ connectionString: url, ssl: url.includes("127.0.0.1") ? undefined : { rejectUnauthorized: false } });
await db.connect();

// Resolve the target user + their organization.
const userId = (await db.query("select id from auth.users where email = $1", [email])).rows[0]?.id;
if (!userId) { console.error(`no auth user for ${email}`); process.exit(1); }
const orgId = (await db.query("select organization_id from organization_members where user_id = $1 order by created_at asc limit 1", [userId])).rows[0]?.organization_id;
if (!orgId) { console.error(`no organization for ${email}`); process.exit(1); }
// A real subject for the gradebook (FK to subjects); prefer Toán, else any, else null.
const subjectId =
  (await db.query("select id from subjects where name_vi ilike '%toán%' limit 1")).rows[0]?.id ??
  (await db.query("select id from subjects order by name_vi limit 1")).rows[0]?.id ??
  null;
console.log("target:", email, userId, "org", orgId, "subject", subjectId);

const HO = ["Nguyễn","Trần","Lê","Phạm","Hoàng","Vũ","Đặng","Bùi","Đỗ","Hồ","Ngô","Dương","Lý","Phan","Võ"];
const DEM = ["Văn","Thị","Hữu","Đức","Minh","Gia","Bảo","Ngọc","Quang","Thanh","Hải","Anh"];
const TEN = ["An","Bình","Châu","Dũng","Giang","Hà","Hùng","Khang","Linh","Mai","Nam","Phong","Quân","Sơn","Trang","Uyên","Vy","Yến","Khánh","Lan","Long","Ngân","Phúc","Quỳnh"];
const pick = (a, i) => a[i % a.length];
const stamp = Date.now().toString().slice(-4);
const today = new Date();
const iso = (d) => d.toISOString();
const isoDay = (d) => d.toISOString().slice(0, 10);

const classId = (await db.query(
  "insert into homeroom_classes (organization_id, name, grade_level, education_level, school_year, room, homeroom_teacher_id, status, notes) values ($1,'6A1 (mẫu)','6','LOWER_SECONDARY','2026-2027','A2.05',$2,'active',$3) returning id",
  [orgId, userId, "Lớp mẫu do hệ thống tạo để minh họa. Có thể chỉnh sửa hoặc lưu trữ."],
)).rows[0].id;

const groupIds = {};
for (let i = 1; i <= 4; i++) {
  groupIds[i] = (await db.query("insert into homeroom_groups (class_id, name, color_token, sort_order) values ($1,$2,$3,$4) returning id", [classId, `Tổ ${i}`, ["brand","teal","amber","violet"][i-1], i-1])).rows[0].id;
}

const students = [];
for (let i = 0; i < 36; i++) {
  const name = `${pick(HO,i*7+1)} ${pick(DEM,i*3+2)} ${pick(TEN,i*5+3)}`;
  const gender = i % 2 === 0 ? "male" : "female";
  const sid = (await db.query(
    "insert into homeroom_students (organization_id, student_code, full_name, gender, date_of_birth) values ($1,$2,$3,$4,$5) returning id",
    [orgId, `HM${stamp}${String(i+1).padStart(2,"0")}`, name, gender, `2014-${String((i%12)+1).padStart(2,"0")}-${String((i%27)+1).padStart(2,"0")}`],
  )).rows[0].id;
  await db.query("insert into homeroom_class_memberships (class_id, student_id) values ($1,$2)", [classId, sid]);
  const g = (i % 4) + 1;
  await db.query("insert into homeroom_group_memberships (group_id, student_id, created_by) values ($1,$2,$3)", [groupIds[g], sid, userId]);
  await db.query("insert into homeroom_guardians (organization_id, student_id, full_name, relationship, phone, is_primary) values ($1,$2,$3,$4,$5,true)", [orgId, sid, `PH ${name.split(" ").slice(-1)[0]}`, gender === "male" ? "Bố" : "Mẹ", `09${String(10000000+i*137).slice(0,8)}`]);
  students.push({ id: sid, group: g });
}
await db.query("insert into homeroom_role_assignments (class_id, student_id, role_code, created_by) values ($1,$2,'lop_truong',$3)", [classId, students[0].id, userId]);
await db.query("insert into homeroom_role_assignments (class_id, student_id, role_code, created_by) values ($1,$2,'lop_pho_hoc_tap',$3)", [classId, students[1].id, userId]);
for (let g = 1; g <= 4; g++) {
  const leader = students.find((s) => s.group === g);
  await db.query("insert into homeroom_role_assignments (class_id, student_id, role_code, created_by) values ($1,$2,'to_truong',$3)", [classId, leader.id, userId]);
}

// Attendance (5 days)
for (let d = 4; d >= 0; d--) {
  const day = new Date(today); day.setDate(today.getDate() - d);
  const sid = (await db.query("insert into homeroom_attendance_sessions (class_id, attendance_date, session_code, status, saved_by, saved_at) values ($1,$2,'day','saved',$3, now()) returning id", [classId, isoDay(day), userId])).rows[0].id;
  for (let i = 0; i < students.length; i++) {
    const roll = (i + d * 7) % 30;
    let status = "present", late = null;
    if (roll === 0) status = "unexcused_absent"; else if (roll === 1) status = "excused_absent"; else if (roll === 2) { status = "late"; late = 5 + (i % 10); }
    await db.query("insert into homeroom_attendance_records (session_id, student_id, status, late_minutes, updated_by) values ($1,$2,$3,$4,$5)", [sid, students[i].id, status, late, userId]);
  }
}

// Gradebook
const gradebookId = (await db.query("insert into homeroom_gradebooks (class_id, subject_id, school_year, term, engine, assessment_mode, assessment_policy_version, created_by) values ($1,$2,'2026-2027','HK1','SECONDARY_NUMERIC','NUMERIC','VN-MOET-TT27-TT22-2026-08',$3) returning id", [classId, subjectId, userId])).rows[0].id;
const cols = [["TX1","regular",1,"REGULAR",1,"ORAL"],["TX2","regular",1,"REGULAR",2,"WRITTEN"],["GK","midterm",2,"MIDTERM",null,null],["CK","final",3,"FINAL",null,null]];
const colIds = [];
for (let i = 0; i < cols.length; i++) colIds.push((await db.query("insert into homeroom_grade_columns (gradebook_id, name, assessment_type, max_score, weight, sort_order, kind, sequence_no, source_type) values ($1,$2,$3,10,$4,$5,$6,$7,$8) returning id", [gradebookId, cols[i][0], cols[i][1], cols[i][2], i, cols[i][3], cols[i][4], cols[i][5]])).rows[0].id);
for (let i = 0; i < students.length; i++)
  for (let c = 0; c < colIds.length; c++)
    await db.query("insert into homeroom_grade_entries (grade_column_id, student_id, score, updated_by) values ($1,$2,$3,$4)", [colIds[c], students[i].id, Math.max(3, Math.min(10, 5 + ((i*3+c*2)%5))), userId]);

// Competition rules + ledger
const rules = [["Điểm 10","học tập","student",5],["Phát biểu","học tập","student",2],["Đi muộn","nề nếp","student",-2],["Vệ sinh tốt","nề nếp","group",5],["Ồn ào","nề nếp","group",-3]];
const ruleIds = [];
for (const r of rules) ruleIds.push((await db.query("insert into homeroom_competition_rules (organization_id, class_id, name, category, allowed_scope, default_points, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id", [orgId, classId, ...r, userId])).rows[0].id);
const cats = ["achievement","achievement","violation","achievement","behavior"];
for (let k = 0; k < 50; k++) {
  const r = k % rules.length; const scope = rules[r][2] === "group" ? "group" : "student";
  const day = new Date(today); day.setDate(today.getDate() - (k % 12));
  await db.query("insert into homeroom_events (organization_id, class_id, category, subtype, target_scope, student_id, group_id, rule_id, points_delta, description, occurred_at, recorded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
    [orgId, classId, cats[r], rules[r][0], scope, scope === "student" ? students[(k*5)%students.length].id : null, scope === "group" ? groupIds[(k%4)+1] : null, ruleIds[r], rules[r][3], rules[r][0], iso(day), userId]);
}

// Alert cases
for (let i = 0; i < 3; i++) {
  await db.query("insert into homeroom_alert_cases (organization_id, class_id, student_id, risk_score, risk_level, reasons, status, assigned_to) values ($1,$2,$3,$4,$5,$6,$7,$8)",
    [orgId, classId, students[i*5].id, [78,55,41][i], ["high","medium","watch"][i], JSON.stringify([{factor:"attendance",points:18,detail:"Nghỉ nhiều"},{factor:"academic",points:24,detail:"Điểm TB thấp"}]), i === 0 ? "monitoring" : "detected", userId]);
}

// Seating 5x8
const layoutId = (await db.query("insert into homeroom_seating_layouts (class_id, school_year, term, name, created_by) values ($1,'2026-2027','HK1','Sơ đồ mặc định',$2) returning id", [classId, userId])).rows[0].id;
let si = 0;
for (let row = 1; row <= 5; row++) for (let col = 1; col <= 8; col++) { await db.query("insert into homeroom_seats (layout_id, row_no, col_no, seat_label, student_id) values ($1,$2,$3,$4,$5)", [layoutId, row, col, `${row}-${col}`, students[si] ? students[si].id : null]); si++; }

// Settings
for (const [k, v] of [["alert_thresholds", { watch:30, medium:50, high:70, critical:85 }], ["is_sample", true]])
  await db.query("insert into homeroom_settings (organization_id, class_id, key, value, updated_by) values ($1,$2,$3,$4,$5)", [orgId, classId, k, JSON.stringify(v), userId]);

await db.end();
console.log(`\n✅ Created "6A1 (mẫu)" classId=${classId} for ${email}`);
