import { redirect } from "next/navigation";
import { requireAdminPanelAccess } from "../../../lib/admin/admin-access.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";

/** Quota AI was folded into /admin/traffic; old links and bookmarks land there. */
export default async function AdminBehaviorRoute(): Promise<never> {
  await requireAdminPanelAccess(await createServerSupabase());
  redirect("/admin/traffic");
}
