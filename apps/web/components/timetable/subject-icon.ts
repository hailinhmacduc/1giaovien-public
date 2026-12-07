import type { TimetableKind } from "@soanday/domain";
import type { LucideIcon } from "../ui/icons.js";
import {
  Atom, Award, BookOpen, Calculator, ClipboardList, History, Flag, FlaskConical,
  Globe, Laptop, Leaf, ListChecks, MusicNotes, Palette, Scales, SoccerBall, Translate,
  Users, Wrench,
} from "../ui/icons.js";

/**
 * Icon cho một ô trong lưới thời khoá biểu — ưu tiên MÔN HỌC, không phải loại tiết.
 *
 * Trước đây mọi ô cùng loại dùng chung một icon, nên Hoá, Lý và Sử đều hiện
 * cuốn sách y hệt nhau: cả tuần nhìn như một bảng xám. Giáo viên nhận ra môn
 * bằng hình nhanh hơn bằng chữ, nhất là khi liếc nhanh giữa hai tiết.
 *
 * Khớp theo TỪ KHOÁ chứ không theo danh sách môn cố định, vì ô "Môn" là ô gõ
 * tự do — cùng một môn có hàng chục cách viết ("Hoá", "Hóa học", "Hoá 9",
 * "hoá"). Một danh sách cố định sẽ bỏ sót gần hết.
 */

/**
 * Bỏ dấu, hạ chữ thường, và đưa về dạng " tu1 tu2 " có khoảng trắng bao hai đầu.
 *
 * Hai dấu cách bọc ngoài là để so khớp TRỌN TỪ. Khớp chuỗi con thì sai một cách
 * rất khó thấy, và test đã bắt được hai ca thật:
 *   "Lịch sử"              -> "lich su"   chứa "li"  -> nhận icon Vật lý
 *   "Hoạt động trải nghiệm" -> "hoat dong…" chứa "hoa" -> nhận icon Hoá học
 * Cả hai đều là môn hoàn toàn khác, và giáo viên sẽ chỉ thấy một cái icon lạ mà
 * không hiểu vì sao.
 *
 * Mọi ký tự không phải chữ/số thành khoảng trắng, nên "Toán/Hình" hay "Hoá - 9"
 * vẫn tách đúng từ.
 */
function normalize(value: string): string {
  const words = value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return words === "" ? "" : ` ${words} `;
}

/**
 * Thứ tự có ý nghĩa: luật ĐẦU TIÊN khớp sẽ thắng, nên cái cụ thể phải đứng
 * trước cái tổng quát. "dia ly" phải đứng trước "ly", nếu không tiết Địa lý sẽ
 * nhận icon nguyên tử của môn Vật lý.
 */
const SUBJECT_RULES: ReadonlyArray<{ keys: readonly string[]; icon: LucideIcon }> = [
  { keys: ["toan"], icon: Calculator },
  { keys: ["hoa hoc", "hoa"], icon: FlaskConical },
  { keys: ["dia ly", "dia li", "dia"], icon: Globe },
  { keys: ["vat ly", "vat li", "ly", "li"], icon: Atom },
  { keys: ["sinh hoc", "sinh vat"], icon: Leaf },
  { keys: ["lich su", "su"], icon: History },
  { keys: ["ngu van", "van hoc", "van"], icon: BookOpen },
  { keys: ["tieng anh", "anh van", "ngoai ngu", "anh"], icon: Translate },
  { keys: ["the duc", "the chat", "gdtc"], icon: SoccerBall },
  { keys: ["am nhac", "nhac"], icon: MusicNotes },
  { keys: ["mi thuat", "my thuat", "hoi hoa"], icon: Palette },
  { keys: ["tin hoc", "tin"], icon: Laptop },
  { keys: ["cong nghe", "ky thuat"], icon: Wrench },
  { keys: ["cong dan", "gdcd", "phap luat", "quoc phong"], icon: Scales },
];

/** Icon dự phòng theo loại tiết, dùng khi không nhận ra môn. */
const KIND_ICON: Record<TimetableKind, LucideIcon> = {
  lesson: BookOpen,
  other: Users,
  homeroom: Flag,
  exam: ClipboardList,
  tutoring: Award,
  review: ListChecks,
};

/**
 * `subjectLabel` được ưu tiên hơn `title` vì đó là ô dành riêng cho tên môn.
 * `title` là chỗ gõ tự do ("Kiểm tra 15 phút", "Dự giờ") nên chỉ dùng khi ô môn
 * bỏ trống — và khi đó vẫn có ích, vì rất nhiều người gõ luôn tên môn vào ô
 * tiêu đề.
 *
 * Với các loại tiết KHÔNG phải giờ dạy môn (sinh hoạt lớp, kiểm tra, phụ đạo,
 * ôn tập), icon theo loại nói đúng hơn icon theo môn: thứ người ta cần biết khi
 * liếc qua là "tiết này là kiểm tra", chứ không phải "kiểm tra môn Hoá".
 */
export function resolveEntryIcon(input: {
  kind: TimetableKind;
  subjectLabel: string | null;
  title: string;
}): LucideIcon {
  if (input.kind !== "lesson") return KIND_ICON[input.kind];

  const haystack = normalize(input.subjectLabel?.trim() || input.title);
  if (haystack !== "") {
    for (const rule of SUBJECT_RULES) {
      // `haystack` và khoá đều được bọc khoảng trắng ⇒ đây là so khớp trọn từ.
      if (rule.keys.some((key) => haystack.includes(` ${key} `))) return rule.icon;
    }
  }
  return KIND_ICON.lesson;
}
