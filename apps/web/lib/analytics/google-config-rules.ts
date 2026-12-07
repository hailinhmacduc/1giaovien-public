/**
 * Luật kiểm định dạng dùng chung cho ba nơi: đường đọc biến môi trường, màn
 * hình cấu hình trong admin, và lớp đọc cấu hình lúc dựng trang. Tách thành hàm
 * thuần để ba bên không bao giờ lệch nhau — trước đây luật nằm lẫn trong hàm
 * đọc env nên màn hình có thể nhận một giá trị mà lớp kia lại từ chối.
 *
 * Không import "server-only": form client cũng gọi các hàm này.
 */

export function normalizeText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  return value.length > 0 ? value : null;
}

export function normalizeMeasurementId(raw: unknown): string | null {
  const value = normalizeText(raw);
  if (!value) return null;
  return /^G-[A-Z0-9]+$/iu.test(value) ? value.toUpperCase() : null;
}

/** Thẻ xác minh không có định dạng riêng — chỉ cắt khoảng trắng. */
export const normalizeSiteVerification = normalizeText;

export function normalizeGtmContainerId(raw: unknown): string | null {
  const value = normalizeText(raw);
  if (!value) return null;
  return /^GTM-[A-Z0-9]+$/iu.test(value) ? value.toUpperCase() : null;
}

/**
 * Mã Pixel của Meta là một dãy chữ số (thường 15-16 chữ số). Chỉ nhận chữ số để
 * chặn lỗi hay gặp nhất: dán nguyên đoạn mã nhúng thay vì dán riêng mã Pixel.
 */
export function normalizeFacebookPixelId(raw: unknown): string | null {
  const value = normalizeText(raw);
  if (!value) return null;
  return /^\d{6,25}$/u.test(value) ? value : null;
}

/**
 * Giới hạn độ dài mỗi ô mã tuỳ ý. Đủ rộng cho mọi đoạn nhúng theo dõi thật (đoạn
 * dài nhất trong các công cụ phổ biến chưa tới 3 nghìn ký tự), nhưng vẫn chặn
 * việc dán nhầm cả một trang web vào đây.
 */
export const CUSTOM_CODE_MAX_LENGTH = 20_000;

/**
 * Mã tuỳ ý KHÔNG được kiểm định dạng: người vận hành dán nguyên đoạn nhúng của
 * công cụ bên thứ ba, và mọi cố gắng "làm sạch" HTML ở đây đều vừa phá đoạn mã
 * hợp lệ vừa tạo ra cảm giác an toàn giả. Hàng rào thật nằm ở quyền ghi: chỉ
 * quản trị viên cấp cao mới lưu được. Ở đây chỉ cắt khoảng trắng thừa.
 *
 * Không tự cắt ngắn khi quá dài: cắt giữa chừng sẽ sinh ra HTML hỏng. Việc từ
 * chối do quá dài thuộc về lúc ghi, để người dùng thấy lỗi rõ ràng.
 */
export function normalizeCustomCode(raw: unknown): string | null {
  return normalizeText(raw);
}
