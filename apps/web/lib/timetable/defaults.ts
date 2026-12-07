import type { SupabaseClient } from "@supabase/supabase-js";
import type { TimetablePeriod, TimetableTerm } from "@soanday/domain";
import { DEFAULT_PERIOD_PLAN, planPeriods } from "@soanday/domain";
import { toPeriod, toTerm } from "./serialize.js";

/**
 * Bộ tiết gieo cho tài khoản mới — SINH RA từ `DEFAULT_PERIOD_PLAN` chứ không
 * viết tay, để chỉ có một nguồn sự thật.
 *
 * Trước đây đây là tám dòng cứng, và chúng mang hai lần nghỉ bất thường (15
 * phút sau tiết 2, 10 phút sau tiết 4) mà mô hình tham số không diễn đạt nổi.
 * Hệ quả: bấm "Tạo lại bảng tiết" trong phần cài đặt sẽ ra một bảng khác với
 * bảng vừa được gieo — loại lệch không ai nhận ra cho tới khi ngồi so giờ từng
 * tiết.
 *
 * Cái giá của việc hợp nhất: tiết 5 của tài khoản MỚI bắt đầu 10:30 thay vì
 * 10:35. Tài khoản cũ không đổi giờ, vì migration 0150 chỉ gán buổi và đánh lại
 * nhãn chứ không đụng tới giờ.
 */
export const DEFAULT_PERIODS: ReadonlyArray<Omit<TimetablePeriod, "id">> =
  planPeriods(DEFAULT_PERIOD_PLAN);

/** Vietnamese school year runs September to May, so a year starting in Jan..Jul is the previous intake. */
export function defaultTermFor(today: string): { name: string; schoolYear: string; startDate: string; endDate: string } {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const startYear = month >= 8 ? year : year - 1;
  return {
    name: `Học kỳ I (${startYear} - ${startYear + 1})`,
    schoolYear: `${startYear} - ${startYear + 1}`,
    startDate: `${startYear}-09-01`,
    endDate: `${startYear + 1}-01-15`,
  };
}

/** Postgres error code for a unique-constraint conflict. */
const UNIQUE_VIOLATION = "23505";

/**
 * Makes sure a teacher has a term and a period set before the grid renders.
 * Idempotent: safe to call on every page load.
 */
export async function ensureTimetableBootstrap(
  db: SupabaseClient,
  userId: string,
  today: string,
): Promise<{ terms: TimetableTerm[]; periods: TimetablePeriod[] }> {
  const [termRows, periodRows] = await Promise.all([
    db.from("timetable_terms").select("*").eq("owner_user_id", userId).order("start_date", { ascending: false }),
    db.from("timetable_periods").select("*").eq("owner_user_id", userId).order("position", { ascending: true }),
  ]);
  if (termRows.error) throw termRows.error;
  if (periodRows.error) throw periodRows.error;

  let terms = (termRows.data ?? []).map(toTerm);
  let periods = (periodRows.data ?? []).map(toPeriod);

  if (terms.length === 0) {
    const seed = defaultTermFor(today);
    const inserted = await db.from("timetable_terms").insert({
      owner_user_id: userId,
      name: seed.name,
      school_year: seed.schoolYear,
      start_date: seed.startDate,
      end_date: seed.endDate,
      is_current: true,
    }).select("*").single();
    if (inserted.error) {
      // Hai yêu cầu đầu tiên của cùng một giáo viên có thể chạy song song và
      // đều thấy terms rỗng; migration 0138 chỉ cho phép một is_current mỗi
      // owner_user_id (timetable_terms_one_current_idx), nên bên thua cuộc
      // đua nhận 23505 unique_violation. Đây là kết quả BÌNH THƯỜNG của cuộc
      // đua, không phải lỗi — đọc lại để lấy học kỳ mà bên thắng vừa tạo,
      // thay vì làm hỏng cả trang trong lần đầu giáo viên mở Thời khoá biểu.
      if (inserted.error.code !== UNIQUE_VIOLATION) throw inserted.error;
      const retry = await db.from("timetable_terms").select("*").eq("owner_user_id", userId).order("start_date", { ascending: false });
      if (retry.error) throw retry.error;
      terms = (retry.data ?? []).map(toTerm);
      if (terms.length === 0) throw inserted.error;
    } else {
      terms = [toTerm(inserted.data)];
    }
  }

  if (periods.length === 0) {
    const inserted = await db.from("timetable_periods").insert(
      DEFAULT_PERIODS.map((period) => ({
        owner_user_id: userId,
        position: period.position,
        session: period.session,
        label: period.label,
        start_time: period.startTime,
        end_time: period.endTime,
      })),
    ).select("*");
    if (inserted.error) {
      // Cùng cuộc đua như trên nhưng va vào
      // timetable_periods_owner_position_key (owner_user_id, position).
      if (inserted.error.code !== UNIQUE_VIOLATION) throw inserted.error;
      const retry = await db.from("timetable_periods").select("*").eq("owner_user_id", userId).order("position", { ascending: true });
      if (retry.error) throw retry.error;
      periods = (retry.data ?? []).map(toPeriod);
      if (periods.length === 0) throw inserted.error;
    } else {
      periods = (inserted.data ?? []).map(toPeriod).sort((a, b) => a.position - b.position);
    }
  }

  return { terms, periods };
}
