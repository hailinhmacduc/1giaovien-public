import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getMeetings } from "../../../../../lib/homeroom/meetings.js";
import { MeetingsBoard } from "../../../../../components/homeroom/meetings-board.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

/** Họp phụ huynh: lịch họp, điểm danh phụ huynh, biên bản. */
export default async function ParentMeetingsPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const view = await getMeetings(supabase, classId);
  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-parents" title="Họp phụ huynh" description="Lịch họp, điểm danh phụ huynh và biên bản" />
      <MeetingsBoard classId={classId} initial={view} />
    </div>
  );
}
