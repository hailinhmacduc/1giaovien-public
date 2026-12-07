import React from "react";
import { AdminPanelPage } from "../../components/admin/admin-panel-page.js";
import { getCachedAdminSummary } from "../../lib/admin/admin-summary-service.js";
import { requireAdminPanelAccess } from "../../lib/admin/admin-access.js";
import { createServiceSupabase } from "../../lib/supabase/service.js";
import { createServerSupabase } from "../../lib/supabase/server.js";

export default async function AdminPage(): Promise<JSX.Element> {
  const supabase = await createServerSupabase();
  const access = await requireAdminPanelAccess(supabase);
  const service = createServiceSupabase();
  const analytics = await getCachedAdminSummary(service, access, { surface: "overview" });
  return (
    <AdminPanelPage
      analytics={analytics}
      remoteRanges
      canManagePlatform={access.canManagePlatform}
    />
  );
}
