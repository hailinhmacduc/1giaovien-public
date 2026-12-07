import { describe, expect, it } from "vitest";
import { activeNavHref, PRESCHOOL_NAV_ITEMS } from "../components/sidebar.js";

describe("activeNavHref", () => {
  it("marks only the most specific item — /lessons/new is not also Kho giáo án", () => {
    // The bug: prefix matching lit up both "Tạo giáo án mới" (/lessons/new)
    // and "Kho giáo án" (/lessons) on the create page.
    expect(activeNavHref("/lessons/new")).toBe("/lessons/new");
  });

  it("keeps a lesson detail route under Kho giáo án", () => {
    expect(activeNavHref("/lessons")).toBe("/lessons");
    expect(activeNavHref("/lessons/8f0d6e1c-0000-4000-8000-000000000000")).toBe("/lessons");
  });

  it("resolves nested toolkit routes to their own item", () => {
    expect(activeNavHref("/toolkit/slides")).toBe("/toolkit/slides");
  });

  it("keeps the merged assessment item lit on both of its sub-pages", () => {
    // Đề kiểm tra và phiếu học tập nằm chung một mục sidebar, nên hai đường dẫn
    // con vẫn phải làm sáng đúng mục đó thay vì không mục nào sáng.
    expect(activeNavHref("/toolkit/assessments")).toBe("/toolkit/assessments");
    expect(activeNavHref("/toolkit/quizzes")).toBe("/toolkit/assessments");
    expect(activeNavHref("/toolkit/worksheets/abc")).toBe("/toolkit/assessments");
  });

  it("returns null outside the nav", () => {
    expect(activeNavHref("/pricing")).toBeNull();
    expect(activeNavHref(null)).toBeNull();
  });

  it("keeps preschool class management active without the shared-library entry", () => {
    expect(activeNavHref("/preschool/classes", PRESCHOOL_NAV_ITEMS)).toBe("/preschool/classes");
    expect(PRESCHOOL_NAV_ITEMS.some((item) => item.href === "/preschool/community")).toBe(false);
    expect(PRESCHOOL_NAV_ITEMS.find((item) => item.href === "/preschool/classes")?.comingSoon).toBeFalsy();
  });
});
