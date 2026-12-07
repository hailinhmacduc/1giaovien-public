// Local-only Preschool demo fixture for the authenticated demo teacher.
//
// This script is deliberately additive and idempotent: it upserts only rows
// with the fixed demo ids below, never removes a teacher's own data, and
// refuses any non-local Supabase origin.
//
// Run from the repository root:
//   PRESCHOOL_SEED_ENV_FILE=/path/to/.env \
//   node packages/db/scripts/preschool-demo-seed.mjs

import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { resolve } from "node:path";

export const DEMO_SEED_MARKER = "preschool-demo-v1";
export const DEMO_EMAIL = "demo@example.test";
export const ACTIVE_CLASS_ID = "5a7f8b1e-2a6c-4f3d-9c10-1d4e5f6a7b8c";
export const ARCHIVED_CLASS_ID = "6b8c9d2f-3b7d-4e4c-a021-2e5f6a7b8c9d";
export const NURSERY_CLASS_ID = "61000000-0000-4000-8000-000000000001";
export const YOUNG_CLASS_ID = "61000000-0000-4000-8000-000000000002";
export const LEAF_CLASS_ID = "61000000-0000-4000-8000-000000000003";

const CHILD_IDS = Array.from({ length: 40 }, (_, index) =>
  `70000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
);
const PLAN_IDS = Array.from({ length: 13 }, (_, index) =>
  `80000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
);
const EVENT_IDS = Array.from({ length: 8 }, (_, index) =>
  `a1570000-0000-4157-8157-${String(index + 1).padStart(12, "0")}`,
);

function shiftDay(value, amount) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function nextMonday(value) {
  const date = new Date(`${value}T00:00:00Z`);
  const day = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() + (day === 0 ? 1 : 8 - day));
  return date.toISOString().slice(0, 10);
}

function content({ theme, domain, durationMinutes, objectives, preparation, steps, observations }) {
  return {
    schemaVersion: "preschool-plan-v1",
    theme,
    domain,
    durationMinutes,
    objectives,
    preparation,
    steps,
    observations,
  };
}

function activitySteps() {
  return [
    {
      title: "Gây hứng thú",
      description: "Cô cho trẻ xem thẻ màu lớn, gọi tên chậm rãi và đón nhận cả câu trả lời bằng cử chỉ.",
    },
    {
      title: "Trải nghiệm & khám phá",
      description: "Trẻ chọn thẻ màu mình thích, tìm đồ vật cùng màu trong lớp và chia sẻ theo khả năng.",
    },
    {
      title: "Củng cố & kết thúc",
      description: "Cô cùng trẻ nhắc lại màu đã gặp, ghi nhận sự tham gia và cất đồ dùng an toàn.",
    },
  ];
}

function weekSteps() {
  return [
    { title: "Thứ hai", description: "Khám phá các màu cơ bản qua tranh và đồ vật quen thuộc." },
    { title: "Thứ ba", description: "Chơi vận động tìm đồ vật cùng màu trong lớp." },
    { title: "Thứ tư", description: "Tạo tranh chấm màu bằng bông tăm khổ lớn." },
    { title: "Thứ năm", description: "Kể chuyện ngắn về khu vườn nhiều màu sắc." },
    { title: "Thứ sáu", description: "Trưng bày sản phẩm và chia sẻ điều trẻ thích nhất." },
  ];
}

export function buildPreschoolDemoSeed(today) {
  const nextWeek = nextMonday(today);
  const plans = [
    {
      id: PLAN_IDS[0],
      title: "Mẫu demo · Bé khám phá màu sắc",
      ageGroup: "4-5",
      kind: "activity",
      scheduledDate: today,
      scheduledTime: "09:00",
      archived: false,
      content: content({
        theme: "Màu sắc quanh bé",
        domain: "cognitive",
        durationMinutes: 25,
        objectives: "Trẻ gọi tên hoặc chỉ được một số màu quen thuộc; vui vẻ quan sát và chia sẻ theo khả năng.",
        preparation: "Thẻ màu khổ lớn, đồ vật an toàn trong lớp, không dùng chi tiết nhỏ.",
        steps: activitySteps(),
        observations: "Ghi nhận màu trẻ nhận biết tốt, mức độ hứng thú và hỗ trợ cần thiết cho lần sau.",
      }),
    },
    {
      id: PLAN_IDS[1],
      title: "Mẫu demo · Tuần lễ khu vườn của bé",
      ageGroup: "4-5",
      kind: "week",
      scheduledDate: nextWeek,
      scheduledTime: null,
      archived: false,
      content: content({
        theme: "Khu vườn nhiều màu sắc",
        domain: "integrated",
        durationMinutes: 25,
        objectives: "Trẻ khám phá màu sắc, ngôn ngữ, vận động và cảm xúc qua các hoạt động ngắn trong tuần.",
        preparation: "Tranh lớn, vật liệu mở, không gian thông thoáng; cô điều chỉnh theo phản ứng của trẻ.",
        steps: weekSteps(),
        observations: "Không chấm điểm hoặc xếp hạng; ghi nhận tiến bộ và điều chỉnh nhịp độ theo từng trẻ.",
      }),
    },
    {
      id: PLAN_IDS[2],
      title: "Mẫu demo · Thỏ con tìm bạn (đã lưu)",
      ageGroup: "3-4",
      kind: "activity",
      scheduledDate: shiftDay(today, -7),
      scheduledTime: "15:00",
      archived: true,
      content: content({
        theme: "Bạn bè quanh em",
        domain: "social",
        durationMinutes: 20,
        objectives: "Trẻ biết chào bạn, chờ lượt và tham gia vận động nhẹ theo khả năng.",
        preparation: "Khu vực mềm, rộng; tranh thỏ và nhạc nền nhẹ; không tổ chức thi đua loại trừ.",
        steps: [
          { title: "Gây hứng thú", description: "Cô kể chuyện ngắn về thỏ con đi tìm bạn." },
          { title: "Trải nghiệm & khám phá", description: "Trẻ đi hoặc nhún nhẹ như thỏ, tìm một bạn và chào bạn." },
          { title: "Củng cố & kết thúc", description: "Cô cùng trẻ nói lời cảm ơn và cất đồ dùng." },
        ],
        observations: "Bản mẫu đã lưu để cô mở lại, chỉnh sửa hoặc dùng làm điểm bắt đầu.",
      }),
    },
  ];

  const generatedPlan = ({ id, ageGroup, title, kind, domain, date, time, archived = false, durationMinutes }) => ({
    id,
    title,
    ageGroup,
    kind,
    scheduledDate: date,
    scheduledTime: time,
    archived,
    content: content({
      theme: title.replace("Mẫu demo · ", ""),
      domain,
      durationMinutes,
      objectives: `Trẻ ${ageGroup === "nursery" ? "được quan sát và tham gia theo khả năng" : "được trải nghiệm qua chơi, trao đổi và vận động nhẹ"}; cô ghi nhận tiến bộ, không chấm điểm hay xếp hạng.`,
      preparation: "Đồ dùng khổ lớn, an toàn; không gian thông thoáng; cô điều chỉnh theo sức khỏe và hứng thú của từng trẻ.",
      steps: kind === "week" ? weekSteps() : activitySteps(),
      observations: "Ghi nhận mức độ tham gia, điều trẻ thích và hỗ trợ cần thêm cho hoạt động tiếp theo.",
    }),
  });
  plans.push(
    generatedPlan({ id: PLAN_IDS[3], ageGroup: "nursery", title: "Mẫu demo · Nhà trẻ · Âm thanh quanh em", kind: "activity", domain: "aesthetic", date: today, time: "08:30", durationMinutes: 10 }),
    generatedPlan({ id: PLAN_IDS[4], ageGroup: "nursery", title: "Mẫu demo · Nhà trẻ · Tuần nghe và chạm", kind: "week", domain: "integrated", date: nextWeek, time: null, durationMinutes: 10 }),
    generatedPlan({ id: PLAN_IDS[5], ageGroup: "nursery", title: "Mẫu demo · Nhà trẻ · Bé làm quen con vật (đã lưu)", kind: "activity", domain: "language", date: shiftDay(today, -14), time: "15:00", archived: true, durationMinutes: 10 }),
    generatedPlan({ id: PLAN_IDS[6], ageGroup: "3-4", title: "Mẫu demo · Mẫu giáo 3–4 · Gọi tên đồ vật", kind: "activity", domain: "language", date: today, time: "09:30", durationMinutes: 15 }),
    generatedPlan({ id: PLAN_IDS[7], ageGroup: "3-4", title: "Mẫu demo · Mẫu giáo 3–4 · Tuần bạn bè", kind: "week", domain: "social", date: nextWeek, time: null, durationMinutes: 15 }),
    generatedPlan({ id: PLAN_IDS[8], ageGroup: "3-4", title: "Mẫu demo · Mẫu giáo 3–4 · Thỏ con tìm bạn (bản cũ)", kind: "activity", domain: "physical", date: shiftDay(today, -10), time: "15:00", archived: true, durationMinutes: 20 }),
    generatedPlan({ id: PLAN_IDS[9], ageGroup: "4-5", title: "Mẫu demo · Mẫu giáo 4–5 · Khu vườn của bé (đã lưu)", kind: "activity", domain: "cognitive", date: shiftDay(today, -12), time: "14:00", archived: true, durationMinutes: 25 }),
    generatedPlan({ id: PLAN_IDS[10], ageGroup: "5-6", title: "Mẫu demo · Mẫu giáo 5–6 · Bé kể chuyện bằng tranh", kind: "activity", domain: "language", date: today, time: "10:00", durationMinutes: 30 }),
    generatedPlan({ id: PLAN_IDS[11], ageGroup: "5-6", title: "Mẫu demo · Mẫu giáo 5–6 · Tuần chuẩn bị vào lớp Một", kind: "week", domain: "integrated", date: nextWeek, time: null, durationMinutes: 30 }),
    generatedPlan({ id: PLAN_IDS[12], ageGroup: "5-6", title: "Mẫu demo · Mẫu giáo 5–6 · Bé tự tin chia sẻ (đã lưu)", kind: "activity", domain: "social", date: shiftDay(today, -21), time: "15:00", archived: true, durationMinutes: 25 }),
  );

  const classes = [
    {
      id: ACTIVE_CLASS_ID,
      name: "Lớp Chồi Hoa Sen · Demo",
      ageGroup: "4-5",
      schoolYear: "2026-2027",
      room: "Phòng A1",
      notes: `Dữ liệu mẫu local (${DEMO_SEED_MARKER}). Có thể sửa hoặc lưu trữ để kiểm thử.`,
      status: "active",
    },
    {
      id: NURSERY_CLASS_ID,
      name: "Lớp Nhà trẻ Mặt Trời · Demo",
      ageGroup: "nursery",
      schoolYear: "2026-2027",
      room: "Phòng N1",
      notes: `Dữ liệu mẫu local (${DEMO_SEED_MARKER}) cho nhóm nhà trẻ.`,
      status: "active",
    },
    {
      id: YOUNG_CLASS_ID,
      name: "Lớp Mầm Cầu Vồng · Demo",
      ageGroup: "3-4",
      schoolYear: "2026-2027",
      room: "Phòng M2",
      notes: `Dữ liệu mẫu local (${DEMO_SEED_MARKER}) cho nhóm 3–4 tuổi.`,
      status: "active",
    },
    {
      id: LEAF_CLASS_ID,
      name: "Lớp Lá Khám Phá · Demo",
      ageGroup: "5-6",
      schoolYear: "2026-2027",
      room: "Phòng L3",
      notes: `Dữ liệu mẫu local (${DEMO_SEED_MARKER}) cho nhóm 5–6 tuổi.`,
      status: "active",
    },
    {
      id: ARCHIVED_CLASS_ID,
      name: "Lớp Lá Mầm Xanh · Demo lưu trữ",
      ageGroup: "5-6",
      schoolYear: "2025-2026",
      room: "Phòng B2",
      notes: `Dữ liệu mẫu local (${DEMO_SEED_MARKER}) cho trạng thái đã lưu trữ.`,
      status: "archived",
    },
  ];

  const childSpecs = [
    { classId: ACTIVE_CLASS_ID, fullName: "Học sinh mẫu 01", birthDate: "2022-01-01", gender: "female", guardianName: "Người giám hộ mẫu 02", guardianPhone: null, allergyNotes: null, observationNotes: "Ghi chú minh họa." },
    { classId: ACTIVE_CLASS_ID, fullName: "Học sinh mẫu 03", birthDate: "2022-01-01", gender: "male", guardianName: "Người giám hộ mẫu 04", guardianPhone: null, allergyNotes: null, observationNotes: "Ghi chú minh họa." },
    { classId: ACTIVE_CLASS_ID, fullName: "Học sinh mẫu 05", birthDate: "2022-01-01", gender: "female", guardianName: "Người giám hộ mẫu 06", guardianPhone: null, allergyNotes: null, observationNotes: "Ghi chú minh họa." },
    { classId: ACTIVE_CLASS_ID, fullName: "Học sinh mẫu 07", birthDate: "2022-01-01", gender: "male", guardianName: "Người giám hộ mẫu 08", guardianPhone: null, allergyNotes: null, observationNotes: "Ghi chú minh họa." },
    { classId: ACTIVE_CLASS_ID, fullName: "Học sinh mẫu 09", birthDate: "2022-01-01", gender: "female", guardianName: "Người giám hộ mẫu 10", guardianPhone: null, allergyNotes: null, observationNotes: "Ghi chú minh họa." },
    { classId: ACTIVE_CLASS_ID, fullName: "Học sinh mẫu 11", birthDate: "2022-01-01", gender: "male", guardianName: "Người giám hộ mẫu 12", guardianPhone: null, allergyNotes: null, observationNotes: "Ghi chú minh họa." },
    { classId: ACTIVE_CLASS_ID, fullName: "Học sinh mẫu 13", birthDate: "2022-01-01", gender: "female", guardianName: "Người giám hộ mẫu 14", guardianPhone: null, allergyNotes: null, observationNotes: "Ghi chú minh họa." },
    { classId: ACTIVE_CLASS_ID, fullName: "Học sinh mẫu 15", birthDate: "2022-01-01", gender: "male", guardianName: "Người giám hộ mẫu 16", guardianPhone: null, allergyNotes: null, observationNotes: "Ghi chú minh họa." },
    { classId: ARCHIVED_CLASS_ID, fullName: "Học sinh mẫu 17", birthDate: "2022-01-01", gender: "female", guardianName: "Người giám hộ mẫu 18", guardianPhone: null, allergyNotes: null, observationNotes: "Ghi chú minh họa.", status: "archived" },
  ];
  const generatedNames = [
    [NURSERY_CLASS_ID, ["Bé Cún Bông", "Bé Kem", "Bé Mít", "Bé Sóc", "Bé Na", "Bé Tí"], 2023],
    [YOUNG_CLASS_ID, ["Bé Bông", "Bé Bin", "Bé Chíp", "Bé Dâu", "Bé Gấu", "Bé Mây", "Bé Mon", "Bé Sóc Nâu"], 2022],
    [LEAF_CLASS_ID, ["Bé Minh Anh", "Bé Nhật Nam", "Bé Thảo Nguyên", "Bé Quang Huy", "Bé Gia Bảo", "Bé Hà My", "Bé Khôi Nguyên", "Bé Phương Linh", "Bé Đức Anh", "Bé Yuki"], 2021],
  ];
  for (const [classId, names, birthYear] of generatedNames) {
    for (const [offset, fullName] of names.entries()) {
      childSpecs.push({
        classId,
        fullName,
        birthDate: `${birthYear}-${String((offset % 9) + 1).padStart(2, "0")}-${String((offset % 20) + 1).padStart(2, "0")}`,
        gender: offset % 2 === 0 ? "female" : "male",
        guardianName: `Phụ huynh ${fullName.replace(/^Bé\s+/u, "")}`,
        guardianPhone: null,
        allergyNotes: offset % 4 === 0 ? "Không dị ứng đã biết" : null,
        observationNotes: offset % 3 === 0 ? "Cần cô gợi ý để chia sẻ trước nhóm." : "Tham gia vui vẻ, đang tiến bộ tốt.",
      });
    }
  }
  const children = childSpecs.map((item, index) => ({ id: CHILD_IDS[index], ...item, status: item.status ?? "active" }));

  const activeClasses = classes.filter((item) => item.status === "active");
  const statusCycle = ["present", "present", "present", "late", "excused_absent", "present", "unexcused_absent", "present"];
  const attendance = [];
  let attendanceIndex = 0;
  for (const [classIndex, preschoolClass] of activeClasses.entries()) {
    const roster = children.filter((child) => child.classId === preschoolClass.id && child.status === "active");
    for (let dayIndex = 0; dayIndex < 5; dayIndex += 1) {
      const date = shiftDay(today, dayIndex - 4);
      for (const [childIndex, child] of roster.entries()) {
        const status = statusCycle[(childIndex + dayIndex + classIndex) % statusCycle.length];
        attendance.push({
          id: `90000000-0000-4000-8000-${String(attendanceIndex + 1).padStart(12, "0")}`,
          classId: preschoolClass.id,
          childId: child.id,
          attendanceDate: date,
          status,
          note: status === "late"
            ? "Đến lớp muộn, cô đã đón trẻ ổn định."
            : status === "excused_absent"
              ? "Gia đình báo nghỉ từ sáng."
              : status === "unexcused_absent"
                ? "Chưa có thông tin tại thời điểm điểm danh."
                : null,
        });
        attendanceIndex += 1;
      }
    }
  }

  const eventSpecs = [
    ["Đón trẻ và trò chuyện đầu tuần", "4-5", "teaching", today, "07:30", "08:00", "Lớp Chồi Hoa Sen", "mint"],
    ["Sinh nhật bé Na", "4-5", "birthday", shiftDay(today, 2), "15:00", "15:30", "Tại lớp", "rose"],
    ["Họp nhanh với phụ huynh", "4-5", "meeting", shiftDay(today, 4), "16:30", "17:00", "Phòng đa năng", "blue"],
    ["Chơi với âm thanh", "nursery", "activity", shiftDay(today, 1), "09:00", "09:15", "Góc âm nhạc", "amber"],
    ["Tham quan vườn rau", "3-4", "field_trip", shiftDay(today, 3), "08:30", "09:15", "Vườn trường", "mint"],
    ["Ngày hội sắc màu", "5-6", "custom", shiftDay(today, 4), "14:00", "15:00", "Sân trường", "lavender"],
    ["Kể chuyện cùng rối tay", "3-4", "teaching", shiftDay(today, -1), "09:30", "10:00", "Góc kể chuyện", "blue"],
    ["Nhắc chuẩn bị học liệu", "5-6", "custom", shiftDay(today, 5), null, null, "", "amber"],
  ];
  const events = eventSpecs.map((item, index) => ({
    id: EVENT_IDS[index], title: item[0], ageGroup: item[1], type: item[2], eventDate: item[3], startTime: item[4], endTime: item[5], location: item[6], notes: `Dữ liệu mẫu local (${DEMO_SEED_MARKER}). Cô có thể sửa hoặc xóa để kiểm thử.`, color: item[7],
  }));

  return { activeClassId: ACTIVE_CLASS_ID, classes, children, attendance, plans, events };
}

function localEnvPath() {
  return process.env.PRESCHOOL_SEED_ENV_FILE ?? resolve(new URL("../../..", import.meta.url).pathname, ".env");
}

function assertLocalOrigin(url) {
  const parsed = new URL(url);
  if (!(parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") || parsed.port !== "54321") {
    throw new Error("Refusing to seed a non-local Supabase origin; local :54321 is required.");
  }
}

async function findUser(admin, email) {
  for (let page = 1; page <= 20; page += 1) {
    const result = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (result.error) throw result.error;
    const found = result.data.users.find((user) => user.email === email);
    if (found) return found;
    if (result.data.users.length < 200) break;
  }
  return null;
}

async function assertOwnedIds(admin, table, ids, userId) {
  const result = await admin.from(table).select("id,user_id").in("id", ids);
  if (result.error) throw result.error;
  const foreign = (result.data ?? []).find((row) => row.user_id !== userId);
  if (foreign) throw new Error(`Refusing to overwrite ${table} row ${foreign.id} owned by another user.`);
}

async function main() {
  config({ path: localEnvPath() });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
  assertLocalOrigin(url);

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const user = await findUser(admin, process.env.PRESCHOOL_DEMO_EMAIL ?? DEMO_EMAIL);
  if (!user) throw new Error(`No local Auth user found for ${process.env.PRESCHOOL_DEMO_EMAIL ?? DEMO_EMAIL}.`);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const seed = buildPreschoolDemoSeed(today);

  const profile = await admin.from("teacher_profiles").select("user_id").eq("user_id", user.id).maybeSingle();
  if (profile.error) throw profile.error;
  const profileWrite = profile.data
    ? admin.from("teacher_profiles").update({ full_name: "Giáo viên mẫu", onboarding_required: false }).eq("user_id", user.id)
    : admin.from("teacher_profiles").insert({ user_id: user.id, full_name: "Giáo viên mẫu", onboarding_required: false, profile_completed_at: new Date().toISOString() });
  const profileResult = await profileWrite;
  if (profileResult.error) throw profileResult.error;
  const workspace = await admin.from("teacher_workspace_settings").upsert({ user_id: user.id, preschool_enabled: true, age_groups: ["nursery", "3-4", "4-5", "5-6"], default_workspace: "preschool" }, { onConflict: "user_id" });
  if (workspace.error) throw workspace.error;

  await assertOwnedIds(admin, "preschool_classes", seed.classes.map((item) => item.id), user.id);
  await assertOwnedIds(admin, "preschool_children", seed.children.map((item) => item.id), user.id);
  await assertOwnedIds(admin, "preschool_plans", seed.plans.map((item) => item.id), user.id);
  await assertOwnedIds(admin, "preschool_calendar_events", seed.events.map((item) => item.id), user.id);

  const classes = await admin.from("preschool_classes").upsert(seed.classes.map((item) => ({ id: item.id, user_id: user.id, name: item.name, age_group: item.ageGroup, school_year: item.schoolYear, room: item.room, notes: item.notes, status: item.status, archived_at: item.status === "archived" ? new Date().toISOString() : null })), { onConflict: "id" });
  if (classes.error) throw classes.error;
  const children = await admin.from("preschool_children").upsert(seed.children.map((item) => ({ id: item.id, user_id: user.id, class_id: item.classId, full_name: item.fullName, birth_date: item.birthDate, gender: item.gender, guardian_name: item.guardianName, guardian_phone: item.guardianPhone, allergy_notes: item.allergyNotes, observation_notes: item.observationNotes, status: item.status })), { onConflict: "id" });
  if (children.error) throw children.error;
  const attendance = await admin.from("preschool_attendance").upsert(seed.attendance.map((item) => ({ id: item.id, user_id: user.id, class_id: item.classId, child_id: item.childId, attendance_date: item.attendanceDate, status: item.status, note: item.note })), { onConflict: "class_id,child_id,attendance_date" });
  if (attendance.error) throw attendance.error;
  const plans = await admin.from("preschool_plans").upsert(seed.plans.map((item) => ({ id: item.id, user_id: user.id, title: item.title, age_group: item.ageGroup, kind: item.kind, content: item.content, scheduled_date: item.scheduledDate, scheduled_time: item.scheduledTime, archived: item.archived })), { onConflict: "id" });
  if (plans.error) throw plans.error;
  const events = await admin.from("preschool_calendar_events").upsert(seed.events.map((item) => ({ id: item.id, user_id: user.id, title: item.title, age_group: item.ageGroup, event_type: item.type, event_date: item.eventDate, start_time: item.startTime, end_time: item.endTime, location: item.location || null, notes: item.notes, color: item.color })), { onConflict: "id" });
  if (events.error) throw events.error;

  console.log(JSON.stringify({
    result: "PASS",
    scope: "local-only",
    email: user.email,
    userId: user.id,
    today,
    classIds: seed.classes.map((item) => item.id),
    activeClassId: seed.activeClassId,
    counts: { classes: seed.classes.length, children: seed.children.length, attendance: seed.attendance.length, plans: seed.plans.length, events: seed.events.length },
    marker: DEMO_SEED_MARKER,
  }, null, 2));
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
