import React from "react";
import { AdminGoogleIntegrationPage } from "../../../../components/admin/admin-google-integration-page.js";
import { requireAdminPanelAccess } from "../../../../lib/admin/admin-access.js";
import { getGoogleIntegrationView } from "../../../../lib/admin/google-integration-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export default async function AdminGoogleIntegrationRoute(): Promise<JSX.Element> {
  const supabase = await createServerSupabase();
  await requireAdminPanelAccess(supabase);
  const initial = await getGoogleIntegrationView(createServiceSupabase());
  return <AdminGoogleIntegrationPage initial={initial} />;
}
