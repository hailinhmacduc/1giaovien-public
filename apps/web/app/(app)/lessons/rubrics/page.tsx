import { redirect } from "next/navigation";
import Link from "next/link";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { getSessionUser } from "../../../../lib/auth/session-user.js";
import { listRubrics } from "../../../../lib/lesson-quality/rubric-service.js";
import { RubricEditor } from "../../../../components/lesson-quality/rubric-editor.js";

export const dynamic = "force-dynamic";

/**
 * "Bộ tiêu chuẩn chấm giáo án".
 *
 * Trường nào cũng có form riêng, nên tiêu chí chấm phải sửa được. Trang này
 * bày ba bộ mẫu của hệ thống cộng các bộ giáo viên đã tạo, và cho sửa từng
 * mục kiểm.
 */
export default async function RubricsPage() {
  const supabase = await createServerSupabase();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const items = await listRubrics(supabase, user.id);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <nav aria-label="Đường dẫn" className="flex items-center gap-1 text-xs text-ink-500">
        <Link href="/lessons" className="hover:text-ink-700">Kho giáo án</Link>
        <span aria-hidden="true">/</span>
        <span className="text-ink-700">Bộ tiêu chuẩn chấm</span>
      </nav>

      <header>
        <h1 className="text-xl font-bold text-ink-900 md:text-2xl">Bộ tiêu chuẩn chấm giáo án</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-600">
          Trường bạn không theo Công văn 5512 thì không phải dùng bộ 5512. Chọn một bộ mẫu, bấm “Tạo bản riêng”, rồi
          sửa từng tiêu chí. Mỗi tiêu chí bạn chọn để <strong>tự động kiểm</strong> — điểm nhảy ngay khi gõ, không tốn lượt
          AI — hay để <strong>AI chấm</strong>, đọc hiểu nội dung và chạy khi bạn bấm nút.
        </p>
      </header>

      <RubricEditor initial={items} />
    </div>
  );
}
