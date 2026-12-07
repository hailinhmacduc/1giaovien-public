import { findSlot, normalizeKey, type PlanIndex } from "./plan-index.js";

/**
 * Kho phép kiểm **tự động** (phần mềm làm được), tức là không cần đọc hiểu nội dung.
 *
 * Mỗi phép tự khai tham số của nó, để màn cài đặt bộ tiêu chuẩn tự dựng được
 * biểu mẫu — thêm một phép kiểm mới chỉ phải sửa đúng tệp này, không phải mò
 * vào giao diện sửa thêm một chỗ nữa.
 */

export type RuleParamKind = "slot" | "words" | "number" | "column";

export interface RuleParam {
  name: string;
  kind: RuleParamKind;
  label: string;
  /** Gợi ý điền sẵn trong màn cài đặt. */
  placeholder?: string;
}

export interface RuleArgs {
  slot?: string;
  words?: string[];
  number?: number;
  column?: string;
}

export interface RuleDefinition {
  id: string;
  /** Câu mô tả trong màn cài đặt, `…` là chỗ điền tham số. */
  label: string;
  params: RuleParam[];
  run(index: PlanIndex, args: RuleArgs): boolean;
  /** Câu giải thích hiện dưới mỗi mục kiểm, sau khi đã điền tham số. */
  describe(args: RuleArgs, slotName: (id: string) => string): string;
}

function slotText(index: PlanIndex, id: string | undefined): string {
  if (!id) return "";
  return findSlot(index, id)?.text ?? "";
}

/** So chữ không phân biệt hoa thường và cách gõ dấu (dựng sẵn hay tổ hợp — file Word có cả hai). */
function fold(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

function hasAny(haystack: string, words: readonly string[]): boolean {
  const text = fold(haystack);
  return words.some((word) => word.trim() && text.includes(fold(word.trim())));
}

function quote(words: readonly string[] = []): string {
  return words.map((word) => `“${word}”`).join(" hoặc ");
}

export const RULES: Record<string, RuleDefinition> = {
  always: {
    id: "always",
    label: "Đánh dấu đạt sẵn (mục kiểm thủ công)",
    params: [],
    run: () => true,
    describe: () => "Luôn tính là đạt — dùng cho tiêu chí tổ trưởng tự xác nhận",
  },

  notEmpty: {
    id: "notEmpty",
    label: "Mục … không được để trống",
    params: [{ name: "slot", kind: "slot", label: "Mục" }],
    run: (index, args) => slotText(index, args.slot).trim().length > 10,
    describe: (args, slotName) => `Tự động kiểm: “${slotName(args.slot ?? "")}” không để trống`,
  },

  containsAny: {
    id: "containsAny",
    label: "Mục … phải nhắc tới …",
    params: [
      { name: "slot", kind: "slot", label: "Mục" },
      { name: "words", kind: "words", label: "Một trong các từ", placeholder: "sản phẩm, kết luận" },
    ],
    run: (index, args) => hasAny(slotText(index, args.slot), args.words ?? []),
    describe: (args, slotName) => `Tự động kiểm: “${slotName(args.slot ?? "")}” có nhắc ${quote(args.words)}`,
  },

  notContains: {
    id: "notContains",
    label: "Mục … không được chứa …",
    params: [
      { name: "slot", kind: "slot", label: "Mục" },
      { name: "words", kind: "words", label: "Các từ cấm", placeholder: "hiểu được, nắm được" },
    ],
    run: (index, args) => !hasAny(slotText(index, args.slot), args.words ?? []),
    describe: (args, slotName) => `Tự động kiểm: “${slotName(args.slot ?? "")}” không chứa ${quote(args.words)}`,
  },

  minBullets: {
    id: "minBullets",
    label: "Mục … có ít nhất … gạch đầu dòng",
    params: [
      { name: "slot", kind: "slot", label: "Mục" },
      { name: "number", kind: "number", label: "Số gạch đầu dòng tối thiểu", placeholder: "3" },
    ],
    run: (index, args) => {
      const bullets = slotText(index, args.slot).match(/(^|\n)\s*[-+•*]/g)?.length ?? 0;
      return bullets >= (args.number ?? 1);
    },
    describe: (args, slotName) => `Tự động kiểm: “${slotName(args.slot ?? "")}” có ≥ ${args.number ?? 1} gạch đầu dòng`,
  },

  minWords: {
    id: "minWords",
    label: "Mục … dài từ … chữ trở lên",
    params: [
      { name: "slot", kind: "slot", label: "Mục" },
      { name: "number", kind: "number", label: "Số chữ tối thiểu", placeholder: "30" },
    ],
    run: (index, args) => slotText(index, args.slot).trim().split(/\s+/).filter(Boolean).length >= (args.number ?? 1),
    describe: (args, slotName) => `Tự động kiểm: “${slotName(args.slot ?? "")}” dài ≥ ${args.number ?? 1} chữ`,
  },

  everyActivityHas: {
    id: "everyActivityHas",
    label: "Mọi hoạt động phải nhắc tới …",
    params: [{ name: "words", kind: "words", label: "Một trong các từ", placeholder: "sản phẩm" }],
    run: (index, args) =>
      index.activities.length > 0 && index.activities.every((activity) => hasAny(activity.text, args.words ?? [])),
    describe: (args) => `Tự động kiểm: mọi hoạt động có nhắc ${quote(args.words)}`,
  },

  allColumnFilled: {
    id: "allColumnFilled",
    label: "Điền đủ cột … ở mọi bảng",
    params: [{ name: "column", kind: "column", label: "Tên cột", placeholder: "Tg thực" }],
    run: (index, args) => {
      const key = normalizeKey(args.column ?? "");
      const matches = index.columns.filter((column) => column.key === key);
      return matches.length > 0 && matches.every((column) => column.total > 0 && column.filled === column.total);
    },
    describe: (args) => `Tự động kiểm: cột “${args.column ?? ""}” đã điền hết`,
  },

  durationSum: {
    id: "durationSum",
    label: "Tổng thời lượng các hoạt động khớp số phút của tiết",
    params: [{ name: "number", kind: "number", label: "Sai số cho phép (%)", placeholder: "10" }],
    run: (index, args) => {
      if (index.activityMinutes === null || index.declaredMinutes <= 0) return false;
      const tolerance = (args.number ?? 10) / 100;
      const gap = Math.abs(index.activityMinutes - index.declaredMinutes) / index.declaredMinutes;
      return gap <= tolerance;
    },
    describe: (args) => `Tự động kiểm: tổng thời lượng hoạt động khớp số phút của tiết, sai số ±${args.number ?? 10}%`,
  },

  docContains: {
    id: "docContains",
    label: "Cả giáo án phải có tất cả …",
    params: [{ name: "words", kind: "words", label: "Tất cả các từ", placeholder: "(1c), (1d)" }],
    run: (index, args) => {
      const text = fold(index.text);
      const words = (args.words ?? []).filter((word) => word.trim());
      return words.length > 0 && words.every((word) => text.includes(fold(word.trim())));
    },
    describe: (args) => `Tự động kiểm: cả giáo án có ${(args.words ?? []).map((w) => `“${w}”`).join(" và ")}`,
  },

  docContainsAny: {
    id: "docContainsAny",
    label: "Cả giáo án có một trong …",
    params: [{ name: "words", kind: "words", label: "Một trong các từ", placeholder: "học liệu, thiết bị, tài liệu" }],
    run: (index, args) => hasAny(index.text, args.words ?? []),
    describe: (args) => `Tự động kiểm: cả giáo án có ${quote(args.words)}`,
  },
};

export const RULE_IDS = Object.keys(RULES);

export function isKnownRule(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(RULES, id);
}
