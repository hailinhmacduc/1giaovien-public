/**
 * Nội dung bản tin sáng gửi qua Zalo — thuần, không biết gì về HTTP hay Zalo.
 *
 * Mỗi ngày đúng MỘT tin liệt kê cả ngày, không nhắc từng tiết: một giáo viên
 * dạy 8 tiết mà nhận 8 tin thì sẽ tắt thông báo ngay hôm sau.
 */

/** Giới hạn cứng của `sendMessage`: thân tin nhắn 1–2000 ký tự. */
export const ZALO_MESSAGE_LIMIT = 2000;

/**
 * Đường kẻ ngăn danh sách tiết với dòng tổng, theo đúng mẫu chủ dự án duyệt.
 *
 * Zalo hiển thị tin nhắn bằng phông tỉ lệ chứ không phải phông đều, nên không
 * có độ dài nào kẻ vừa khít bề ngang; đây thuần tuý là một dấu ngắt thị giác,
 * cứ giữ ngắn và cố định.
 */
const SEPARATOR = "---------";

export interface DigestLesson {
  periodLabel: string;   // "Tiết 1", hoặc "Tiết 2–3" cho tiết đôi
  startTime: string;     // "07:00"
  endTime: string;       // "07:45" — giờ hết tiết CUỐI của khối
  /** Số tiết khối này chiếm; thiếu = 1. Dòng "Tổng" đếm theo tiết, không theo khối. */
  periodCount?: number;
  title: string;
  classLabel: string | null;
  room: string | null;
}

export interface DailyDigestInput {
  /** `YYYY-MM-DD`. */
  date: string;
  /** "Thứ Tư". */
  dayLabel: string;
  /** Đã sắp sẵn theo thứ tự tiết. */
  lessons: DigestLesson[];
}

/**
 * Trả `null` khi cả ngày không có tiết nào.
 *
 * `null` KHÔNG phải lỗi: nơi gọi phải hiểu là "đừng gửi gì, nhưng vẫn đánh dấu
 * đã xử lý hôm nay". Một tin nhắn "hôm nay bạn không có tiết nào" lặp lại mỗi
 * ngày nghỉ là làm phiền, không phải là phục vụ.
 */
export function buildDailyDigest(input: DailyDigestInput): string | null {
  const { date, dayLabel, lessons } = input;
  if (lessons.length === 0) return null;

  const header = `📢 Lịch dạy hôm nay — ${dayLabel}, ${formatDate(date)}`;
  const blocks = lessons.map(renderLesson);
  // Tổng luôn là tổng THẬT của cả ngày, kể cả khi phần dưới bị cắt bớt — nếu
  // không, giáo viên bị cắt mất tiết sẽ tin rằng mình chỉ có 5 tiết.
  const total = `Tổng: ${lessons.reduce((sum, lesson) => sum + (lesson.periodCount ?? 1), 0)} tiết`;

  // Dòng gạch ngăn danh sách với dòng tổng, bám sát khối cuối bằng MỘT xuống
  // dòng (không phải dòng trống) để đọc như đường kẻ chân bảng chứ không như
  // một mục thứ ba trong danh sách.
  const assemble = (shown: number): string => {
    const listed = [...blocks.slice(0, shown)];
    if (shown < blocks.length) listed.push(`… và ${blocks.length - shown} tiết nữa.`);
    return `${[header, ...listed].join("\n\n")}\n${SEPARATOR}\n${total}`;
  };

  let shown = blocks.length;
  let text = assemble(shown);
  // Bớt dần từ cuối cho tới khi vừa. Thêm dòng "… và N tiết nữa." cũng tốn chỗ,
  // nên phải dựng lại cả chuỗi mỗi vòng chứ không trừ độ dài một lần.
  while (text.length > ZALO_MESSAGE_LIMIT && shown > 0) {
    shown -= 1;
    text = assemble(shown);
  }

  // Lưới an toàn cuối: chỉ chạm tới nếu riêng phần đầu + tổng đã quá 2000 ký
  // tự (dayLabel bất thường). Thà mất chữ còn hơn để Zalo từ chối cả tin.
  return text.length <= ZALO_MESSAGE_LIMIT ? text : text.slice(0, ZALO_MESSAGE_LIMIT);
}

/** Hai dòng cho một tiết. Phần thiếu biến mất hẳn cùng dấu `·` của nó. */
function renderLesson(lesson: DigestLesson): string {
  const detail = [
    lesson.title,
    lesson.classLabel ? `Lớp ${lesson.classLabel}` : null,
    lesson.room === null ? null : renderRoom(lesson.room),
  ].filter((part): part is string => part !== null).join(" · ");

  return `✅ ${lesson.periodLabel} · ${lesson.startTime}–${lesson.endTime}\n${detail}`;
}

/** Giáo viên đã tự gõ tiền tố rồi thì đừng gõ hộ lần nữa. */
const ROOM_ALREADY_PREFIXED = /^(p\.|phòng)/i;

/**
 * Ô "Phòng" không có luật nào ép người dùng: ô nhập gợi ý "Ví dụ: 101" (không
 * tiền tố) trong khi file mẫu Excel lại điền sẵn "P.101" (có tiền tố). Cả hai
 * cách gõ đều tồn tại thật trong dữ liệu, nên bản tin phải chịu được cả hai —
 * thêm tiền tố vô điều kiện sẽ cho ra "P. P.101".
 */
function renderRoom(room: string): string | null {
  const trimmed = room.trim();
  if (trimmed === "") return null;
  // "P.204" liền, không phải "P. 204": bám đúng mẫu chủ dự án duyệt. Lưới trên
  // màn hình vẫn viết "P. 204" có khoảng trắng — hai bề mặt khác nhau, và bản
  // tin chat gọn hơn thì dễ đọc trên điện thoại hơn.
  return ROOM_ALREADY_PREFIXED.test(trimmed) ? trimmed : `P.${trimmed}`;
}

/** `2026-09-09` → `09/09/2026`, cách người Việt đọc ngày. */
function formatDate(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
}
