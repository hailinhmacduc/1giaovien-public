import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { listStudents } from "../../../../../lib/homeroom/students.js";
import { StudentsTable } from "../../../../../components/homeroom/students-table.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

export default async function StudentsPage({ params, searchParams }: { params: Promise<{ classId: string }>; searchParams: Promise<{ add?: string }> }) {
  const { classId } = await params;
  const { add } = await searchParams;
  const supabase = await createServerSupabase();
  const [students, { data: groups }] = await Promise.all([
    listStudents(supabase, classId),
    supabase.from("homeroom_groups").select("id, name").eq("class_id", classId).order("sort_order"),
  ]);

  const className = (await supabase.from("homeroom_classes").select("name").eq("id", classId).single()).data?.name ?? "";
  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-students" title="Học sinh" description="Hồ sơ từng em, chia tổ, nhập từ Excel" />
      <StudentsTable classId={classId} className={className} students={students} groups={(groups ?? []).map((group) => ({ id: group.id as string, name: group.name as string }))} initialAddOpen={add === "1"} />
    </div>
  );
}
