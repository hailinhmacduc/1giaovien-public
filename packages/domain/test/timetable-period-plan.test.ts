import { describe, expect, it } from "vitest";
import {
  DEFAULT_PERIOD_PLAN,
  MAX_PERIODS_PER_DAY,
  planPeriods,
  relabelBySession,
  sessionFromStartTime,
  type PeriodPlanInput,
} from "../src/timetable/period-plan.js";

const plan = (overrides: Partial<PeriodPlanInput> = {}): PeriodPlanInput => ({
  ...DEFAULT_PERIOD_PLAN,
  ...overrides,
  sessions: { ...DEFAULT_PERIOD_PLAN.sessions, ...(overrides.sessions ?? {}) },
});

describe("planPeriods", () => {
  it("sinh ra đúng bộ tiết mà tài khoản mới được gieo", () => {
    // Bộ 8 tiết cứng trong apps/web/lib/timetable/defaults.ts phải là hệ quả của
    // đúng bộ tham số này. Lệch nhau thì tài khoản mới và người bấm "tạo lại
    // bảng tiết" sẽ nhận hai thời khoá biểu khác nhau.
    const periods = planPeriods(DEFAULT_PERIOD_PLAN);

    expect(periods.map((period) => [period.startTime, period.endTime])).toEqual([
      ["07:00", "07:45"], ["07:50", "08:35"], ["08:50", "09:35"],
      ["09:40", "10:25"], ["10:30", "11:15"],
      ["13:30", "14:15"], ["14:20", "15:05"], ["15:20", "16:05"],
    ]);
  });

  it("đánh số tiết LẠI TỪ 1 ở mỗi buổi", () => {
    const periods = planPeriods(DEFAULT_PERIOD_PLAN);
    const morning = periods.filter((period) => period.session === "morning");
    const afternoon = periods.filter((period) => period.session === "afternoon");

    expect(morning.map((period) => period.label)).toEqual(["Tiết 1", "Tiết 2", "Tiết 3", "Tiết 4", "Tiết 5"]);
    expect(afternoon.map((period) => period.label)).toEqual(["Tiết 1", "Tiết 2", "Tiết 3"]);

    // `position` vẫn liền mạch cả ngày: cơ sở dữ liệu đòi duy nhất theo giáo viên.
    expect(periods.map((period) => period.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("tiểu học 40 phút, vào tiết 1 lúc 6h45 — đúng ví dụ trong yêu cầu", () => {
    const periods = planPeriods(plan({
      lessonMinutes: 40,
      sessions: {
        morning: { periods: 6, startTime: "06:45" },
        afternoon: { periods: 6, startTime: "13:00" },
        evening: { periods: 0, startTime: "18:00" },
      },
    }));

    expect(periods).toHaveLength(12);
    expect(periods[0]).toMatchObject({ session: "morning", label: "Tiết 1", startTime: "06:45", endTime: "07:25" });
    // Ra chơi dài 15 phút sau tiết 2: tiết 2 tan 08:10, cộng 15 ⇒ 08:25.
    expect(periods[2]).toMatchObject({ label: "Tiết 3", startTime: "08:25" });
    expect(periods[6]).toMatchObject({ session: "afternoon", label: "Tiết 1", startTime: "13:00" });
  });

  it("bỏ qua buổi có 0 tiết thay vì chừa chỗ trống", () => {
    const periods = planPeriods(plan({
      sessions: {
        morning: { periods: 0, startTime: "07:00" },
        afternoon: { periods: 2, startTime: "13:30" },
        evening: { periods: 0, startTime: "18:00" },
      },
    }));

    expect(periods.map((period) => period.session)).toEqual(["afternoon", "afternoon"]);
    expect(periods.map((period) => period.position)).toEqual([1, 2]);
  });

  it("dựng được cả buổi tối cho trung tâm GDTX", () => {
    const periods = planPeriods(plan({
      sessions: {
        morning: { periods: 0, startTime: "07:00" },
        afternoon: { periods: 0, startTime: "13:30" },
        evening: { periods: 3, startTime: "18:00" },
      },
    }));

    expect(periods.map((period) => period.label)).toEqual(["Tiết 1", "Tiết 2", "Tiết 3"]);
    expect(periods[0]?.startTime).toBe("18:00");
  });

  it("không vượt trần vị trí của cơ sở dữ liệu", () => {
    // `timetable_periods_position_check` chặn position > 20. Sinh quá trần thì
    // lần ghi sẽ đổ ở tầng DB, nên phải cắt ngay từ đây.
    const periods = planPeriods(plan({
      sessions: {
        morning: { periods: 12, startTime: "07:00" },
        afternoon: { periods: 12, startTime: "13:00" },
        evening: { periods: 12, startTime: "18:00" },
      },
    }));

    expect(periods).toHaveLength(MAX_PERIODS_PER_DAY);
    expect(periods.at(-1)?.position).toBe(MAX_PERIODS_PER_DAY);
  });

  it("không sinh ra giờ vượt quá nửa đêm", () => {
    // Cột `time` của Postgres không nhận "24:30"; một buổi tối bắt đầu muộn
    // cộng nhiều tiết sẽ chạm mốc đó nếu không kẹp lại.
    const periods = planPeriods(plan({
      sessions: {
        morning: { periods: 0, startTime: "07:00" },
        afternoon: { periods: 0, startTime: "13:30" },
        evening: { periods: 8, startTime: "22:00" },
      },
    }));

    for (const period of periods) {
      expect(period.startTime <= "23:59").toBe(true);
      expect(period.endTime <= "23:59").toBe(true);
    }
  });
});

describe("sessionFromStartTime", () => {
  it("chia buổi theo đúng ngưỡng mà migration 0150 dùng", () => {
    // Hai chỗ phải khớp nhau; lệch thì bộ tiết cũ được gán buổi khác với những
    // gì mã nguồn suy ra sau này.
    expect(sessionFromStartTime("07:00")).toBe("morning");
    expect(sessionFromStartTime("11:59")).toBe("morning");
    expect(sessionFromStartTime("12:00")).toBe("afternoon");
    expect(sessionFromStartTime("17:59")).toBe("afternoon");
    expect(sessionFromStartTime("18:00")).toBe("evening");
  });
});

describe("relabelBySession", () => {
  it("đánh lại số tiết khi một tiết bị sửa giờ và nhảy sang buổi khác", () => {
    // Giáo viên kéo tiết cuối buổi sáng sang 13:00. Giữ nhãn cũ thì buổi chiều
    // sẽ hiện "Tiết 3, Tiết 1" — đọc vô nghĩa.
    const relabelled = relabelBySession([
      { position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
      { position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
      { position: 3, session: "afternoon", label: "Tiết 3", startTime: "13:00", endTime: "13:45" },
      { position: 4, session: "afternoon", label: "Tiết 1", startTime: "13:50", endTime: "14:35" },
    ]);

    expect(relabelled.map((period) => [period.session, period.label])).toEqual([
      ["morning", "Tiết 1"], ["morning", "Tiết 2"],
      ["afternoon", "Tiết 1"], ["afternoon", "Tiết 2"],
    ]);
  });
});
