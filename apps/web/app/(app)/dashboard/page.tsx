import { DashboardPage } from "../../../components/dashboard/dashboard-page.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { getWorkspaceSettings } from "../../../lib/settings/settings-service.js";
import { redirect } from "next/navigation";

export default async function DashboardRoute() {
  const db = await createServerSupabase();
  const { data: { user } } = await db.auth.getUser();
  if (user) {
    const workspace = await getWorkspaceSettings(db, user.id);
    if (workspace?.preschool_enabled && workspace.default_workspace === "preschool") redirect("/preschool");
  }
  return <DashboardPage />;
}
