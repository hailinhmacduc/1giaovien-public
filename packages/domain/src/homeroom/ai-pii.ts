/**
 * Ẩn danh hoá tên học sinh / phụ huynh trước khi ngữ cảnh Sổ chủ nhiệm được gửi
 * sang mô hình AI của bên thứ ba (DeepSeek, OpenAI, Anthropic…), rồi trả tên
 * thật lại vào bản nháp mà giáo viên nhìn thấy.
 *
 * Lý do là pháp lý chứ không chỉ là kỹ thuật: học sinh phần lớn là trẻ em nên
 * dữ liệu của các em là dữ liệu cá nhân nhạy cảm (khoản 3 Điều 2 Luật Bảo vệ dữ
 * liệu cá nhân 2025 — Luật số 91/2025/QH15), việc xử lý phải theo nguyên tắc
 * tối thiểu (khoản 3 Điều 3), có chế độ bảo vệ riêng cho trẻ em (Điều 24), và
 * mọi lần gửi ra ngoài lãnh thổ đều là chuyển dữ liệu xuyên biên giới (Điều
 * 20). Bản nháp nhận xét / tin nhắn vẫn đạt chất lượng khi mô hình chỉ thấy bí
 * danh "HS-1", nên tên thật không có lý do chính đáng để rời khỏi hệ thống.
 *
 * Module này nằm ở `packages/domain` vì cả web (dựng ngữ cảnh) và worker (gọi
 * mô hình) đều cần đúng một bộ quy tắc; nó thuần tuý, không import hạ tầng.
 *
 * Cách dùng ở worker — xem `apps/worker/src/jobs/run-fast-interactive-ai.ts`:
 *
 *   const { names, context } = splitHomeroomPiiNames(job.context);
 *   const mask = createNameMask(names);
 *   const draft = await gateway.generateStructured(alias, mask.mask(context), schema);
 *   return { draft: mask.unmask(draft) };
 */

/** Tiền tố bí danh; `n` đếm từ 1 theo thứ tự tên đã đăng ký. */
const PSEUDONYM_PREFIX = "HS-";

/** Tên ngắn hơn ngưỡng này bị bỏ qua: thay thế chúng sẽ phá hỏng văn bản. */
const MIN_NAME_LENGTH = 2;

/**
 * Khoá dành riêng trong `context` của job để route web chuyển danh sách tên
 * thật xuống worker. Worker LUÔN bóc khoá này ra khỏi ngữ cảnh trước khi dựng
 * đầu vào cho mô hình, nên bản thân danh sách cũng không bị gửi đi.
 */
export const HOMEROOM_PII_NAMES_KEY = "pii_names";

export interface NameMask {
  /** `false` khi không có tên nào cần che — caller bỏ được hai lượt duyệt. */
  readonly hasNames: boolean;
  /** Thay mọi tên thật trong `value` bằng bí danh. Trả về bản sao. */
  mask<T>(value: T): T;
  /** Thay mọi bí danh trong `value` bằng tên thật. Trả về bản sao. */
  unmask<T>(value: T): T;
}

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Tạo bộ che tên từ danh sách tên thật (bỏ qua null/rỗng/trùng lặp).
 *
 * Tên dài được thay trước tên ngắn để "Nguyễn Văn An" không bị cắt thành
 * "HS-2 Văn An" khi lớp có thêm một em tên "Nguyễn".
 */
export function createNameMask(names: Iterable<string | null | undefined>): NameMask {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of names) {
    const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
    if (name.length < MIN_NAME_LENGTH) continue;
    const key = name.toLocaleLowerCase("vi-VN");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(name);
  }
  unique.sort((a, b) => b.length - a.length);

  const toPseudonym: Array<{ pattern: RegExp; pseudonym: string }> = [];
  const toRealName: Array<{ pattern: RegExp; realName: string }> = [];
  unique.forEach((name, index) => {
    const pseudonym = `${PSEUDONYM_PREFIX}${index + 1}`;
    toPseudonym.push({ pattern: new RegExp(escapeForRegExp(name), "gi"), pseudonym });
    // `(?!\d)` để HS-1 không ăn mất phần đầu của HS-10 lúc hoàn nguyên.
    toRealName.push({ pattern: new RegExp(`${escapeForRegExp(pseudonym)}(?!\\d)`, "g"), realName: name });
  });

  const hasNames = unique.length > 0;
  const walker = (replace: (text: string) => string) => {
    const walk = (value: unknown): unknown => {
      if (typeof value === "string") return replace(value);
      if (Array.isArray(value)) return value.map(walk);
      if (isPlainObject(value)) {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item)]));
      }
      return value;
    };
    return walk;
  };

  const maskWalk = walker((text) => toPseudonym.reduce((acc, rule) => acc.replace(rule.pattern, rule.pseudonym), text));
  const unmaskWalk = walker((text) => toRealName.reduce((acc, rule) => acc.replace(rule.pattern, rule.realName), text));

  return {
    hasNames,
    mask: <T,>(value: T): T => (hasNames ? (maskWalk(value) as T) : value),
    unmask: <T,>(value: T): T => (hasNames ? (unmaskWalk(value) as T) : value),
  };
}

/**
 * Bóc `pii_names` khỏi ngữ cảnh job. Trả về danh sách tên cần che và phần ngữ
 * cảnh còn lại — phần duy nhất được phép đi tiếp tới mô hình.
 */
export function splitHomeroomPiiNames(context: Record<string, unknown>): {
  names: string[];
  context: Record<string, unknown>;
} {
  const raw = context[HOMEROOM_PII_NAMES_KEY];
  const names = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if (key === HOMEROOM_PII_NAMES_KEY) continue;
    rest[key] = value;
  }
  return { names, context: rest };
}

/**
 * Gắn danh sách tên cần ẩn danh vào ngữ cảnh job. Dùng ở route web, nơi biết
 * danh sách lớp; tên rỗng/trùng được bộ che tự lọc nên caller không cần dọn.
 */
export function withHomeroomPiiNames(
  context: Record<string, unknown>,
  names: Iterable<string | null | undefined>,
): Record<string, unknown> {
  const list = [...names].filter((name): name is string => typeof name === "string" && name.trim().length > 0);
  if (list.length === 0) return context;
  return { ...context, [HOMEROOM_PII_NAMES_KEY]: list };
}
