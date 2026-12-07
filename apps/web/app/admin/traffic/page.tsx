import React from "react";
import { AdminTrafficPage } from "../../../components/admin/admin-traffic-page.js";
import { getCachedAdminSummary } from "../../../lib/admin/admin-summary-service.js";
import { requireAdminPanelAccess } from "../../../lib/admin/admin-access.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";

export default async function AdminTrafficRoute(): Promise<JSX.Element> {
  const supabase = await createServerSupabase();
  const access = await requireAdminPanelAccess(supabase);
  const service = createServiceSupabase();
  const analytics = await getCachedAdminSummary(service, access, { surface: "traffic" });
  return <AdminTrafficPage initial={analytics} />;
}
