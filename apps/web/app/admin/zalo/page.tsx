import React from "react";
import { AdminZaloConnectionsPage } from "../../../components/admin/admin-zalo-connections-page.js";
import { requireAdminPanelAccess } from "../../../lib/admin/admin-access.js";
import { listZaloConnections } from "../../../lib/admin/zalo-connections-service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";

export const dynamic = "force-dynamic";

export default async function AdminZaloConnectionsRoute(): Promise<JSX.Element> {
  const supabase = await createServerSupabase();
  await requireAdminPanelAccess(supabase);
  const connections = await listZaloConnections(createServiceSupabase());
  return <AdminZaloConnectionsPage initial={connections} />;
}
