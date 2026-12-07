import React from "react";
import { AdminStoreCategoriesPage } from "../../../../components/admin/store/admin-store-categories-page.js";
import { requireAdminPanelAccess } from "../../../../lib/admin/admin-access.js";
import { getAdminStoreForm } from "../../../../lib/store/admin-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export default async function AdminStoreCategoriesRoute(): Promise<JSX.Element> {
  const session = await createServerSupabase();
  const access = await requireAdminPanelAccess(session);
  const service = createServiceSupabase();
  const catalog = await getAdminStoreForm(service, access.userId);
  return <AdminStoreCategoriesPage initial={catalog.categories} canManageStore={access.canManageStore} />;
}
