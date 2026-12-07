import { ModerationQueue } from "../../../../components/templates/moderation-queue.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { requirePlatformRole, PlatformAccessError } from "../../../../lib/textbooks/platform-auth.js";

export default async function AdminTemplateModerationPage() {
  try {
    await requirePlatformRole(await createServerSupabase(), ["content_admin", "content_reviewer"]);
    return <ModerationQueue />;
  } catch (error) {
    const message = error instanceof PlatformAccessError && error.code === "unauthorized" ? "Bạn cần đăng nhập để mở khu vực quản trị." : "Tài khoản này chưa được cấp quyền moderator giáo án.";
    return <section className="mx-auto max-w-3xl rounded-2xl border border-[#eadbc6] bg-[#fff8e9] p-7 text-center"><h1 className="font-display text-2xl font-extrabold text-[#542f28]">Không thể mở hàng đợi duyệt</h1><p className="mt-2 text-sm leading-6 text-[#806d67]">{message}</p></section>;
  }
}
