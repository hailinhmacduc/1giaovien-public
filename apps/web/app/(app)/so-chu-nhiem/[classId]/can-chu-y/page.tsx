import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { listAttentionCases } from "../../../../../lib/homeroom/risk-engine.js";
import { AttentionBoard } from "../../../../../components/homeroom/attention-board.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

export default async function AttentionPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ case?: string }>;
}) {
  const { classId } = await params;
  const { case: caseId } = await searchParams;
  const supabase = await createServerSupabase();
  const cases = await listAttentionCases(supabase, classId);

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-alert" title="Học sinh cần chú ý" description="Ưu tiên các em cần hỗ trợ theo chỉ số rủi ro và trạng thái can thiệp" />
      <AttentionBoard classId={classId} initialCases={cases} initialCaseId={caseId ?? null} />
    </div>
  );
}
