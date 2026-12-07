import React from "react";
import { AdminStoreItemPage } from "../../../../components/admin/store/admin-store-item-page.js";
import { requireAdminPanelAccess } from "../../../../lib/admin/admin-access.js";
import { getAdminStoreForm } from "../../../../lib/store/admin-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export default async function AdminStoreCreateRoute(): Promise<JSX.Element> {
  const session = await createServerSupabase();
  const access = await requireAdminPanelAccess(session);
  const service = createServiceSupabase();
  const store = await getAdminStoreForm(service, access.userId);
  return <AdminStoreItemPage mode="create" categories={store.categories.filter((category) => category.isActive)} />;
}
