import React from "react";
import { AdminContentPage } from "../../../components/admin/admin-content-page.js";
import { getAdminContentPage } from "../../../lib/admin/admin-summary-service.js";
import { requireAdminPanelAccess } from "../../../lib/admin/admin-access.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";

export default async function AdminContentRoute(): Promise<JSX.Element> {
  const supabase = await createServerSupabase();
  await requireAdminPanelAccess(supabase);
  const service = createServiceSupabase();
  const content = await getAdminContentPage(service);
  return <AdminContentPage initial={content} />;
}
