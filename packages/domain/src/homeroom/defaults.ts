import type { AttendanceStatus } from "./attendance.js";

/**
 * Seed-free product defaults for a new class/workspace (docs/04 Screen 16,
 * docs/06). These are configuration defaults the create-class wizard and the
 * settings screen start from — not sample business data hardcoded into logic.
 * Everything here is overridable and stored in homeroom_settings once edited.
 */

export interface DefaultCompetitionRule {
  name: string;
  category: string;
  allowedScope: "student" | "group" | "both";
  defaultPoints: number;
}

/** Sample-shaped starter rules (docs/04 Screen 06 — real points come from settings). */
export const DEFAULT_COMPETITION_RULES: DefaultCompetitionRule[] = [
  { name: "Điểm 10", category: "học tập", allowedScope: "student", defaultPoints: 5 },
  { name: "Phát biểu xây dựng bài", category: "học tập", allowedScope: "student", defaultPoints: 2 },
  { name: "Việc tốt", category: "nề nếp", allowedScope: "both", defaultPoints: 3 },
  { name: "Đi muộn", category: "nề nếp", allowedScope: "student", defaultPoints: -2 },
  { name: "Quên bài / không làm bài", category: "học tập", allowedScope: "student", defaultPoints: -3 },
  { name: "Vệ sinh lớp chưa tốt", category: "nề nếp", allowedScope: "group", defaultPoints: -5 },
];

export interface DefaultEventType {
  category: "achievement" | "violation" | "reminder" | "improvement" | "behavior";
  label: string;
}

export const DEFAULT_EVENT_TYPES: DefaultEventType[] = [
  { category: "achievement", label: "Thành tích" },
  { category: "violation", label: "Vi phạm" },
  { category: "reminder", label: "Nhắc nhở" },
  { category: "improvement", label: "Tiến bộ" },
  { category: "behavior", label: "Hành vi" },
];

/** Common class officer roles (docs/04 Screen 10 step 3). */
export const DEFAULT_CLASS_ROLES: Array<{ code: string; label: string }> = [
  { code: "lop_truong", label: "Lớp trưởng" },
  { code: "lop_pho_hoc_tap", label: "Lớp phó học tập" },
  { code: "lop_pho_lao_dong", label: "Lớp phó lao động" },
  { code: "bi_thu", label: "Bí thư" },
  { code: "to_truong", label: "Tổ trưởng" },
];

/** Parent-notification quick templates (docs/09 Quick templates). {name} interpolated client-side. */
export interface NotificationTemplate {
  key: string;
  label: string;
  body: string;
}

export const DEFAULT_NOTIFICATION_TEMPLATES: NotificationTemplate[] = [
  { key: "attendance", label: "Thông báo nghỉ học", body: "Kính gửi PH em {name}, hôm nay em nghỉ học. Kính mong PH xác nhận lý do." },
  { key: "late", label: "Thông báo đi muộn", body: "Kính gửi PH em {name}, hôm nay em đi học muộn. Kính mong PH nhắc nhở em." },
  { key: "missing_assignment", label: "Thiếu bài tập", body: "Kính gửi PH em {name}, em chưa hoàn thành bài tập được giao. Kính mong PH hỗ trợ." },
  { key: "meeting", label: "Mời họp phụ huynh", body: "Kính gửi PH em {name}, nhà trường trân trọng kính mời PH tham dự buổi họp lớp." },
  { key: "grade_update", label: "Cập nhật kết quả học tập", body: "Kính gửi PH em {name}, xin thông báo kết quả học tập gần đây của em." },
  { key: "praise", label: "Khen ngợi", body: "Kính gửi PH em {name}, xin chúc mừng em có tiến bộ/thành tích tốt trong tuần." },
  { key: "general", label: "Thông báo chung", body: "Kính gửi PH em {name}, GVCN xin thông báo:" },
];

/** Dùng lại đúng bộ trạng thái của `AttendanceStatus`; `null` = chưa điểm danh. */
export type AttendanceContextStatus = AttendanceStatus | null;

export interface NotificationContext {
  name: string;
  /** Ngày hiển thị cho phụ huynh, dd/mm/yyyy. */
  date: string;
  attendanceStatus: AttendanceContextStatus;
  reason: string | null;
}

export interface RenderedNotification {
  body: string;
  /** Khác null nghĩa là mẫu mâu thuẫn dữ liệu điểm danh — không được điền thẳng. */
  blocked: string | null;
}

const ABSENT_STATUSES: AttendanceContextStatus[] = ["excused_absent", "unexcused_absent"];

/**
 * Dựng nội dung mẫu theo đúng dữ liệu điểm danh của ngày đang xét.
 *
 * Mẫu tĩnh "hôm nay em nghỉ học" từng được điền cho cả học sinh đang có mặt,
 * nên giáo viên rất dễ gửi nhầm cho phụ huynh.
 */
export function renderNotificationTemplate(key: string, ctx: NotificationContext): RenderedNotification {
  const template = DEFAULT_NOTIFICATION_TEMPLATES.find((item) => item.key === key);
  const name = ctx.name.trim() || "học sinh";

  if (key === "attendance") {
    if (!ABSENT_STATUSES.includes(ctx.attendanceStatus)) {
      return {
        body: "",
        blocked:
          ctx.attendanceStatus === null
            ? `Ngày ${ctx.date} chưa điểm danh em ${name}. Hãy điểm danh trước khi gửi thông báo nghỉ học.`
            : `Theo sổ điểm danh, ngày ${ctx.date} em ${name} có mặt. Không gửi thông báo nghỉ học.`,
      };
    }
    const excused = ctx.attendanceStatus === "excused_absent";
    const reason = ctx.reason?.trim();
    return {
      body:
        `Kính gửi PH em ${name}, ngày ${ctx.date} em nghỉ học ${excused ? "có phép" : "không phép"}.` +
        (reason ? ` Lý do gia đình đã báo: ${reason}.` : "") +
        (excused ? " GVCN xin thông báo để PH nắm được." : " Kính mong PH xác nhận lý do."),
      blocked: null,
    };
  }

  if (key === "late") {
    if (ctx.attendanceStatus !== "late") {
      return {
        body: "",
        blocked:
          ctx.attendanceStatus === null
            ? `Ngày ${ctx.date} chưa điểm danh em ${name}. Hãy điểm danh trước khi gửi thông báo đi muộn.`
            : `Theo sổ điểm danh, ngày ${ctx.date} em ${name} không đi muộn. Không gửi thông báo đi muộn.`,
      };
    }
    return {
      body: `Kính gửi PH em ${name}, ngày ${ctx.date} em đi học muộn. Kính mong PH nhắc nhở em đi học đúng giờ.`,
      blocked: null,
    };
  }

  return { body: (template?.body ?? "Kính gửi PH em {name},").replace("{name}", name), blocked: null };
}

/** Monthly comment starter templates for docs/04 Screen 07. */
export const DEFAULT_COMMENT_TEMPLATES: Array<{ key: string; label: string; body: string }> = [
  { key: "good", label: "Học sinh tốt", body: "Em {name} ngoan, tích cực học tập và tham gia hoạt động lớp." },
  { key: "improving", label: "Có tiến bộ", body: "Em {name} có tiến bộ rõ trong tháng, cần tiếp tục phát huy." },
  { key: "needs_support", label: "Cần hỗ trợ", body: "Em {name} cần cố gắng hơn về học tập/nề nếp, GVCN sẽ tiếp tục theo dõi." },
];

/** Alert-threshold config surfaced in settings (mirrors DEFAULT_RISK_CONFIG levels). */
export const DEFAULT_ALERT_THRESHOLDS = {
  watch: 30,
  medium: 50,
  high: 70,
  critical: 85,
};
