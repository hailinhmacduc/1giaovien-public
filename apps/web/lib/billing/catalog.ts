export type BillingCycle = "monthly" | "annual";
export type PlanKey = "LITE" | "STANDARD" | "PRO" | "TEAM";
export type AccessMode = "ENABLED" | "DISABLED" | "DEMO_ONLY";

export interface PricingPlan {
  key: PlanKey;
  name: string;
  description: string;
  monthlyPrice: number;
  annualPrice: number;
  seatLimit: number;
  /** Per-account private material storage. 0 means the plan has no library. */
  storageBytes: number;
  advancedAccess: AccessMode;
  teamTools: boolean;
  features: readonly string[];
  cta: string;
  note?: string;
  /** Giá trước ưu đãi, chỉ để hiển thị gạch ngang. Số tiền thu thật nằm ở billing_prices. */
  listMonthlyPrice?: number;
  listAnnualPrice?: number;
  /** Gói tạm ngưng bán: trang khoá nút và quoteBilling từ chối mọi đơn mới. */
  salesPaused?: boolean;
}

/**
 * The one UI-facing catalog for the approved pricing package. Prices are
 * integer VND values from the package catalog; annual amounts are never
 * derived from a rounded monthly equivalent.
 */
export const PRICING_CATALOG: readonly PricingPlan[] = [
  {
    key: "LITE",
    name: "Lite",
    description: "Trải nghiệm AI cơ bản",
    monthlyPrice: 99_000,
    annualPrice: 950_000,
    seatLimit: 1,
    storageBytes: 0,
    advancedAccess: "DISABLED",
    teamTools: false,
    features: [
      "2 giáo án AI / tháng",
      "1 slide cơ bản / tháng",
      "Lưu giáo án cá nhân",
      "Chưa có kho lưu trữ học liệu",
      "Các công cụ nâng cao chưa mở khóa",
    ],
    cta: "Bắt đầu với Lite",
    salesPaused: true,
  },
  {
    key: "STANDARD",
    name: "Standard",
    description: "Khám phá hệ sinh thái",
    monthlyPrice: 149_000,
    annualPrice: 1_430_000,
    seatLimit: 1,
    storageBytes: 50 * 1024 * 1024,
    advancedAccess: "DEMO_ONLY",
    teamTools: false,
    features: [
      "3 giáo án AI / tháng",
      "3 slide AI / tháng",
      "Tham chiếu SGK & học liệu",
      "50 MB kho học liệu",
      "Xem demo toàn bộ các công cụ Pro",
      "Chưa thể thao tác các công cụ nâng cao",
    ],
    cta: "Chọn Standard",
    salesPaused: true,
  },
  {
    key: "PRO",
    name: "Pro",
    description: "Trọn bộ AI cho công việc giảng dạy",
    monthlyPrice: 99_000,
    annualPrice: 950_000,
    listMonthlyPrice: 249_000,
    listAnnualPrice: 2_390_000,
    seatLimit: 1,
    storageBytes: 200 * 1024 * 1024,
    advancedAccess: "ENABLED",
    teamTools: false,
    features: [
      "30 giáo án AI / tháng",
      "15 slide AI / tháng",
      "200 MB kho học liệu",
      "Mở khóa toàn bộ tính năng",
      "Phiếu học tập",
      "Đề kiểm tra + đáp án",
      "Sổ chủ nhiệm thông minh",
      "AI phân tích lớp học",
      "Xuất Word · PDF · PowerPoint",
      "Ưu tiên tốc độ xử lý",
    ],
    cta: "Nâng cấp Pro",
    note: "Giá ưu đãi, mở khóa toàn bộ công cụ giáo viên.",
  },
  {
    key: "TEAM",
    name: "Team",
    description: "Cho nhóm 3 giáo viên",
    monthlyPrice: 199_000,
    annualPrice: 1_910_000,
    listMonthlyPrice: 499_000,
    listAnnualPrice: 4_790_000,
    seatLimit: 3,
    storageBytes: 150 * 1024 * 1024,
    advancedAccess: "ENABLED",
    teamTools: true,
    features: [
      "3 tài khoản giáo viên",
      "100 giáo án AI dùng chung",
      "50 slide AI dùng chung",
      "Mở khóa toàn bộ tính năng",
      "Kho học liệu dùng chung, 150 MB / tài khoản",
      "Chia sẻ giáo án trong nhóm",
      "Theo dõi mức sử dụng thành viên",
      "Hỗ trợ ưu tiên",
    ],
    cta: "Tạo Team",
    note: "Chỉ khoảng 66.000đ/người/tháng",
  },
] as const;

export const RECOMMENDED_PLAN: PlanKey = "PRO";

export function getPlan(planKey: PlanKey): PricingPlan {
  return PRICING_CATALOG.find((plan) => plan.key === planKey) ?? PRICING_CATALOG[2]!;
}

export function getPrice(plan: PricingPlan, cycle: BillingCycle): number {
  return cycle === "annual" ? plan.annualPrice : plan.monthlyPrice;
}

export function getListPrice(plan: PricingPlan, cycle: BillingCycle): number | null {
  const list = cycle === "annual" ? plan.listAnnualPrice : plan.listMonthlyPrice;
  return list !== undefined && list > getPrice(plan, cycle) ? list : null;
}

export function isPlanSalesPaused(planKey: PlanKey): boolean {
  return getPlan(planKey).salesPaused === true;
}

/** Gói nên chọn sẵn khi gói được yêu cầu đang ngưng bán. */
export function firstPurchasablePlan(preferred: PlanKey): PlanKey {
  return isPlanSalesPaused(preferred) ? RECOMMENDED_PLAN : preferred;
}

export function getAnnualSaving(plan: PricingPlan): number {
  return plan.monthlyPrice * 12 - plan.annualPrice;
}

export function toApiBillingCycle(cycle: BillingCycle): "MONTHLY" | "ANNUAL" {
  return cycle === "annual" ? "ANNUAL" : "MONTHLY";
}
