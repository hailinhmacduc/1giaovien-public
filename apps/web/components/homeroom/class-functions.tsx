"use client";

import { usePathname } from "next/navigation";
import {
  LayoutDashboard, GraduationCap, CalendarCheck, BarChart3, ShieldCheck, Trophy, LayoutGrid,
  MessageSquare, Bell, Users, FileBarChart, Award, NotebookPen, Wallet, Gamepad2, Settings,
  Presentation, type LucideIcon,
} from "../ui/icons.js";
import { NavigationLink } from "../navigation-link.js";

/**
 * Mọi chức năng của một lớp, bày hết trong một khối có nhãn.
 *
 * Trước đây đây là một hàng tab cuộn ngang. Hàng đó dài hơn màn hình nên các
 * mục cuối (Báo cáo, Trò chơi, Cài đặt) nằm khuất ngoài mép: giáo viên phải
 * biết là có thể kéo mới tìm thấy. Lưới hiện hết cùng lúc, và mỗi mục là một
 * nút có nền, viền và ô icon để nhìn là biết bấm được.
 */
/**
 * Chia hai nhóm theo **nhịp dùng**, không theo loại dữ liệu: việc mở mỗi ngày
 * và việc mở mỗi kỳ. Mười bảy nút bày ngang hàng nhau khiến "Điểm danh" —
 * ngày nào cũng mở — trông ngang giá với "Xếp loại", cả năm chỉ mở hai lần.
 */
const FUNCTIONS: Array<{ slug: string; label: string; Icon: LucideIcon; group: "daily" | "term" }> = [
  { slug: "tong-quan", label: "Tổng quan", Icon: LayoutDashboard, group: "daily" },
  { slug: "diem-danh", label: "Điểm danh", Icon: CalendarCheck, group: "daily" },
  { slug: "can-chu-y", label: "Cần chú ý", Icon: Bell, group: "daily" },
  { slug: "thi-dua", label: "Thi đua", Icon: Trophy, group: "daily" },
  { slug: "so-dau-bai", label: "Sổ đầu bài", Icon: NotebookPen, group: "daily" },
  { slug: "hoc-sinh", label: "Học sinh", Icon: GraduationCap, group: "daily" },
  { slug: "phu-huynh", label: "Phụ huynh", Icon: Users, group: "daily" },
  { slug: "so-do-cho-ngoi", label: "Chỗ ngồi", Icon: LayoutGrid, group: "daily" },
  { slug: "sinh-hoat", label: "Sinh hoạt lớp", Icon: MessageSquare, group: "daily" },
  { slug: "tro-choi", label: "Trò chơi", Icon: Gamepad2, group: "daily" },

  { slug: "diem-so", label: "Điểm số", Icon: BarChart3, group: "term" },
  { slug: "ren-luyen", label: "Rèn luyện", Icon: ShieldCheck, group: "term" },
  { slug: "xep-loai", label: "Xếp loại", Icon: Award, group: "term" },
  { slug: "hop-phu-huynh", label: "Họp phụ huynh", Icon: Presentation, group: "term" },
  { slug: "thu-quy", label: "Thu quỹ", Icon: Wallet, group: "term" },
  { slug: "bao-cao", label: "Báo cáo", Icon: FileBarChart, group: "term" },
  { slug: "cai-dat", label: "Cài đặt", Icon: Settings, group: "term" },
];

const GROUPS: Array<{ key: "daily" | "term"; label: string }> = [
  { key: "daily", label: "Việc hằng ngày" },
  { key: "term", label: "Theo kỳ & sổ sách" },
];

/**
 * Trang con không phải là chức năng riêng nhưng vẫn thuộc về một chức năng.
 * Không map thì mở /in là cả khối tối thui, GVCN không biết mình đang ở đâu.
 */
const PARENT_BY_SUBROUTE: Record<string, string> = {
  in: "bao-cao",
};

/**
 * Slug đang mở, so khớp theo **đoạn** đường dẫn chứ không dùng `startsWith`:
 * có slug là tiền tố của slug khác (`phu-huynh` / `hop-phu-huynh`), dùng
 * startsWith sẽ sáng hai nút cùng lúc.
 */
export function resolveActiveFunctionSlug(pathname: string | null | undefined, base: string): string | null {
  if (!pathname || !pathname.startsWith(base)) return null;
  const first = pathname.slice(base.length).replace(/^\//, "").split("/")[0] ?? "";
  if (!first) return null;
  if (FUNCTIONS.some((fn) => fn.slug === first)) return first;
  return PARENT_BY_SUBROUTE[first] ?? null;
}

export function ClassFunctions({ classId }: { classId: string }) {
  const pathname = usePathname();
  const base = `/so-chu-nhiem/${classId}`;
  const activeSlug = resolveActiveFunctionSlug(pathname, base);

  return (
    <section className="hr-fn">
      <h2 id="hr-fn-heading">Chức năng</h2>
      <nav aria-labelledby="hr-fn-heading">
        {GROUPS.map((group) => (
          <div key={group.key} className="hr-fn-group">
            <p className="hr-fn-group-label">{group.label}</p>
            <div className="hr-fn-grid">
              {FUNCTIONS.filter((fn) => fn.group === group.key).map((fn) => {
                const active = activeSlug === fn.slug;
                return (
                  <NavigationLink
                    key={fn.slug}
                    href={`${base}/${fn.slug}`}
                    active={active}
                    aria-current={active ? "page" : undefined}
                    className="hr-fn-item"
                  >
                    <span className="hr-fn-ico" aria-hidden="true"><fn.Icon /></span>
                    <span>{fn.label}</span>
                  </NavigationLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
    </section>
  );
}
