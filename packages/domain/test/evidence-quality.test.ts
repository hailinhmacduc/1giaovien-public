import { describe, it, expect } from "vitest";
import {
  filterTeachableEvidence,
  isNonTeachingEvidenceText,
} from "../src/textbooks/evidence-quality.js";

// Shapes observed in the production SGK corpus, reproduced synthetically. Kept
// here so a future tweak to the thresholds still has to reject exactly these.
const BROWSER_PRINT_PAGE = "5/5/23, 4:58 PM about:blank about:blank 6/125";
const TABLE_OF_CONTENTS =
  "11 PHÉP CỘNG, PHÉP TRỪ PHÂN SỐ 74 Bài 60. Phép cộng phân số 74\n" +
  "Bài 61. Phép trừ phân số 80\n" +
  "Bài 62. Luyện tập chung 83\n" +
  "12 PHÉP NHÂN, PHÉP CHIA PHÂN SỐ 86\n" +
  "Bài 63. Phép nhân phân số 86\n" +
  "Bài 64. Phép chia phân số 91\n" +
  "Bài 65. Tìm phân số của một số 95";
const REAL_LESSON_PAGE =
  "Muốn nhân một số có nhiều chữ số với số có một chữ số, ta đặt tính rồi nhân lần lượt " +
  "từ phải sang trái. Ví dụ: 235 x 7 = 1645. Khi tích của một lần nhân lớn hơn 9 thì ta " +
  "viết chữ số hàng đơn vị và nhớ sang hàng tiếp theo.";
const DENSE_MATHS_PAGE =
  "Tính: a) 211 x 3 = 633; b) 342 x 2 = 684; c) 1213 x 3 = 3639; d) 2415 x 4 = 9660. " +
  "Đặt tính rồi tính, chú ý viết thẳng cột và nhớ đúng.";

// The exact shape the Toán 4 tập 2 mục lục reached retrieval as: OCR turned
// "Bài 60" into "Bồi ó0" and "Phép trừ" into "Phép từ", so a heading-count rule
// only matched three of fourteen entries. The ascending page numbers survive.
const OCR_MANGLED_CONTENTS =
  "-— 11 PHÉP CỘNG, PHÉP TRỪ PHÂN SỐ 74 v Bài ó0. Phép cộng phân số 74 c Bồi 61. Phép từ phân số 80 " +
  "x;_ Bòi ó2. Luyện tập chung 83 12 PHÉP NHÂN, PHÉP CHIA PHÂN SỐ 86 c Bồi ó3. Phép nhôn phân số 8é " +
  "II | Bòi ó4. Phép chia phân số 9 [L Bài ó5. Tìm phôn số của một số 95 l Bồi 6ó. Luyện lập chung 98 " +
  "18 ÔN TẬP CUỐI NĂM 102 [L Bài ó7. Ôn lập số tự nhiên 102 | Bòi ó8. Ôn lập phép tính với số tự nhiên 105 " +
  "[Í. Bồi ó9. Ôn tập phân số 107 lI | Bài 70. Ôn tập phép tính với phôn số 110 x;_=Ễ Bòi 71. Ôn lập hình học " +
  "và đo lường 112 [L Bài 72. Ôn tập mộ! số yếu tố thống kê và xác suốt 114 x;_=ẽ Bài 73. Ôn tập chung 116";

describe("SGK evidence content filter", () => {
  it("rejects a browser print header captured as a page", () => {
    expect(isNonTeachingEvidenceText(BROWSER_PRINT_PAGE)).toBe(true);
  });
  it("rejects a table of contents", () => {
    expect(isNonTeachingEvidenceText(TABLE_OF_CONTENTS)).toBe(true);
  });
  it("rejects an OCR-mangled contents page by its ascending page numbers", () => {
    expect(isNonTeachingEvidenceText(OCR_MANGLED_CONTENTS)).toBe(true);
  });
  it("rejects empty or whitespace-only evidence", () => {
    expect(isNonTeachingEvidenceText("   \n  ")).toBe(true);
  });
  it("keeps real lesson prose", () => {
    expect(isNonTeachingEvidenceText(REAL_LESSON_PAGE)).toBe(false);
  });
  it("keeps a digit-heavy exercise page", () => {
    expect(isNonTeachingEvidenceText(DENSE_MATHS_PAGE)).toBe(false);
  });
  it("keeps a short caption without judging its letter ratio", () => {
    expect(isNonTeachingEvidenceText("Hình 1. Sơ đồ 3 + 4 = 7")).toBe(false);
  });

  it("filters text evidence but passes non-text evidence through", () => {
    const kept = filterTeachableEvidence([
      { ref: "T1", kind: "text", text: TABLE_OF_CONTENTS },
      { ref: "T2", kind: "text", text: REAL_LESSON_PAGE },
      { ref: "V1", kind: "image", text: null },
      { ref: "F1", kind: "formula", text: "" },
    ]);
    expect(kept.map((item) => item.ref)).toEqual(["T2", "V1", "F1"]);
  });
});
