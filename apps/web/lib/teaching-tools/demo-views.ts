export const DEMO_VIEW_BY_ROUTE = {
  "/templates": { id: "templates", label: "Thư viện chia sẻ", heading: "Khám phá giáo án và tài liệu" },
  "/toolkit/quizzes": { id: "quiz", label: "Đề kiểm tra", heading: "Đề kiểm tra" },
  "/toolkit/worksheets": { id: "worksheet", label: "Phiếu học tập", heading: "Phiếu học tập" },
  "/materials": { id: "materials", label: "Kho học liệu", heading: "Thêm học liệu" },
  "/settings": { id: "settings", label: "Cài đặt", heading: "Cài đặt" },
} as const;

export type DemoView = (typeof DEMO_VIEW_BY_ROUTE)[keyof typeof DEMO_VIEW_BY_ROUTE]["id"];

export const DEMO_VIEW_EVENT = "1giaovien-demo-view";

export function isDemoView(value: string | null): value is DemoView {
  return Object.values(DEMO_VIEW_BY_ROUTE).some((item) => item.id === value);
}
