import { LayoutGrid } from "../../../../../components/ui/icons.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getActiveSeatingLayout } from "../../../../../lib/homeroom/seating.js";
import { SeatingGrid } from "../../../../../components/homeroom/seating-grid.js";
import { EmptyState } from "../../../../../components/homeroom/empty-state.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

export default async function SeatingPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const layout = await getActiveSeatingLayout(supabase, classId);

  const hasStudents = layout.seats.some((s) => s.student_id) || layout.unseated.length > 0;
  if (!hasStudents) {
    return (
      <EmptyState
        icon={<LayoutGrid className="h-6 w-6" aria-hidden="true" />}
        title="Chưa có học sinh để xếp chỗ"
        description="Thêm học sinh vào lớp trước khi sắp xếp sơ đồ chỗ ngồi."
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-seating" title="Sơ đồ chỗ ngồi" description="Kéo–thả hoặc chọn học sinh rồi bấm ô để xếp/đổi chỗ. Màu ô theo tổ" />
      <SeatingGrid classId={classId} initial={layout} />
    </div>
  );
}
