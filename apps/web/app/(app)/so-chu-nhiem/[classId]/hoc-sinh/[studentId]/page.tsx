import Link from "next/link";
import { notFound } from "next/navigation";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { getStudentProfile } from "../../../../../../lib/homeroom/students.js";
import { isOwnedStudentPhotoPath, signStudentPhoto } from "../../../../../../lib/homeroom/student-photos.js";
import { HomeroomNotFoundError } from "../../../../../../lib/homeroom/errors.js";
import { Card } from "../../../../../../components/ui/card.js";
import { KpiCard } from "../../../../../../components/homeroom/kpi-card.js";
import { StudentProfileDetails } from "../../../../../../components/homeroom/student-profile-details.js";

export const dynamic = "force-dynamic";

export default async function StudentProfilePage({ params }: { params: Promise<{ classId: string; studentId: string }> }) {
  const { classId, studentId } = await params;
  const supabase = await createServerSupabase();
  let profile;
  try {
    profile = await getStudentProfile(supabase, classId, studentId);
  } catch (error) {
    if (error instanceof HomeroomNotFoundError) notFound();
    throw error;
  }

  // The profile read above is RLS-scoped. Only after it succeeds may the
  // server use the service client to sign an owned private photo object.
  const [{ data: classRecord }, { data: groups }] = await Promise.all([
    supabase.from("homeroom_classes").select("name, organization_id").eq("id", classId).maybeSingle(),
    supabase.from("homeroom_groups").select("id, name").eq("class_id", classId).order("sort_order"),
  ]);
  const className = (classRecord as { name?: string } | null)?.name ?? "";
  const organizationId = (classRecord as { organization_id?: unknown } | null)?.organization_id;
  let photoUrl: string | null = null;
  if (typeof organizationId === "string" && profile.student.photo_path && isOwnedStudentPhotoPath(profile.student.photo_path, organizationId, studentId)) {
    photoUrl = await signStudentPhoto(createServiceSupabase(), profile.student.photo_path, organizationId, studentId);
  }

  return (
    <div className="flex flex-col gap-4">
      <Link href={`/so-chu-nhiem/${classId}/hoc-sinh`} className="text-sm text-brand-600 hover:underline">← Danh sách học sinh</Link>

      <StudentProfileDetails
        classId={classId}
        className={className}
        groups={(groups ?? []).map((group) => ({ id: group.id as string, name: group.name as string }))}
        profile={profile}
        photoUrl={photoUrl}
      />

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard icon={<span aria-hidden="true">📚</span>} label="Điểm TB" value={profile.grade_average !== null ? profile.grade_average.toFixed(1) : "—"} />
        <KpiCard icon={<span aria-hidden="true">🗓</span>} label="Chuyên cần" value={profile.attendance ? `${(profile.attendance.presentRate * 100).toFixed(1)}%` : "—"} />
        <KpiCard icon={<span aria-hidden="true">⚠</span>} label="Điểm rủi ro" value={profile.alert?.risk_score ?? 0} hint={profile.alert?.status ?? "Không có"} />
        <KpiCard icon={<span aria-hidden="true">👪</span>} label="Phụ huynh" value={profile.guardians.length} hint="liên hệ" />
      </div>

      <div className="grid grid-cols-1 gap-4">
        {/* Attendance detail */}
        <Card>
          <h2 className="text-base font-semibold text-ink-900">Chuyên cần</h2>
          {profile.attendance ? (
            <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
              <Detail label="Có mặt" value={profile.attendance.present} />
              <Detail label="Nghỉ có phép" value={profile.attendance.excusedAbsent} />
              <Detail label="Nghỉ KP" value={profile.attendance.unexcusedAbsent} />
              <Detail label="Đi muộn" value={profile.attendance.late} />
            </dl>
          ) : <p className="mt-3 text-sm text-ink-500">Chưa có dữ liệu điểm danh.</p>}
        </Card>
      </div>

      {/* Timeline */}
      <Card>
        <h2 className="text-base font-semibold text-ink-900">Lịch sử hoạt động & nhận xét</h2>
        {profile.recent_events.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {profile.recent_events.map((e) => (
              <li key={e.id} className="flex items-center justify-between border-b border-canvas-100 pb-2 text-sm">
                <span className="text-ink-700">{e.description ?? e.category}{e.points_delta !== null ? <span className={e.points_delta >= 0 ? "text-emerald-600" : "text-rose-600"}> ({e.points_delta >= 0 ? "+" : ""}{e.points_delta})</span> : null}</span>
                <span className="text-ink-400">{new Date(e.occurred_at).toLocaleDateString("vi-VN")}</span>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-sm text-ink-500">Chưa có hoạt động nào được ghi nhận.</p>}
      </Card>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-canvas-200 p-2">
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd className="text-lg font-semibold text-ink-900">{value}</dd>
    </div>
  );
}
