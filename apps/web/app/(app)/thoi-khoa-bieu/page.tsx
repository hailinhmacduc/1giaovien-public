import { redirect } from "next/navigation";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { getSessionUser } from "../../../lib/auth/session-user.js";
import { loadTimetableWeek, loadTimetableMonthGrid } from "../../../lib/timetable/queries.js";
import { monthFromQuery, todayInVietnam, weekStartFromQuery } from "../../../lib/timetable/http.js";
import { TimetableScreen } from "../../../components/timetable/timetable-screen.js";

export const dynamic = "force-dynamic";

export default async function TimetablePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const read = (key: string): string | undefined => {
    const value = query[key];
    return typeof value === "string" ? value : undefined;
  };

  const db = await createServerSupabase();
  const user = await getSessionUser(db);
  if (!user) redirect("/login");

  const today = todayInVietnam();
  const filters = { classLabel: read("class") ?? null, subjectLabel: read("subject") ?? null };
  const month = monthFromQuery(read("month") ?? null, today);

  // The week view is always loaded — it feeds the right rail's "Hôm nay" /
  // "Tổng quan tuần này" cards, which stay pinned to the current week
  // regardless of which grid (week or month) is the main content — and it is
  // also the main content itself unless `view=thang`.
  const view = await loadTimetableWeek(db, user.id, {
    termId: read("term"),
    weekStart: weekStartFromQuery(read("week") ?? null, today),
    today,
    filters,
  });

  // Luôn tải, KHÔNG chỉ khi `view=thang`. Trước đây lưới tháng chỉ được nạp sau
  // khi người dùng đã bấm sang chế độ tháng, nên chính cú bấm đó phải chờ trọn
  // một vòng đi-về máy chủ. Tải sẵn ở đây khiến cả ba chế độ xem đều có dữ liệu
  // ngay trong trình duyệt, và đổi qua lại giữa chúng thành thao tác tức thì.
  //
  // Giá phải trả rất nhỏ: `loadTimetableMonthGrid` nhận sẵn học kỳ và danh sách
  // tiết, nên chỉ thêm hai truy vấn (entries + overrides trong phạm vi tháng).
  // Đổi lại là bỏ hẳn khoảng chờ ở mỗi lần đổi chế độ xem.
  const monthGrid = await loadTimetableMonthGrid(db, user.id, view.term, view.periods, month, filters);

  return <TimetableScreen initial={{ ...view, today, month, monthGrid }} />;
}
