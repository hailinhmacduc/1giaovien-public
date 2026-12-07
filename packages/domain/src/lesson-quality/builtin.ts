import { LESSON_RUBRIC_SCHEMA_VERSION, type LessonRubricV1 } from "./rubric.js";

/**
 * Ba bộ tiêu chuẩn mẫu của hệ thống.
 *
 * Giáo viên chọn một bộ rồi bấm "Tạo bản riêng" để sửa theo form của trường
 * mình. Bộ mẫu để nguyên, không ai ghi đè được — nếu không, một giáo viên sửa
 * là cả nước đổi theo.
 *
 * Các mục kiểm trỏ tới mục nào trong giáo án (`args.slot`) thì phải gán sau,
 * lúc gắn bộ tiêu chuẩn vào một form cụ thể: mỗi trường đặt tên mục một kiểu.
 * Bộ mẫu vì thế chỉ dùng những phép kiểm không cần biết tên mục.
 */

export interface BuiltinRubric {
  key: string;
  name: string;
  description: string;
  definition: LessonRubricV1;
}

export const BUILTIN_RUBRICS: BuiltinRubric[] = [
  {
    key: "cv5512",
    name: "Công văn 5512 — Kế hoạch bài dạy",
    description: "Dùng cho giáo án có cấu trúc a) Mục tiêu – b) Nội dung – c) Sản phẩm – d) Tổ chức thực hiện.",
    definition: {
      schemaVersion: LESSON_RUBRIC_SCHEMA_VERSION,
      groups: [
        {
          id: "cv5512-tiep-can",
          name: "Chuỗi hoạt động học",
          checks: [
            { kind: "rule", id: "cv5512-du-pha", label: "Có đủ khởi động, hình thành kiến thức, luyện tập, vận dụng", points: 25, rule: "docContains", args: { words: ["khởi động", "luyện tập", "vận dụng"] } },
            { kind: "rule", id: "cv5512-thoi-luong", label: "Tổng thời lượng các hoạt động khớp số tiết", points: 20, rule: "durationSum", args: { number: 10 } },
            { kind: "rule", id: "cv5512-to-chuc", label: "Mỗi hoạt động nêu cách tổ chức thực hiện", points: 15, rule: "everyActivityHas", args: { words: ["tổ chức thực hiện", "chuyển giao"] } },
            { kind: "ai", id: "cv5512-dan-toi-muc-tieu", label: "Chuỗi hoạt động có thật sự dẫn tới mục tiêu bài học không", points: 40 },
          ],
        },
        {
          id: "cv5512-muc-tieu",
          name: "Mục tiêu – nội dung – sản phẩm",
          checks: [
            { kind: "rule", id: "cv5512-san-pham", label: "Mỗi hoạt động nêu sản phẩm cần đạt", points: 30, rule: "everyActivityHas", args: { words: ["sản phẩm"] } },
            { kind: "rule", id: "cv5512-dong-tu", label: "Mục tiêu không dùng “hiểu được”, “nắm được”", points: 20, rule: "docContains", args: { words: ["mục tiêu"] } },
            { kind: "ai", id: "cv5512-ro-rang", label: "Nhiệm vụ mô tả có đủ rõ để học sinh làm được ngay không", points: 30 },
            { kind: "ai", id: "cv5512-chinh-xac", label: "Nội dung chuyên môn có chính xác không", points: 20 },
          ],
        },
        {
          id: "cv5512-hoc-lieu",
          name: "Thiết bị dạy học và học liệu",
          checks: [
            { kind: "rule", id: "cv5512-co-hoc-lieu", label: "Có nêu thiết bị dạy học và học liệu", points: 30, rule: "docContainsAny", args: { words: ["học liệu", "thiết bị", "tài liệu", "đồ dùng", "chuẩn bị"] } },
            { kind: "rule", id: "cv5512-gan-hoat-dong", label: "Học liệu được nhắc lại trong tiến trình", points: 30, rule: "everyActivityHas", args: { words: ["phiếu", "sgk", "slide", "bảng"] } },
            { kind: "ai", id: "cv5512-kha-thi", label: "Học liệu có khả thi với điều kiện lớp học thực tế không", points: 40 },
          ],
        },
        {
          id: "cv5512-danh-gia",
          name: "Kiểm tra, đánh giá",
          checks: [
            { kind: "rule", id: "cv5512-cong-cu", label: "Có công cụ đánh giá: rubric, thang điểm hoặc phiếu quan sát", points: 35, rule: "docContains", args: { words: ["đánh giá"] } },
            { kind: "rule", id: "cv5512-ket-luan", label: "Mỗi hoạt động có bước kết luận, nhận định", points: 25, rule: "everyActivityHas", args: { words: ["kết luận", "nhận định", "chốt"] } },
            { kind: "ai", id: "cv5512-do-dung-muc-tieu", label: "Cách đánh giá có đo đúng mục tiêu đã đặt không", points: 40 },
          ],
        },
      ],
    },
  },

  {
    key: "cv5555",
    name: "Công văn 5555 — Tiêu chí phân tích kế hoạch bài dạy",
    description: "Bốn tiêu chí tổ chuyên môn dùng khi dự giờ và chấm kế hoạch bài dạy.",
    definition: {
      schemaVersion: LESSON_RUBRIC_SCHEMA_VERSION,
      groups: [
        {
          id: "cv5555-tc1",
          name: "Tiêu chí 1 · Mức độ phù hợp của chuỗi hoạt động học",
          checks: [
            { kind: "rule", id: "cv5555-tc1-thoi-luong", label: "Tổng thời lượng các hoạt động khớp số tiết", points: 35, rule: "durationSum", args: { number: 10 } },
            { kind: "rule", id: "cv5555-tc1-du-pha", label: "Có đủ các pha của một tiết học", points: 25, rule: "docContains", args: { words: ["khởi động", "luyện tập"] } },
            { kind: "ai", id: "cv5555-tc1-phu-hop", label: "Chuỗi hoạt động có phù hợp mục tiêu, nội dung và phương pháp đã chọn không", points: 40 },
          ],
        },
        {
          id: "cv5555-tc2",
          name: "Tiêu chí 2 · Mức độ rõ ràng của mục tiêu, nội dung, sản phẩm",
          checks: [
            { kind: "rule", id: "cv5555-tc2-san-pham", label: "Mỗi hoạt động nêu sản phẩm cần đạt", points: 35, rule: "everyActivityHas", args: { words: ["sản phẩm"] } },
            { kind: "rule", id: "cv5555-tc2-muc-tieu", label: "Có mục tiêu bài học viết thành ý rõ ràng", points: 25, rule: "docContains", args: { words: ["mục tiêu"] } },
            { kind: "ai", id: "cv5555-tc2-ro", label: "Nhiệm vụ học tập có đủ rõ để học sinh làm được ngay không", points: 40 },
          ],
        },
        {
          id: "cv5555-tc3",
          name: "Tiêu chí 3 · Mức độ phù hợp của thiết bị và học liệu",
          checks: [
            { kind: "rule", id: "cv5555-tc3-co", label: "Có nêu thiết bị dạy học và học liệu", points: 60, rule: "docContainsAny", args: { words: ["học liệu", "thiết bị", "tài liệu", "đồ dùng", "chuẩn bị"] } },
            { kind: "ai", id: "cv5555-tc3-phu-hop", label: "Thiết bị và học liệu có phục vụ đúng hoạt động đã viết không", points: 40 },
          ],
        },
        {
          id: "cv5555-tc4",
          name: "Tiêu chí 4 · Mức độ hợp lý của phương án kiểm tra, đánh giá",
          checks: [
            { kind: "rule", id: "cv5555-tc4-cong-cu", label: "Có công cụ đánh giá cụ thể", points: 60, rule: "docContains", args: { words: ["đánh giá"] } },
            { kind: "ai", id: "cv5555-tc4-hop-ly", label: "Phương án đánh giá có đo đúng mục tiêu và có đánh giá trong quá trình không", points: 40 },
          ],
        },
      ],
    },
  },

  {
    key: "tu-do",
    name: "Form tự do — rà nhanh",
    description: "Dùng cho mọi form. Chỉ kiểm những thứ giáo án nào cũng cần, không bám văn bản nào.",
    definition: {
      schemaVersion: LESSON_RUBRIC_SCHEMA_VERSION,
      groups: [
        {
          id: "tu-do-day-du",
          name: "Đầy đủ",
          checks: [
            { kind: "rule", id: "tu-do-muc-tieu", label: "Có mục tiêu bài học", points: 30, rule: "docContains", args: { words: ["mục tiêu"] } },
            { kind: "rule", id: "tu-do-hoc-lieu", label: "Có nêu học liệu, thiết bị", points: 30, rule: "docContainsAny", args: { words: ["học liệu", "thiết bị", "tài liệu", "đồ dùng", "chuẩn bị"] } },
            { kind: "ai", id: "tu-do-dung-duoc", label: "Giáo án có dùng để dạy được ngay không", points: 40 },
          ],
        },
        {
          id: "tu-do-ro-rang",
          name: "Rõ ràng",
          checks: [
            { kind: "rule", id: "tu-do-san-pham", label: "Mọi hoạt động nêu sản phẩm cần đạt", points: 30, rule: "everyActivityHas", args: { words: ["sản phẩm"] } },
            { kind: "rule", id: "tu-do-thoi-luong", label: "Tổng thời lượng khớp số phút của tiết", points: 30, rule: "durationSum", args: { number: 15 } },
            { kind: "ai", id: "tu-do-dien-dat", label: "Diễn đạt có rõ, không lỗi chính tả, không sai kiến thức không", points: 40 },
          ],
        },
      ],
    },
  },
];

export function builtinRubric(key: string): BuiltinRubric | null {
  return BUILTIN_RUBRICS.find((rubric) => rubric.key === key) ?? null;
}
