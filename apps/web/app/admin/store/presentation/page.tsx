import React from "react";
import { AdminStorePresentationPage } from "../../../../components/admin/store/admin-store-presentation-page.js";
import { requireAdminPanelAccess } from "../../../../lib/admin/admin-access.js";
import { listAdminStore } from "../../../../lib/store/admin-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
export default async function AdminStorePresentationRoute(): Promise<JSX.Element> { const session = await createServerSupabase(); const access = await requireAdminPanelAccess(session); const service = createServiceSupabase(); const catalog = await listAdminStore(service); return <AdminStorePresentationPage initial={catalog} canManageStore={access.canManageStore} />; }
