import { z } from "zod";
import { ISO_DATE_SCHEMA } from "./http.js";

export const scopeSchema = z.enum(["one", "future", "all"]);

/**
 * Sống ngoài `app/api/.../route.ts` vì Next.js chỉ cho phép route module
 * export các tên dành riêng (GET/POST/... , config, dynamic, ...) — export
 * thêm một hàm thường ở đó làm hỏng kiểm tra kiểu `.next/types`.
 */
export function readScopeAndDate(request: Request): { scope: "one" | "future" | "all"; date: string } | null {
  const url = new URL(request.url);
  // Không có fallback ở đây: ?scope= thiếu hẳn phải là 400, không được im
  // lặng biến thành "all" — "all" là scope phá huỷ nhất (xoá cả mẫu lặp).
  const scope = scopeSchema.safeParse(url.searchParams.get("scope"));
  const date = ISO_DATE_SCHEMA.safeParse(url.searchParams.get("date") ?? "");
  if (!scope.success || !date.success) return null;
  return { scope: scope.data, date: date.data };
}
