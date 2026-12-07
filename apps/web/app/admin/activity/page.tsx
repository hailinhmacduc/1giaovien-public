import React from "react";
import { AdminActivityPage } from "../../../components/admin/admin-activity-page.js";
import { getCachedAdminSummary } from "../../../lib/admin/admin-summary-service.js";
import { requireAdminPanelAccess } from "../../../lib/admin/admin-access.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";

export default async function AdminActivityRoute(): Promise<JSX.Element> {
  const supabase = await createServerSupabase();
  const access = await requireAdminPanelAccess(supabase);
  const service = createServiceSupabase();
  const analytics = await getCachedAdminSummary(service, access, { surface: "activity" });
  return <AdminActivityPage activities={analytics.activities} />;
}
