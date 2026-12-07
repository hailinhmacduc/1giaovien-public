// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { resolveGradebookPolicy } from "@soanday/domain";
import { GradebookGrid } from "../components/homeroom/grades-grid.js";
import type { GradebookView } from "../lib/homeroom/gradebook.js";

const navigation = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

function view(engine: GradebookView["engine"]): GradebookView {
  const educationLevel = engine === "PRIMARY_REMARK_LEVEL" ? "PRIMARY" : "LOWER_SECONDARY";
  const policy = resolveGradebookPolicy({ educationLevel, grade: educationLevel === "PRIMARY" ? 3 : 6, assessmentMode: engine === "SECONDARY_REMARK_ONLY" ? "REMARK_ONLY" : "NUMERIC", annualPeriods: 35 });
  const columns = policy.columns.slice(0, engine === "PRIMARY_REMARK_LEVEL" ? 2 : policy.columns.length).map((column, index) => ({ id: `${engine}-${index}`, name: column.key, assessment_type: column.kind.toLowerCase(), max_score: 10, weight: column.weight, sort_order: index, kind: column.kind, sequence_no: column.sequenceNo, source_type: column.sourceType, legacy_type: null, migration_status: "MIGRATED" as const }));
  return { gradebook_id: "gb-1", subject_id: "subject-1", term: "HK1", school_year: "2026-2027", education_level: educationLevel, grade: educationLevel === "PRIMARY" ? 3 : 6, policy_version: policy.policyVersion, engine, assessment_mode: policy.assessmentMode, policy, columns, rows: [{ student_id: "student-1", full_name: "Nguyễn Văn A", student_code: "HS001", scores: Object.fromEntries(columns.map((column) => [column.id, null])), remarkResults: Object.fromEntries(columns.map((column) => [column.id, null])), primaryLevels: Object.fromEntries(columns.map((column) => [column.id, null])), comments: Object.fromEntries(columns.map((column) => [column.id, null])), result: null, average: null, provisional: true }], totalWeight: engine === "SECONDARY_NUMERIC" ? 5 : 0, distribution: [], missingAssessmentCount: 1, reviewRequiredCount: 0 };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("policy-specific gradebook renderer", () => {
  it("navigates periods once without refreshing the previous period", () => {
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={view("SECONDARY_NUMERIC")} />);
    fireEvent.change(screen.getByDisplayValue("Học kỳ 1"), { target: { value: "HK2" } });
    expect(navigation.push).toHaveBeenCalledWith("/so-chu-nhiem/class-1/diem-so?subject=subject-1&term=HK2");
    expect(navigation.refresh).not.toHaveBeenCalled();
  });
  it("renders primary levels and periodic score fields without a secondary average", () => {
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={view("PRIMARY_REMARK_LEVEL")} />);
    expect(screen.getByText(/Đánh giá Tiểu học/)).toBeTruthy();
    expect(screen.getAllByText("Mức + điểm nếu có").length).toBeGreaterThan(0);
    expect(screen.queryByText("ĐTB HK")).toBeNull();
    expect(screen.queryByText(/Hệ số ×2/)).toBeNull();
    expect(screen.queryByText("Điểm miệng")).toBeNull();
  });

  it("renders remark-only controls without numeric inputs or histogram bands", () => {
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Âm nhạc" }]} initial={view("SECONDARY_REMARK_ONLY")} />);
    expect(screen.getByText(/Nhận xét Đạt\/Chưa đạt/)).toBeTruthy();
    expect(screen.getAllByRole("combobox").length).toBeGreaterThan(2);
    expect(screen.queryByText("ĐTB HK")).toBeNull();
    expect(screen.queryByText("<5.0")).toBeNull();
  });

  it("renders numeric TX/GK/CK columns with policy coefficients", () => {
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={view("SECONDARY_NUMERIC")} />);
    expect(screen.getByText(/Đánh giá bằng điểm số/)).toBeTruthy();
    expect(screen.getByText("TX1")).toBeTruthy();
    expect(screen.getByText("GK")).toBeTruthy();
    expect(screen.getByText("CK")).toBeTruthy();
    expect(screen.getByText("ĐTB HK")).toBeTruthy();
    expect(screen.getByText("Hệ số ×2")).toBeTruthy();
    expect(screen.getByText("Hệ số ×3")).toBeTruthy();
    expect(screen.queryByText("15 phút")).toBeNull();
  });

  it("cập nhật ĐTB ngay sau khi nhập đủ điểm, không cần tải lại trang", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={view("SECONDARY_NUMERIC")} />);

    for (const [label, value] of [["TX1", "8"], ["TX2", "7"], ["GK", "6"], ["CK", "9"]] as const) {
      const input = screen.getByLabelText(`Điểm ${label} của Nguyễn Văn A`) as HTMLInputElement;
      fireEvent.change(input, { target: { value } });
      fireEvent.focusOut(input);
      // Mỗi lần rời ô là một lượt PATCH; chờ nó lắng trước khi nhập ô kế tiếp,
      // đúng như giáo viên gõ điểm lần lượt.
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    }

    // (8 + 7 + 6×2 + 9×3) ÷ (2 + 5) = 54/7 = 7,714 → 7,7
    // ĐTB hiện ở ô của học sinh và ở bảng "Top điểm cao".
    expect(screen.getAllByText("7.7").length).toBeGreaterThan(0);
  });

  it("nhắc chọn môn và học kỳ khi bảng đang ở chế độ xem tổng hợp", () => {
    render(<GradebookGrid classId="class-1" term="CN" subjectId={null} subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={{ ...view("SECONDARY_NUMERIC"), term: "CN" }} />);
    expect(screen.getByText(/Chọn một môn học và một học kỳ/)).toBeTruthy();
  });

  it("shows averages rounded to one decimal and names students in the highlight card", () => {
    const base = view("SECONDARY_NUMERIC");
    const row = base.rows[0]!;
    const scored = {
      ...base,
      rows: [
        { ...row, student_id: "s-1", full_name: "Bùi Anh Khánh", average: 46 / 7, provisional: false },
        { ...row, student_id: "s-2", full_name: "Đỗ Anh Trang", average: 8, provisional: false },
      ],
    };
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={scored} />);
    expect(screen.queryByText(/6\.571428/)).toBeNull();
    expect(screen.getAllByText("6.6").length).toBeGreaterThan(0);
    expect(screen.getAllByText("8.0").length).toBeGreaterThan(0);
    // Tên xuất hiện ở cả bảng điểm lẫn thẻ "Học sinh nổi bật / cần hỗ trợ".
    expect(screen.getAllByText("Bùi Anh Khánh").length).toBe(2);
    expect(screen.getAllByText("Đỗ Anh Trang").length).toBe(2);
    expect(screen.getByText("Top điểm cao")).toBeTruthy();
    expect(screen.getByText("Cần hỗ trợ")).toBeTruthy();
  });

  it("Tab qua ô điểm mà không sửa gì thì không ghi — tránh để lại dấu vết sửa điểm giả", async () => {
    // Cùng khuôn lỗi đã gặp ở bảng thu quỹ, nhưng ở đây nặng hơn: mỗi lần ghi
    // đều đóng dấu updated_by + updated_at, nên Tab dọc bảng 40 học sinh là tạo
    // ra hàng trăm dấu vết "cô X sửa điểm lúc Y" cho ô chưa hề nhập.
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={view("SECONDARY_NUMERIC")} />);
    const cell = screen.getByLabelText("Điểm TX1 của Nguyễn Văn A");

    await act(async () => { fireEvent.focusOut(cell); });

    expect((globalThis.fetch as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });

  it("nhập điểm mới thì vẫn ghi bình thường", async () => {
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, json: async () => ({}) });
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={view("SECONDARY_NUMERIC")} />);
    const cell = screen.getByLabelText("Điểm TX1 của Nguyễn Văn A");

    await act(async () => {
      fireEvent.change(cell, { target: { value: "8" } });
      fireEvent.focusOut(cell);
    });

    expect((globalThis.fetch as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1);
  });

  it("xoá trắng ô đã có điểm thì vẫn ghi để bỏ điểm", async () => {
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, json: async () => ({}) });
    const withScore = view("SECONDARY_NUMERIC");
    const firstColumn = withScore.columns[0]!.id;
    withScore.rows[0]!.scores[firstColumn] = 7;
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={withScore} />);
    const cell = screen.getByLabelText("Điểm TX1 của Nguyễn Văn A");

    await act(async () => {
      fireEvent.change(cell, { target: { value: "" } });
      fireEvent.focusOut(cell);
    });

    expect((globalThis.fetch as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1);
  });

  it("gói không có AI nhận định thì mời nâng cấp, không bảo 'thử lại sau'", async () => {
    // Route trả 403 ENTITLEMENT_DISABLED cho gói LITE; thử lại bao nhiêu lần
    // cũng vậy, nên câu "Thử lại sau" là chỉ dẫn sai.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "ENTITLEMENT_DISABLED", message: "x" } }), { status: 403 })));
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={view("SECONDARY_NUMERIC")} />);
    fireEvent.click(screen.getByRole("button", { name: "Phân tích" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("chưa có trong gói hiện tại");
    expect(alert.textContent).not.toContain("Thử lại sau");
    expect(screen.getByRole("link", { name: "Xem gói cước" }).getAttribute("href")).toBe("/pricing");
  });

  it("lỗi AI thường vẫn giữ câu thử lại", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "ai_unavailable" }), { status: 503 })));
    render(<GradebookGrid classId="class-1" term="HK1" subjectId="subject-1" subjects={[{ id: "subject-1", name_vi: "Toán" }]} initial={view("SECONDARY_NUMERIC")} />);
    fireEvent.click(screen.getByRole("button", { name: "Phân tích" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Không phân tích được. Thử lại sau.");
    expect(screen.queryByRole("link", { name: "Xem gói cước" })).toBeNull();
  });
});
