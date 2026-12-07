import { randomInt } from "node:crypto";

/**
 * Mã dùng một lần để giáo viên tự nhận diện mình với bot Zalo.
 *
 * Zalo KHÔNG có API tra `chat_id`: bot chỉ nhắn được cho người đã chủ động
 * nhắn cho nó trước. Nên mã này là chỗ duy nhất hai danh tính gặp nhau —
 * giáo viên lấy mã ở đây rồi GÕ TAY mã đó vào Zalo trên điện thoại, và
 * `zalo-link-reconciler` bên worker khớp lại.
 */

/**
 * Bỏ hẳn `I`, `O`, `L`, `U`, `0`, `1` khỏi bảng chữ. Đây không phải chuyện
 * thẩm mỹ: mã này được gõ tay trên bàn phím điện thoại, và `O`/`0`,
 * `I`/`1`/`l` là cặp gõ nhầm kinh điển. `U` bỏ cùng vì trong phông chữ hẹp nó
 * dễ đọc thành `V`. Một ký tự nhầm là một lần "mã không đúng" mà giáo viên
 * không hiểu vì sao — họ nhìn thấy đúng mã trên màn hình.
 *
 * ĐỪNG thêm `U` lại vào đây. Đặc tả gốc tự mâu thuẫn: phần chữ ghi rõ "đã bỏ
 * … `U`" nhưng chuỗi mẫu kèm theo (`ABCDEFGHJKMNPQRSTUVWXYZ23456789`) lại còn
 * `U`. Chuỗi đó là lớp KIỂM (một tập cha, dùng làm regex nghiệm thu), còn đây
 * là bảng chữ thật sự dùng để sinh — hẹp hơn một ký tự, nên mọi mã sinh ra vẫn
 * khớp regex ấy mà không bao giờ chứa `U`.
 */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";

/** 30^6 ≈ 729 triệu tổ hợp cho một mã chỉ sống 15 phút — thừa sức chống đoán. */
const CODE_LENGTH = 6;

/** Tiền tố để giáo viên nhận ra đây là mã của Thời khoá biểu khi nhìn lại lịch sử chat. */
const CODE_PREFIX = "TKB-";

/**
 * Đủ dài để mở Zalo, tìm bot và gõ mã; đủ ngắn để một mã bị lộ (ảnh chụp màn
 * hình, chia sẻ nhầm) không mở đường vào tài khoản người khác lâu hơn cần thiết.
 */
export const ZALO_LINK_CODE_TTL_MINUTES = 15;

/**
 * Sinh một mã kết nối mới, ví dụ `TKB-7QF3K2`.
 *
 * RÀNG BUỘC SỐNG CÒN — mã PHẢI toàn chữ hoa. `zalo-link-reconciler` chuẩn hoá
 * tin nhắn nhận được bằng `trim().toUpperCase()` rồi mới so khớp cột `code`,
 * nên một mã có chữ thường sẽ KHÔNG BAO GIỜ khớp: giáo viên nhắn mã, không ai
 * trả lời, không có dòng log lỗi nào — hỏng hoàn toàn im lặng. Cả
 * `CODE_ALPHABET` lẫn `CODE_PREFIX` ở trên đều đã là chữ hoa; đừng thêm ký tự
 * thường vào bất kỳ cái nào.
 *
 * `randomInt` chứ không phải `Math.random`: đây là bí mật xác thực sống 15
 * phút, và `Math.random` đoán được sau vài mẫu.
 */
export function generateZaloLinkCode(): string {
  let code = "";
  for (let index = 0; index < CODE_LENGTH; index += 1) {
    // charAt (không phải [i]) để trả thẳng `string` dưới noUncheckedIndexedAccess.
    code += CODE_ALPHABET.charAt(randomInt(CODE_ALPHABET.length));
  }
  return `${CODE_PREFIX}${code}`;
}

/** Mốc hết hạn của một mã sinh tại `now`. */
export function zaloLinkCodeExpiry(now: Date): Date {
  return new Date(now.getTime() + ZALO_LINK_CODE_TTL_MINUTES * 60 * 1000);
}
