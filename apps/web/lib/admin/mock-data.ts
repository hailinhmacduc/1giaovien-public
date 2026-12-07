import type { AdminAccount } from "./admin-account-service.js";
import { buildAdminReportCsv as buildLiveAdminReportCsv } from "./admin-report.js";
import type { AdminPlanLabel } from "./plan-labels.js";

export type AdminRange = "today" | "7d" | "30d" | "quarter";
export type AdminUserStatus = "active" | "pending" | "paused";
export type AdminPlan = AdminPlanLabel;

export type AdminEvent = { id: string; at: string; action: string; surface: string; device: string };
export type AdminUser = {
  id: string;
  initials: string;
  name: string;
  email: string;
  role: "Admin" | "Quản trị viên cao nhất" | "Kiểm duyệt viên" | "Giáo viên";
  plan: AdminPlan;
  status: AdminUserStatus;
  lastActive: string;
  events: AdminEvent[];
  topFeatures: Array<{ name: string; sessions: number }>;
  /** Present only on the Accounts route. Kept type-only so this fixture module stays client-safe. */
  account?: AdminAccount;
};
export type AdminKpi = { label: string; value: string; comparison: string; trend: readonly number[] };
export type AdminActivity = {
  id: string;
  at: string;
  actor: string;
  action: string;
  surface: string;
  relativeTime: string;
  detail: string;
};
export type AdminTrafficPoint = { label: string; users: number; sessions: number };
export type AdminFunnelStep = { label: string; value: number; conversion: number; dropOff: number };
export type AdminFeatureUsage = { name: string; sessions: number; share: number };
export type AdminTrafficSource = { id: string; name: string; sessions: number; users: number; share: number; change: number | null };
export type AdminTrafficDevice = { id: string; name: string; sessions: number; share: number };
export type AdminRetentionCohort = { cohort: string; size: number; week1: number; week2: number; week4: number; week8: number };
export type AdminAiQuotaProvider = { id: string; name: string; tokens: number; requests: number; share: number };
export type AdminAiQuotaUser = { id: string; initials: string; name: string; tokens: number; requests: number; provider: string };
export type AdminAiQuotaSnapshot = { totalTokens: number; totalRequests: number; totalUsers?: number; providers: AdminAiQuotaProvider[]; users: AdminAiQuotaUser[] };
export type AdminContentStatus = "published" | "attention" | "processing";
export type AdminContentItem = {
  id: string;
  title: string;
  type: "SGK" | "Kho học liệu" | "Slide" | "Phiếu học tập";
  owner: string;
  status: AdminContentStatus;
  updatedAt: string;
  coverage: number | null;
};

export const ADMIN_KPIS = [
  { label: "Người dùng hoạt động", value: "3.842", comparison: "+12,8% so với kỳ trước", trend: [42, 48, 46, 57, 64, 62, 76] },
  { label: "Phiên đang hoạt động", value: "128", comparison: "+18 phiên trong 24 giờ", trend: [38, 45, 43, 52, 58, 64, 82] },
  { label: "Lượt tạo giáo án", value: "9.420", comparison: "+8,4% so với kỳ trước", trend: [48, 44, 53, 58, 57, 70, 78] },
  { label: "Tỷ lệ quay lại", value: "41,6%", comparison: "+3,2 điểm so với kỳ trước", trend: [28, 34, 32, 41, 38, 44, 51] },
] as const;


export const ADMIN_TRAFFIC_BY_RANGE: Record<AdminRange, AdminTrafficPoint[]> = {
  today: [12, 8, 5, 4, 3, 5, 12, 24, 38, 48, 56, 64, 78, 92, 88, 96, 112, 128, 146, 172, 196, 228, 210, 130].map((users, hour) => ({ label: `${String(hour).padStart(2, "0")}:00`, users, sessions: Math.round(users * 1.52) })),
  "7d": ["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((label, i) => ({ label, users: 168 + i * 12, sessions: 242 + i * 18 })),
  "30d": ["Tuần 1", "Tuần 2", "Tuần 3", "Tuần 4"].map((label, i) => ({ label, users: 682 + i * 72, sessions: 1090 + i * 124 })),
  quarter: ["Tháng 6", "Tháng 7", "Tháng 8"].map((label, i) => ({ label, users: 2010 + i * 180, sessions: 3320 + i * 290 })),
};

export const ADMIN_AI_QUOTA_TODAY: AdminAiQuotaSnapshot = {
  totalTokens: 12480000,
  totalRequests: 8642,
  providers: [
    { id: "9router", name: "9router", tokens: 7480000, requests: 4820, share: 59.9 },
    { id: "deepseek", name: "DeepSeek", tokens: 5000000, requests: 3822, share: 40.1 },
  ],
  users: [
    { id: "u-minh-anh", initials: "MA", name: "Người dùng mẫu 01", tokens: 2860000, requests: 1642, provider: "9router" },
    { id: "u-thao-nguyen", initials: "TN", name: "Người dùng mẫu 02", tokens: 2210000, requests: 1438, provider: "DeepSeek" },
    { id: "u-bao-tran", initials: "BT", name: "Người dùng mẫu 03", tokens: 1980000, requests: 1194, provider: "9router" },
    { id: "u-yen-pham", initials: "YP", name: "Người dùng mẫu 04", tokens: 1560000, requests: 1030, provider: "DeepSeek" },
    { id: "u-lan-chi", initials: "LC", name: "Người dùng mẫu 05", tokens: 1180000, requests: 812, provider: "9router" },
  ],
};

export const ADMIN_FUNNEL: AdminFunnelStep[] = [
  { label: "Đăng nhập", value: 1284, conversion: 100, dropOff: 0 },
  { label: "Tạo giáo án", value: 1036, conversion: 80.7, dropOff: 19.3 },
  { label: "Chỉnh sửa", value: 842, conversion: 65.6, dropOff: 18.7 },
  { label: "Xuất file", value: 618, conversion: 48.1, dropOff: 26.6 },
];

export const ADMIN_FEATURE_USAGE: AdminFeatureUsage[] = [
  { name: "Tạo giáo án", sessions: 2840, share: 33.5 },
  { name: "Kho học liệu", sessions: 2164, share: 25.5 },
  { name: "Slide bài giảng", sessions: 1982, share: 23.3 },
  { name: "Phiếu học tập", sessions: 1506, share: 17.7 },
];

export const ADMIN_TRAFFIC_SOURCES_BY_RANGE: Record<AdminRange, AdminTrafficSource[]> = {
  today: [
    { id: "direct", name: "Trực tiếp", sessions: 1420, users: 928, share: 38.5, change: 10.2 },
    { id: "search", name: "Tìm kiếm tự nhiên", sessions: 1120, users: 780, share: 30.4, change: 14.8 },
    { id: "referral", name: "Giới thiệu", sessions: 620, users: 432, share: 16.8, change: -1.8 },
    { id: "social", name: "Mạng xã hội", sessions: 528, users: 366, share: 14.3, change: 7.4 },
  ],
  "7d": [
    { id: "direct", name: "Trực tiếp", sessions: 3460, users: 2180, share: 36.8, change: 8.2 },
    { id: "search", name: "Tìm kiếm tự nhiên", sessions: 2840, users: 1910, share: 30.2, change: 12.6 },
    { id: "referral", name: "Giới thiệu", sessions: 1760, users: 1180, share: 18.7, change: -2.4 },
    { id: "social", name: "Mạng xã hội", sessions: 1340, users: 920, share: 14.3, change: 5.8 },
  ],
  "30d": [
    { id: "direct", name: "Trực tiếp", sessions: 14280, users: 8420, share: 35.5, change: 9.4 },
    { id: "search", name: "Tìm kiếm tự nhiên", sessions: 12860, users: 7880, share: 32.0, change: 15.2 },
    { id: "referral", name: "Giới thiệu", sessions: 7450, users: 4380, share: 18.5, change: 1.2 },
    { id: "social", name: "Mạng xã hội", sessions: 5610, users: 3290, share: 14.0, change: 6.6 },
  ],
  quarter: [
    { id: "direct", name: "Trực tiếp", sessions: 42840, users: 23400, share: 34.7, change: 6.5 },
    { id: "search", name: "Tìm kiếm tự nhiên", sessions: 40180, users: 21840, share: 32.5, change: 18.3 },
    { id: "referral", name: "Giới thiệu", sessions: 23860, users: 12780, share: 19.3, change: 3.8 },
    { id: "social", name: "Mạng xã hội", sessions: 16620, users: 9040, share: 13.5, change: 4.1 },
  ],
};

export const ADMIN_TRAFFIC_DEVICES: AdminTrafficDevice[] = [
  { id: "desktop", name: "Desktop", sessions: 6510, share: 55.3 },
  { id: "mobile", name: "Mobile", sessions: 3980, share: 33.8 },
  { id: "tablet", name: "Tablet", sessions: 1280, share: 10.9 },
];

export const ADMIN_RETENTION_COHORTS: AdminRetentionCohort[] = [
  { cohort: "Tuần 18/08", size: 842, week1: 76, week2: 58, week4: 46, week8: 38 },
  { cohort: "Tuần 11/08", size: 768, week1: 74, week2: 56, week4: 44, week8: 36 },
  { cohort: "Tuần 04/08", size: 694, week1: 71, week2: 53, week4: 42, week8: 34 },
  { cohort: "Tuần 28/07", size: 616, week1: 69, week2: 51, week4: 39, week8: 31 },
];

export const ADMIN_CONTENT_ITEMS: AdminContentItem[] = [
  { id: "content-math-6", title: "Toán 6 · Phân số", type: "SGK", owner: "Hệ thống", status: "published", updatedAt: "2026-08-28T07:20:00Z", coverage: 98 },
  { id: "content-viet-6", title: "Ngữ văn 6 · Kết nối tri thức", type: "SGK", owner: "Hệ thống", status: "attention", updatedAt: "2026-08-27T14:10:00Z", coverage: 86 },
  { id: "content-library", title: "Bộ học liệu đầu năm", type: "Kho học liệu", owner: "Cô Minh Anh", status: "published", updatedAt: "2026-08-27T08:00:00Z", coverage: 100 },
  { id: "content-slides", title: "Slide · Ôn tập học kỳ I", type: "Slide", owner: "Thầy Bảo Trần", status: "processing", updatedAt: "2026-08-26T16:25:00Z", coverage: 64 },
  { id: "content-worksheet", title: "Phiếu học tập · Đại số", type: "Phiếu học tập", owner: "Cô Thảo Nguyên", status: "published", updatedAt: "2026-08-25T11:40:00Z", coverage: 93 },
];

const event = (id: string, at: string, action: string, surface: string, device: string): AdminEvent => ({ id, at, action, surface, device });
const commonFeatures = [{ name: "Trợ lý AI", sessions: 18 }, { name: "Soạn giáo án", sessions: 12 }];
export const ADMIN_USERS: AdminUser[] = [
  { id: "u-minh-anh", initials: "MA", name: "Người dùng mẫu 01", email: "minh.anh@example.test", role: "Giáo viên", plan: "Pro", status: "active", lastActive: "2026-08-28T08:40:00Z", events: [event("e-ma-1", "2026-08-28T08:40:00Z", "Tạo giáo án", "Soạn giáo án", "MacBook"), event("e-ma-2", "2026-08-27T14:20:00Z", "Dùng trợ lý AI", "Trợ lý AI", "iPad"), event("e-ma-3", "2026-08-26T09:15:00Z", "Xuất bản bài học", "Thư viện", "MacBook"), event("e-ma-4", "2026-08-25T16:10:00Z", "Chỉnh sửa giáo án", "Soạn giáo án", "MacBook"), event("e-ma-5", "2026-08-24T08:05:00Z", "Đăng nhập", "Tổng quan", "iPhone")], topFeatures: commonFeatures },
  { id: "u-thao-nguyen", initials: "TN", name: "Người dùng mẫu 02", email: "thao.nguyen@example.test", role: "Giáo viên", plan: "Standard", status: "active", lastActive: "2026-08-27T10:00:00Z", events: [event("e-tn-1", "2026-08-27T10:00:00Z", "Mở lớp học", "Lớp học", "Windows"), event("e-tn-2", "2026-08-25T11:00:00Z", "Tạo giáo án", "Soạn giáo án", "Windows"), event("e-tn-3", "2026-08-22T08:00:00Z", "Xem học liệu", "Thư viện", "Android"), event("e-tn-4", "2026-08-21T15:30:00Z", "Xuất file", "Xuất bản", "Windows"), event("e-tn-5", "2026-08-20T09:10:00Z", "Đăng nhập", "Tổng quan", "Android")], topFeatures: commonFeatures },
  { id: "u-huy-le", initials: "HL", name: "Người dùng mẫu 06", email: "huy.le@example.test", role: "Giáo viên", plan: "Lite", status: "pending", lastActive: "2026-08-20T12:00:00Z", events: [event("e-hl-1", "2026-08-20T12:00:00Z", "Đăng nhập", "Tổng quan", "Android"), event("e-hl-2", "2026-08-19T12:00:00Z", "Xem học liệu", "Thư viện", "Android"), event("e-hl-3", "2026-08-18T12:00:00Z", "Tạo lớp", "Lớp học", "Android"), event("e-hl-4", "2026-08-17T12:00:00Z", "Chỉnh sửa giáo án", "Soạn giáo án", "Android"), event("e-hl-5", "2026-08-16T12:00:00Z", "Xuất file", "Xuất bản", "Android")], topFeatures: commonFeatures },
  { id: "u-lan-chi", initials: "LC", name: "Người dùng mẫu 05", email: "lan.chi@example.test", role: "Giáo viên", plan: "Pro", status: "paused", lastActive: "2026-08-12T12:00:00Z", events: [event("e-lc-1", "2026-08-12T12:00:00Z", "Đăng nhập", "Tổng quan", "iPhone"), event("e-lc-2", "2026-08-10T12:00:00Z", "Dùng trợ lý AI", "Trợ lý AI", "iPhone"), event("e-lc-3", "2026-08-09T12:00:00Z", "Lưu học liệu", "Thư viện", "iPhone"), event("e-lc-4", "2026-08-08T12:00:00Z", "Chỉnh sửa giáo án", "Soạn giáo án", "iPhone"), event("e-lc-5", "2026-08-07T12:00:00Z", "Mở lớp học", "Lớp học", "iPhone")], topFeatures: commonFeatures },
  { id: "u-bao-tran", initials: "BT", name: "Người dùng mẫu 03", email: "bao.tran@example.test", role: "Admin", plan: "Standard", status: "active", lastActive: "2026-08-28T07:30:00Z", events: [event("e-bt-1", "2026-08-28T07:30:00Z", "Xem báo cáo", "Analytics", "MacBook"), event("e-bt-2", "2026-08-27T16:00:00Z", "Cập nhật cài đặt", "Quản trị", "MacBook"), event("e-bt-3", "2026-08-26T15:00:00Z", "Mời thành viên", "Quản trị", "MacBook"), event("e-bt-4", "2026-08-25T13:20:00Z", "Xuất file", "Analytics", "MacBook"), event("e-bt-5", "2026-08-24T10:00:00Z", "Đăng nhập", "Tổng quan", "MacBook")], topFeatures: commonFeatures },
  { id: "u-yen-pham", initials: "YP", name: "Người dùng mẫu 04", email: "yen.pham@example.test", role: "Giáo viên", plan: "Lite", status: "active", lastActive: "2026-08-26T13:00:00Z", events: [event("e-yp-1", "2026-08-26T13:00:00Z", "Tạo giáo án", "Soạn giáo án", "Windows"), event("e-yp-2", "2026-08-25T13:00:00Z", "Mở lớp học", "Lớp học", "Windows"), event("e-yp-3", "2026-08-24T13:00:00Z", "Xem học liệu", "Thư viện", "Windows"), event("e-yp-4", "2026-08-23T13:00:00Z", "Chỉnh sửa giáo án", "Soạn giáo án", "Windows"), event("e-yp-5", "2026-08-22T13:00:00Z", "Xuất file", "Xuất bản", "Windows")], topFeatures: commonFeatures },
];

export const ADMIN_ACTIVITIES: AdminActivity[] = [
  { id: "a-1", at: "2026-08-28T08:45:00Z", actor: "Thầy Bảo Trần", action: "Tạo tài khoản", surface: "Quản trị", relativeTime: "5 phút trước", detail: "Tài khoản giáo viên mới" },
  { id: "a-2", at: "2026-08-28T08:10:00Z", actor: "Cô Minh Anh", action: "Xuất bản bài học", surface: "Soạn giáo án", relativeTime: "40 phút trước", detail: "Toán 6 · Phân số" },
  { id: "a-3", at: "2026-08-27T17:20:00Z", actor: "Hệ thống", action: "Hoàn tất sao lưu", surface: "Hệ thống", relativeTime: "Hôm qua", detail: "Tự động · 2.4 GB" },
  { id: "a-4", at: "2026-08-27T15:00:00Z", actor: "Cô Thảo Nguyên", action: "Tạo lớp học", surface: "Lớp học", relativeTime: "Hôm qua", detail: "Lớp 6A1" },
  { id: "a-5", at: "2026-08-27T09:30:00Z", actor: "Hệ thống", action: "Cập nhật hệ thống", surface: "Quản trị", relativeTime: "Hôm qua", detail: "Phiên bản 2.8.1" },
];

export { filterAdminUsers } from "./admin-user-filters.js";

export function buildAdminReportCsv(range: AdminRange, kpis: readonly AdminKpi[] = ADMIN_KPIS): string {
  return buildLiveAdminReportCsv(range, kpis);
}
