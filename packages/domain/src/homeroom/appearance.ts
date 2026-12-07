/**
 * Cách Sổ chủ nhiệm trông ra sao: ảnh vẽ tay của từng học sinh và màu chủ đạo
 * của lớp. Thuần logic, không chạm hạ tầng — phía web chỉ ghép tên tệp.
 */

/** Sáu tông giáo viên chọn được cho lớp mình. */
export const HOMEROOM_ACCENTS = ["rose", "green", "amber", "orange", "red", "blue"] as const;

export type HomeroomAccent = (typeof HOMEROOM_ACCENTS)[number];

/** Lớp chưa chọn gì thì dùng tông này. */
export const DEFAULT_HOMEROOM_ACCENT: HomeroomAccent = "blue";

export function isHomeroomAccent(value: unknown): value is HomeroomAccent {
  return typeof value === "string" && (HOMEROOM_ACCENTS as readonly string[]).includes(value);
}

/**
 * Mọi giá trị đọc từ DB đều phải đi qua đây trước khi thành tên class CSS.
 * Cột có `check` nhưng dữ liệu cũ hoặc migration lỡ tay vẫn có thể lọt giá trị
 * lạ, và giá trị lạ thì trang mất sạch màu chứ không phải chỉ sai tông.
 */
export function normalizeHomeroomAccent(value: unknown): HomeroomAccent {
  return isHomeroomAccent(value) ? value : DEFAULT_HOMEROOM_ACCENT;
}

/** Số ảnh trong bộ, nửa nữ nửa nam. */
export const HOMEROOM_AVATAR_COUNT = 12;

/**
 * Giới tính lấy từ `homeroom_students.gender`. Cột là `text` nên tầng dữ liệu
 * trả về `string | null`; nhận rộng ở đây rồi tự quy về "chưa khai" thay vì
 * bắt bảy chỗ gọi phải ép kiểu — ép kiểu chỉ giấu đi một giá trị lạ chứ không
 * làm nó biến mất.
 */
export type StudentGender = "male" | "female" | "other" | (string & {}) | null | undefined;

/**
 * Bộ tranh đánh số **lẻ là nữ, chẵn là nam** (`scripts/homeroom-illustrations`).
 * Sửa quy ước này là avatar của cả lớp lệch giới, nên đừng đánh số lại tệp.
 */
const GIRL_KEYS: readonly string[] = ["kid-01", "kid-03", "kid-05", "kid-07", "kid-09", "kid-11"];
const BOY_KEYS: readonly string[] = ["kid-02", "kid-04", "kid-06", "kid-08", "kid-10", "kid-12"];
const ALL_KEYS: readonly string[] = [...GIRL_KEYS, ...BOY_KEYS].sort();

function hash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Ảnh của một học sinh: cùng một em thì lúc nào cũng ra cùng một ảnh, và ảnh
 * luôn đúng giới tính em đó. Chưa khai giới tính (`null`/`other`) thì lấy trong
 * cả bộ — thà trung tính còn hơn đoán bừa rồi gán nhầm cho một đứa trẻ.
 */
export function avatarKeyFor(seed: string, gender: StudentGender): string {
  const pool = gender === "female" ? GIRL_KEYS : gender === "male" ? BOY_KEYS : ALL_KEYS;
  return pool[hash(seed || "?") % pool.length]!;
}
