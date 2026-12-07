import React from "react";
import { AdminStoreCatalogPage } from "../../../components/admin/store/admin-store-catalog-page.js";
import { requireAdminPanelAccess } from "../../../lib/admin/admin-access.js";
import { getAdminStorePage } from "../../../lib/store/admin-service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";

export default async function AdminStoreRoute(): Promise<JSX.Element> {
  const session = await createServerSupabase();
  const access = await requireAdminPanelAccess(session);
  const service = createServiceSupabase();
  const initial = await getAdminStorePage(service, {}, access.userId);

  return <AdminStoreCatalogPage initial={initial.store} initialPage={initial} canManageStore={access.canManageStore} />;
}
