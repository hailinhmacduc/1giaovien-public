import { describe, expect, it } from "vitest";
import type { LessonPlanCustomV1 } from "@soanday/ai-contracts";
import {
  BUILTIN_RUBRICS,
  indexCustomPlan,
  parseLessonRubric,
  qualityLevel,
  RULES,
  scoreRubric,
  type LessonRubricV1,
} from "../src/lesson-quality/index.js";

/** Giáo án rút gọn theo đúng dáng form của một trường THCS: có cột "Tg thực". */
function plan(overrides: Partial<{ tgFilled: boolean; sanPham: boolean; hocLieu: string; minutes: number }> = {}): LessonPlanCustomV1 {
  const { tgFilled = false, sanPham = false, hocLieu = "SGK, phiếu học tập", minutes = 45 } = overrides;
  return {
    schemaVersion: "lesson-plan-custom-v1",
    metadata: { title: "Tính chất của dãy tỉ số bằng nhau", grade: 7, subject: "Toán", durationMinutes: minutes },
    form: { id: "f1", name: "KHDH THCS" },
    nodes: [
      {
        kind: "section",
        id: "s-chung",
        title: "I. THÔNG TIN CHUNG",
        children: [
          { kind: "field", id: "f-muctieu", label: "2. Mục tiêu học tập", hint: "", multiline: true, bind: null,
            value: "- Viết được công thức tổng quát\n- Áp dụng vào giải toán\n- Vận dụng vào bài toán thực tế" },
          { kind: "field", id: "f-tailieu", label: "3. Tài liệu dạy học", hint: "", multiline: true, bind: null, value: hocLieu },
        ],
      },
      {
        kind: "repeat",
        id: "r-hd",
        label: "Hoạt động",
        itemLabel: "Hoạt động",
        template: [],
        items: [
          {
            id: "hd1",
            title: "Hoạt động 1 · Tính chất của dãy tỉ số bằng nhau · 10 phút",
            children: [
              { kind: "table", id: "t-hd1", label: "Tiến trình", allowAddRows: true,
                columns: [{ id: "c1", title: "Tg thực", hint: "" }, { id: "c2", title: "Nội dung", hint: "" }],
                rows: [{ id: "r1", label: null, cells: [tgFilled ? "10'" : "", `Ví dụ 1${sanPham ? ". Sản phẩm cần đạt: HS giải đúng" : ""}`] }] },
            ],
          },
          {
            id: "hd2",
            title: "Hoạt động 2 · Luyện tập · 35 phút",
            children: [
              { kind: "table", id: "t-hd2", label: "Tiến trình", allowAddRows: true,
                columns: [{ id: "c1", title: "Tg thực", hint: "" }, { id: "c2", title: "Nội dung", hint: "" }],
                rows: [{ id: "r2", label: null, cells: [tgFilled ? "35'" : "", `Bài 1, 2, 3${sanPham ? ". Sản phẩm cần đạt: bài làm trên vở" : ""}`] }] },
            ],
          },
        ],
      },
    ],
  };
}

describe("indexCustomPlan", () => {
  it("nhận ra từng mục, từng hoạt động và từng cột bảng", () => {
    const index = indexCustomPlan(plan());
    expect(index.slots.map((s) => s.id)).toContain("f-tailieu");
    expect(index.activities.map((a) => a.id)).toEqual(["hd1", "hd2"]);
    expect(index.columns.find((c) => c.key === "tg thực")).toMatchObject({ filled: 0, total: 2 });
  });

  it("cộng thời lượng đọc được từ nhãn các hoạt động", () => {
    expect(indexCustomPlan(plan()).activityMinutes).toBe(45);
  });

  it("gắn nhãn mục theo đường dẫn để giáo viên biết đang nói tới chỗ nào", () => {
    const index = indexCustomPlan(plan());
    expect(index.slots.find((s) => s.id === "f-tailieu")?.label).toBe("I. THÔNG TIN CHUNG › 3. Tài liệu dạy học");
  });
});

describe("kho phép kiểm", () => {
  const index = () => indexCustomPlan(plan());

  it("notEmpty đọc đúng mục được trỏ tới", () => {
    expect(RULES.notEmpty!.run(index(), { slot: "f-tailieu" })).toBe(true);
    expect(RULES.notEmpty!.run(indexCustomPlan(plan({ hocLieu: "" })), { slot: "f-tailieu" })).toBe(false);
  });

  it("allColumnFilled chỉ đạt khi mọi ô của cột đã điền", () => {
    expect(RULES.allColumnFilled!.run(index(), { column: "Tg thực" })).toBe(false);
    expect(RULES.allColumnFilled!.run(indexCustomPlan(plan({ tgFilled: true })), { column: "Tg thực" })).toBe(true);
  });

  it("everyActivityHas đòi MỌI hoạt động chứ không phải một cái", () => {
    expect(RULES.everyActivityHas!.run(index(), { words: ["sản phẩm"] })).toBe(false);
    expect(RULES.everyActivityHas!.run(indexCustomPlan(plan({ sanPham: true })), { words: ["sản phẩm"] })).toBe(true);
  });

  it("durationSum so tổng thời lượng hoạt động với số phút của tiết", () => {
    expect(RULES.durationSum!.run(index(), { number: 10 })).toBe(true);
    expect(RULES.durationSum!.run(indexCustomPlan(plan({ minutes: 90 })), { number: 10 })).toBe(false);
  });

  it("minBullets đếm gạch đầu dòng thật", () => {
    expect(RULES.minBullets!.run(index(), { slot: "f-muctieu", number: 3 })).toBe(true);
    expect(RULES.minBullets!.run(index(), { slot: "f-muctieu", number: 4 })).toBe(false);
  });
});

const RUBRIC: LessonRubricV1 = {
  schemaVersion: "lesson-rubric-v1",
  groups: [
    {
      id: "g1",
      name: "Tiến trình",
      checks: [
        { kind: "rule", id: "c-tg", label: "Điền đủ cột Tg thực", points: 60, rule: "allColumnFilled", args: { column: "Tg thực" } },
        { kind: "ai", id: "c-ai", label: "Chuỗi hoạt động có dẫn tới mục tiêu không", points: 40 },
      ],
    },
  ],
};

describe("scoreRubric", () => {
  it("chưa chấm AI thì phần AI bằng 0 và báo rõ là đang chờ", () => {
    const report = scoreRubric(indexCustomPlan(plan()), RUBRIC);
    expect(report.awaitingAi).toBe(true);
    expect(report.groups[0]!.aiPoints).toBe(0);
    expect(report.ruleTotal).toBe(0);
  });

  it("giáo viên tự sửa nội dung là điểm máy chấm đổi ngay, không cần gọi AI", () => {
    const before = scoreRubric(indexCustomPlan(plan()), RUBRIC).ruleTotal;
    const after = scoreRubric(indexCustomPlan(plan({ tgFilled: true })), RUBRIC).ruleTotal;
    expect(before).toBe(0);
    expect(after).toBe(100);
  });

  it("kẹp điểm AI trong khoảng cho phép, bỏ qua id lạ", () => {
    const report = scoreRubric(indexCustomPlan(plan({ tgFilled: true })), RUBRIC, { "c-ai": 999, "khong-co-that": 50 });
    expect(report.groups[0]!.aiPoints).toBe(40);
    expect(report.total).toBe(100);
    expect(report.awaitingAi).toBe(false);
  });

  it("nói rõ máy kiểm bằng cách nào, để giáo viên không phải đoán", () => {
    const report = scoreRubric(indexCustomPlan(plan()), RUBRIC);
    expect(report.groups[0]!.checks[0]!.how).toContain("Tg thực");
  });
});

describe("parseLessonRubric", () => {
  it("nhận ba bộ mẫu của hệ thống", () => {
    for (const rubric of BUILTIN_RUBRICS) {
      expect(parseLessonRubric(rubric.definition).ok, rubric.key).toBe(true);
    }
  });

  it("từ chối phép kiểm không có trong kho", () => {
    const bad = { schemaVersion: "lesson-rubric-v1", groups: [{ id: "g", name: "G", checks: [{ kind: "rule", id: "c", label: "x", points: 10, rule: "khong-ton-tai", args: {} }] }] };
    expect(parseLessonRubric(bad).ok).toBe(false);
  });

  it("từ chối hai mục kiểm trùng id — điểm AI sẽ không biết gắn vào đâu", () => {
    const dup = {
      schemaVersion: "lesson-rubric-v1",
      groups: [{ id: "g", name: "G", checks: [
        { kind: "ai", id: "same", label: "a", points: 10 },
        { kind: "ai", id: "same", label: "b", points: 10 },
      ] }],
    };
    expect(parseLessonRubric(dup).ok).toBe(false);
  });
});

describe("qualityLevel", () => {
  it("xếp mức theo thang bốn mức quen thuộc với tổ chuyên môn", () => {
    expect(qualityLevel(92).level).toBe(4);
    expect(qualityLevel(72).level).toBe(3);
    expect(qualityLevel(55).level).toBe(2);
    expect(qualityLevel(30).level).toBe(1);
  });
});

describe("tiêu chí học liệu nhận nhiều cách viết", () => {
  it("giáo án ghi “Tài liệu dạy học” vẫn đạt, kể cả khi chữ có dấu tổ hợp", async () => {
    const { RULES } = await import("../src/lesson-quality/rules.js");
    const words = ["học liệu", "thiết bị", "tài liệu", "đồ dùng", "chuẩn bị"];
    const index = (text: string) => ({ text, slots: [], activities: [], durationMinutes: 45 }) as never;
    expect(RULES.docContainsAny!.run(index("3. Tài liệu dạy học: SGK, slide"), { words })).toBe(true);
    expect(RULES.docContainsAny!.run(index("3. Tài liệu dạy học".normalize("NFD")), { words })).toBe(true);
    expect(RULES.docContainsAny!.run(index("Chỉ có mục tiêu"), { words })).toBe(false);
    // Luật "tất cả" giữ nguyên nghĩa cũ cho các bộ giáo viên đã tự sao chép.
    expect(RULES.docContains!.run(index("Tài liệu dạy học"), { words: ["tài liệu", "thiết bị"] })).toBe(false);
  });
});
