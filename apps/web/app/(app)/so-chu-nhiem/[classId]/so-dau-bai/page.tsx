import { filterSubjectsByLevel, normalizeEducationLevel } from "@soanday/domain";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getJournalDay, getJournalSummary } from "../../../../../lib/homeroom/journal.js";
import { JournalBoard } from "../../../../../components/homeroom/journal-board.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

/** Sổ đầu bài: ghi từng tiết trong ngày + tổng hợp xếp loại tiết của tuần. */
export default async function JournalPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ date?: string }>;
}) {
  const { classId } = await params;
  const { date } = await searchParams;
  const dateIso = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(`${dateIso}T00:00:00Z`);
  weekAgo.setUTCDate(weekAgo.getUTCDate() - 6);

  const supabase = await createServerSupabase();
  const [day, weekSummary, { data: subjects }, { data: cls }] = await Promise.all([
    getJournalDay(supabase, classId, dateIso),
    getJournalSummary(supabase, classId, weekAgo.toISOString().slice(0, 10), dateIso),
    supabase.from("subjects").select("id, name_vi").order("name_vi"),
    supabase.from("homeroom_classes").select("education_level").eq("id", classId).maybeSingle(),
  ]);

  const levelSubjects = filterSubjectsByLevel(
    (subjects ?? []) as Array<{ id: string; name_vi: string }>,
    normalizeEducationLevel(cls?.education_level) ?? "LOWER_SECONDARY",
  );

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-logbook" title="Sổ đầu bài" description="Ghi nhận từng tiết trong ngày và tổng kết tuần" />
      <JournalBoard classId={classId} day={day} subjects={levelSubjects} weekSummary={weekSummary} />
    </div>
  );
}
