import { describe, expect, it } from "vitest";

import {
  derivePhysicalLessonPageMap,
  deriveReviewedFinalLessonPageEnd,
  deriveReviewedLessonPageRanges,
} from "../lib/textbooks/physical-lesson-page-map.js";

describe("derivePhysicalLessonPageMap", () => {
  it("maps a lesson from its physical PDF heading and never trusts the printed table-of-contents number", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [{ lessonId: "lesson-1", lessonTitle: "Bài 10. Phương sai và độ lệch chuẩn" }],
      pages: [
        { pdfPageNumber: 6, headingText: "MỤC LỤC Bài 10. Phương sai và độ lệch chuẩn 80" },
        { pdfPageNumber: 82, headingText: "BÀI 10 PHƯƠNG SAI VÀ ĐỘ LỆCH CHUẨN" },
      ],
    });

    expect(result).toEqual({
      matches: [{ lessonId: "lesson-1", pageStart: 82 }],
      unresolvedLessonIds: [],
    });
  });

  it("fails closed when a lesson title appears only in the table of contents", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [{ lessonId: "lesson-1", lessonTitle: "Bài 10. Phương sai và độ lệch chuẩn" }],
      pages: [{ pdfPageNumber: 6, headingText: "MỤC LỤC Bài 10. Phương sai và độ lệch chuẩn 80" }],
    });

    expect(result).toEqual({ matches: [], unresolvedLessonIds: ["lesson-1"] });
  });

  it("uses the beginning of the physical page and rejects a title mentioned later in guide text", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [{ lessonId: "lesson-12", lessonTitle: "Bài 12. Tích phân" }],
      pages: [
        {
          pdfPageNumber: 4,
          headingText: "HƯỚNG DẪN SỬ DỤNG SÁCH",
          sourceText: `${"HƯỚNG DẪN SỬ DỤNG SÁCH ".repeat(30)}Tích phân được giới thiệu ở phần sau.`,
        },
        {
          pdfPageNumber: 5,
          headingText: "GIỚI THIỆU",
          sourceText: "GIỚI THIỆU\nMỤC LỤC\nBài 12. Tích phân 12",
        },
        {
          pdfPageNumber: 14,
          headingText: "THUẬT NGỮ - Tích phân",
          sourceText: "THUẬT NGỮ\nTích phân\nHãy tính diện tích hình phẳng.",
        },
      ],
    });

    expect(result).toEqual({
      matches: [{ lessonId: "lesson-12", pageStart: 14 }],
      unresolvedLessonIds: [],
    });
  });

  it("fails closed when a distinctive title has more than one physical-page candidate", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [{ lessonId: "lesson-1", lessonTitle: "Bài 1. Nguyên hàm" }],
      pages: [
        { pdfPageNumber: 6, headingText: "NGUYÊN HÀM", sourceText: "NGUYÊN HÀM\nNội dung bài học" },
        { pdfPageNumber: 7, headingText: "NGUYÊN HÀM", sourceText: "NGUYÊN HÀM\nVí dụ mở đầu" },
      ],
    });

    expect(result).toEqual({ matches: [], unresolvedLessonIds: ["lesson-1"] });
  });

  it("uses a PDF offset only when two physical headings confirm the same contents-page offset", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [
        { lessonId: "lesson-11", lessonTitle: "Bài 11. Nguyên hàm" },
        { lessonId: "lesson-12", lessonTitle: "Bài 12. Tích phân" },
        { lessonId: "lesson-13", lessonTitle: "Bài 13. Ứng dụng hình học của tích phân" },
      ],
      pages: [
        {
          pdfPageNumber: 5,
          headingText: "MỤC LỤC",
          sourceText: "MỤC LỤC Bài 11. Nguyên hàm 4 Bài 12. Tích phân 12 Bài 13. Ứng dụng hình học của tích phân 19",
        },
        { pdfPageNumber: 6, headingText: "NGUYÊN HÀM", sourceText: "CHƯƠNG IV NGUYÊN HÀM" },
        { pdfPageNumber: 14, headingText: "TÍCH PHÂN", sourceText: "THUẬT NGỮ TÍCH PHÂN" },
        { pdfPageNumber: 21, headingText: "ỨNG DỤNG", sourceText: "ỨNG DỤNG HÌNH HỌC CỦA TÍCH PHÂN" },
        { pdfPageNumber: 22, headingText: "Luyện tập", sourceText: "TÍCH PHÂN trong bài luyện tập" },
      ],
    });

    expect(result).toEqual({
      matches: [
        { lessonId: "lesson-11", pageStart: 6 },
        { lessonId: "lesson-12", pageStart: 14 },
        { lessonId: "lesson-13", pageStart: 21 },
      ],
      unresolvedLessonIds: [],
    });
  });

  it("fails closed for an out-of-order contents entry instead of crossing into an earlier lesson", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [
        { lessonId: "lesson-1", lessonTitle: "Bài 1. Nguyên hàm" },
        { lessonId: "lesson-2", lessonTitle: "Bài 2. Tích phân" },
        { lessonId: "lesson-3", lessonTitle: "Bài 3. Xác suất" },
      ],
      pages: [
        { pdfPageNumber: 5, headingText: "MỤC LỤC", sourceText: "MỤC LỤC Bài 1. Nguyên hàm 10 Bài 2. Tích phân 12 Bài 3. Xác suất 8" },
        { pdfPageNumber: 12, headingText: "NGUYÊN HÀM", sourceText: "NGUYÊN HÀM" },
        { pdfPageNumber: 14, headingText: "TÍCH PHÂN", sourceText: "TÍCH PHÂN" },
        { pdfPageNumber: 20, headingText: "XÁC SUẤT", sourceText: "XÁC SUẤT" },
      ],
    });

    expect(result).toEqual({
      matches: [
        { lessonId: "lesson-1", pageStart: 12 },
        { lessonId: "lesson-2", pageStart: 14 },
      ],
      unresolvedLessonIds: ["lesson-3"],
    });
  });

  it("prefers an earlier physical heading when OCR corrupts a contents-page number upward", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [
        { lessonId: "lesson-1", lessonTitle: "Bài 1. Nguyên hàm" },
        { lessonId: "lesson-2", lessonTitle: "Bài 2. Tích phân" },
        { lessonId: "lesson-3", lessonTitle: "Bài 3. Xác suất có điều kiện" },
      ],
      pages: [
        { pdfPageNumber: 5, headingText: "MỤC LỤC", sourceText: "MỤC LỤC Bài 1. Nguyên hàm 4 Bài 2. Tích phân 12 Bài 3. Xác suất có điều kiện 84" },
        { pdfPageNumber: 6, headingText: "NGUYÊN HÀM", sourceText: "NGUYÊN HÀM" },
        { pdfPageNumber: 14, headingText: "TÍCH PHÂN", sourceText: "TÍCH PHÂN" },
        { pdfPageNumber: 66, headingText: "XÁC SUẤT", sourceText: "XÁC SUẤT CÓ ĐIỀU KIỆN" },
      ],
    });

    expect(result).toEqual({
      matches: [
        { lessonId: "lesson-1", pageStart: 6 },
        { lessonId: "lesson-2", pageStart: 14 },
        { lessonId: "lesson-3", pageStart: 66 },
      ],
      unresolvedLessonIds: [],
    });
  });

  it("uses a corpus-supported catalog offset, ignores an implicit contents page, and recovers one missing numbered start", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [
        { lessonId: "lesson-1", lessonTitle: "Bài 1. Tính đơn điệu và cực trị của hàm số", pageStart: 5 },
        { lessonId: "lesson-2", lessonTitle: "Bài 2. Giá trị lớn nhất và giá trị nhỏ nhất của hàm số", pageStart: 15 },
        { lessonId: "chapter-1-review", lessonTitle: "Bài tập cuối chương I", pageStart: 42 },
        { lessonId: "chapter-2-review", lessonTitle: "Bài tập cuối chương II", pageStart: 73 },
        { lessonId: "lesson-10", lessonTitle: "Bài 10. Phương sai và độ lệch chuẩn", pageStart: null },
      ],
      pages: [
        {
          pdfPageNumber: 6,
          headingText: "CHƯƠNG I",
          sourceText: "Bài 1. Tính đơn điệu 5 Bài 2. Giá trị lớn nhất 15 Bài 10. Phương sai 80 Bài tập cuối chương I 42 Bài tập cuối chương II 73",
        },
        { pdfPageNumber: 7, headingText: "ỨNG DỤNG ĐẠO HÀM", sourceText: "TÍNH ĐƠN ĐIỆU VÀ CỰC TRỊ CỦA HÀM SỐ" },
        { pdfPageNumber: 17, headingText: "GIÁ TRỊ LỚN NHẤT", sourceText: "GIÁ TRỊ LỚN NHẤT VÀ GIÁ TRỊ NHỎ NHẤT CỦA HÀM SỐ" },
        { pdfPageNumber: 44, headingText: "BÀI TẬP CUỐI CHƯƠNG I", sourceText: "BÀI TẬP CUỐI CHƯƠNG I" },
        { pdfPageNumber: 75, headingText: "BÀI TẬP CUỐI CHƯƠNG II", sourceText: "BÀI TẬP CUỐI CHƯƠNG II" },
        { pdfPageNumber: 82, headingText: "Bài 10 PHƯƠNG SAI", sourceText: "Bài 10 PHƯƠNG SAI VÀ ĐỘ LỆCH CHUẨN" },
      ],
    });

    expect(result).toEqual({
      matches: [
        { lessonId: "lesson-1", pageStart: 7 },
        { lessonId: "lesson-2", pageStart: 17 },
        { lessonId: "chapter-1-review", pageStart: 44 },
        { lessonId: "chapter-2-review", pageStart: 75 },
        { lessonId: "lesson-10", pageStart: 82 },
      ],
      unresolvedLessonIds: [],
    });
  });

  it("does not treat the Roman numeral for chapter I as a prefix match for chapter II", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [{ lessonId: "chapter-1-review", lessonTitle: "Bài tập cuối chương I" }],
      pages: [{ pdfPageNumber: 75, headingText: "BÀI TẬP CUỐI CHƯƠNG II" }],
    });

    expect(result).toEqual({ matches: [], unresolvedLessonIds: ["chapter-1-review"] });
  });

  it("does not accept a catalog page start unless other physical headings establish its PDF offset", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [{ lessonId: "lesson-1", lessonTitle: "Bài 1. Nguyên hàm", pageStart: 10 }],
      pages: [{ pdfPageNumber: 12, headingText: "NỘI DUNG KHÔNG KHỚP" }],
    });

    expect(result).toEqual({ matches: [], unresolvedLessonIds: ["lesson-1"] });
  });

  it("recovers a unique numbered heading when OCR noise splits the lesson title", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [{ lessonId: "lesson-10", lessonTitle: "Bài 10. Phương sai và độ lệch chuẩn" }],
      pages: [{
        pdfPageNumber: 82,
        headingText: "Bài 10 PHƯƠNG SAI = -. na VÀ ĐỘ LỆCH CHUẨN",
      }],
    });

    expect(result).toEqual({
      matches: [{ lessonId: "lesson-10", pageStart: 82 }],
      unresolvedLessonIds: [],
    });
  });

  it("fails closed when a numbered lesson heading occurs at more than one physical page opening", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [{ lessonId: "lesson-10", lessonTitle: "Bài 10. Phương sai và độ lệch chuẩn" }],
      pages: [
        { pdfPageNumber: 81, headingText: "Bài 10 PHƯƠNG SAI x VÀ ĐỘ LỆCH CHUẨN" },
        { pdfPageNumber: 82, headingText: "Bài 10 PHƯƠNG SAI VÀ ĐỘ LỆCH CHUẨN" },
      ],
    });

    expect(result).toEqual({ matches: [], unresolvedLessonIds: ["lesson-10"] });
  });

  it("does not let a bare exercise label override a corpus-supported lesson start", () => {
    const result = derivePhysicalLessonPageMap({
      lessons: [
        { lessonId: "lesson-1", lessonTitle: "Bài 1. Nguyên hàm", pageStart: 4 },
        { lessonId: "lesson-2", lessonTitle: "Bài 2. Tích phân", pageStart: 12 },
        { lessonId: "lesson-10", lessonTitle: "Bài 10. Phương sai và độ lệch chuẩn", pageStart: 80 },
      ],
      pages: [
        { pdfPageNumber: 6, headingText: "NGUYÊN HÀM", sourceText: "NGUYÊN HÀM" },
        { pdfPageNumber: 14, headingText: "TÍCH PHÂN", sourceText: "TÍCH PHÂN" },
        { pdfPageNumber: 77, headingText: "Bài 10", sourceText: "Bài 10\nTính phương sai của mẫu số liệu sau." },
        { pdfPageNumber: 82, headingText: "Bài 10 PHƯƠNG SAI VÀ ĐỘ LỆCH CHUẨN" },
      ],
    });

    expect(result).toEqual({
      matches: [
        { lessonId: "lesson-1", pageStart: 6 },
        { lessonId: "lesson-2", pageStart: 14 },
        { lessonId: "lesson-10", pageStart: 82 },
      ],
      unresolvedLessonIds: [],
    });
  });
});

describe("deriveReviewedFinalLessonPageEnd", () => {
  it("uses one exact reviewed lesson-unit range as the final physical boundary", () => {
    expect(deriveReviewedFinalLessonPageEnd({
      lessonTitle: "Bài 10. Phương sai và độ lệch chuẩn",
      physicalPageStart: 82,
      pageCount: 104,
      reviewedUnits: [
        { title: "Bài 10. Phương sai và độ lệch chuẩn", pageStart: 82, pageEnd: 86 },
      ],
    })).toBe(86);
  });

  it("fails closed without a uniquely title-matched reviewed end boundary", () => {
    expect(deriveReviewedFinalLessonPageEnd({
      lessonTitle: "Bài 10. Phương sai và độ lệch chuẩn",
      physicalPageStart: 82,
      pageCount: 104,
      reviewedUnits: [
        { title: "Đáp án và hướng dẫn", pageStart: 82, pageEnd: 104 },
      ],
    })).toBeNull();

    expect(deriveReviewedFinalLessonPageEnd({
      lessonTitle: "Bài 10. Phương sai và độ lệch chuẩn",
      physicalPageStart: 82,
      pageCount: 104,
      reviewedUnits: [
        { title: "Bài 10. Phương sai và độ lệch chuẩn", pageStart: 82, pageEnd: 86 },
        { title: "Bài 10. Phương sai và độ lệch chuẩn", pageStart: 82, pageEnd: 104 },
      ],
    })).toBeNull();
  });
});

describe("deriveReviewedLessonPageRanges", () => {
  const lessons = [
    { lessonId: "lesson-9", lessonTitle: "Bài 9. Khoảng biến thiên" },
    { lessonId: "lesson-10", lessonTitle: "Bài 10. Phương sai và độ lệch chuẩn" },
  ];
  const matches = [
    { lessonId: "lesson-9", pageStart: 75 },
    { lessonId: "lesson-10", pageStart: 82 },
  ];

  it("derives intermediate ends from the next start and the final end only from reviewed structure", () => {
    expect(deriveReviewedLessonPageRanges({
      lessons,
      matches,
      pageCount: 104,
      reviewedUnits: [{ title: lessons[1]!.lessonTitle, pageStart: 82, pageEnd: 86 }],
    })).toEqual([
      { lessonId: "lesson-9", pageStart: 75, pageEnd: 81 },
      { lessonId: "lesson-10", pageStart: 82, pageEnd: 86 },
    ]);
  });

  it("never substitutes the PDF page count when final reviewed evidence is absent", () => {
    expect(deriveReviewedLessonPageRanges({
      lessons,
      matches,
      pageCount: 104,
      reviewedUnits: [],
    })).toBeNull();
  });
});
