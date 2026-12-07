import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import type { ReactNode } from "react";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { getSessionUser } from "../../../../lib/auth/session-user.js";
import { getHomeroomClass } from "../../../../lib/homeroom/classes.js";
import { HomeroomNotFoundError } from "../../../../lib/homeroom/errors.js";
import { ClassFunctions } from "../../../../components/homeroom/class-functions.js";
import { PageTransition } from "../../../../components/page-transition.js";
import { normalizeHomeroomAccent } from "@soanday/domain";
import "../../../../components/homeroom/homeroom.css";

/**
 * Class-scoped shell: loads the selected class once, renders the class header
 * (name / year / GVCN / sĩ số + quick actions) and the secondary tab nav, then
 * the active screen. Every child screen inherits classId from the route so the
 * class context is never lost when switching tabs (docs/02).
 */
export default async function ClassLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ classId: string }>;
}) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  let cls;
  try {
    cls = await getHomeroomClass(supabase, classId);
  } catch (error) {
    if (error instanceof HomeroomNotFoundError) notFound();
    throw error;
  }

  const [{ count }, { data: profile }] = await Promise.all([
    supabase
      .from("homeroom_class_memberships")
      .select("id", { count: "exact", head: true })
      .eq("class_id", classId)
      .eq("status", "active"),
    supabase.from("teacher_profiles").select("full_name").eq("user_id", cls.homeroom_teacher_id).maybeSingle(),
  ]);

  const gvcn = profile?.full_name ?? "GVCN";
  const base = `/so-chu-nhiem/${classId}`;
  const educationLabel = cls.education_level === "PRIMARY" ? "Tiểu học" : cls.education_level === "UPPER_SECONDARY" ? "THPT" : "THCS";

  const accent = normalizeHomeroomAccent(cls.theme_accent);

  return (
    <div className="hr mx-auto flex max-w-7xl flex-col gap-4" data-hr-accent={accent}>
      <div className="flex items-center gap-2 text-sm text-ink-500">
        <Link href="/so-chu-nhiem" className="hover:text-ink-800">Sổ chủ nhiệm</Link>
        <span aria-hidden="true">/</span>
        <span className="text-ink-700">{cls.name}</span>
      </div>

      <section className="hr-hero">
        <div className="hr-hero-copy">
          <span className="hr-chip">{educationLabel} · Năm học {cls.school_year}</span>
          <h1>
            Lớp {cls.name} của {gvcn}
            {cls.status === "archived" ? <span className="hr-archived">Đã lưu trữ</span> : null}
          </h1>
          <p className="hr-hero-sub">{count ?? 0} học sinh · GVCN: {gvcn}</p>
          {/* Chỉ giữ việc làm mỗi ngày. "Ghi nhận sự kiện" và "Thêm học sinh"
              đã nằm trong khối Chức năng ngay bên dưới (Thi đua, Học sinh) —
              để cả ba ở đây thành 20 đích bấm trước khi thấy dòng nội dung nào. */}
          <div className="hr-hero-actions">
            <Link href={`${base}/diem-danh`} className="hr-btn hr-btn-primary">Điểm danh hôm nay</Link>
          </div>
        </div>
        {/* Tranh chỉ để trang trí; mọi thông tin đã nằm trong phần chữ bên trái. */}
        <img className="hr-hero-art" src="/homeroom/hero-classroom.webp" alt="" aria-hidden="true" width={1238} height={856} />
      </section>

      <ClassFunctions classId={classId} />

      <PageTransition>{children}</PageTransition>
    </div>
  );
}
