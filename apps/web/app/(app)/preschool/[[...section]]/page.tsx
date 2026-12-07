import { notFound } from "next/navigation";
import { PreschoolWorkspace } from "../../../../components/preschool/preschool-workspace.js";
import { PreschoolClasses } from "../../../../components/preschool/preschool-classes.js";
import { PreschoolClassDetail } from "../../../../components/preschool/preschool-class-detail.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { getWorkspaceSettings } from "../../../../lib/settings/settings-service.js";
export default async function PreschoolPage({
  params,
}: {
  params: Promise<{ section?: string[] }>;
}) {
  const { section = [] } = await params;
  const view = section[0] ?? "home";
  if (
    (section.length > 1 && view !== "classes") ||
    section.length > 2 ||
    ![
      "home",
      "plans",
      "activities",
      "visuals",
      "printables",
      "calendar",
      "classes",
    ].includes(view)
  )
    notFound();
  const db = await createServerSupabase();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return null;
  const [workspace, { data: profile }] = await Promise.all([
    getWorkspaceSettings(db, user.id),
    db
      .from("teacher_profiles")
      .select("full_name")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);
  if (view === "classes") {
    return section[1] ? (
      <PreschoolClassDetail classId={section[1]} teacherName={profile?.full_name ?? ""} />
    ) : (
      <PreschoolClasses teacherName={profile?.full_name ?? ""} ages={workspace?.age_groups ?? []} />
    );
  }
  return (
    <PreschoolWorkspace
      view={view}
      userId={user.id}
      teacherName={profile?.full_name ?? ""}
      ages={workspace?.age_groups ?? []}
    />
  );
}
