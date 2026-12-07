import Link from "next/link";
import { Gamepad2 } from "../../../../../components/ui/icons.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { EmptyState } from "../../../../../components/homeroom/empty-state.js";
import { GamesPanel } from "../../../../../components/homeroom/games-panel.js";
import { buttonClassName } from "../../../../../components/ui/button.js";
import { compareVietnameseStudentName } from "@soanday/domain";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

/** Fun classroom games (random student pickers) driven by the real roster. */
export default async function GamesPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from("homeroom_class_memberships")
    .select("student_id, homeroom_students(id, full_name, gender)")
    .eq("class_id", classId)
    .eq("status", "active");

  const students = (data ?? [])
    .map((m: Record<string, unknown>) => {
      const s = m.homeroom_students as { id?: string; full_name?: string; gender?: string | null } | null;
      return s?.id ? { id: s.id, full_name: s.full_name ?? "Học sinh", gender: s.gender ?? null } : null;
    })
    .filter((x): x is { id: string; full_name: string; gender: string | null } => x !== null)
    .sort((a, b) => compareVietnameseStudentName(a.full_name, b.full_name));

  if (students.length === 0) {
    return (
      <EmptyState
        icon={<Gamepad2 className="h-6 w-6" aria-hidden="true" />}
        title="Lớp chưa có học sinh"
        description="Thêm học sinh trước, rồi quay số / bốc thăm gọi tên cho vui."
        action={<Link href={`/so-chu-nhiem/${classId}/hoc-sinh`} className={buttonClassName("primary")}>Thêm học sinh</Link>}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-game" title="Trò chơi trong lớp" description="Dùng ngay danh sách lớp, không phải nhập lại tên" />
      <GamesPanel classId={classId} students={students} />
    </div>
  );
}
