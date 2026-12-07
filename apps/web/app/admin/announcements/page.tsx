import React from "react";
import { AdminAnnouncementsPage } from "../../../components/admin/admin-announcements-page.js";
import { requireAdminPanelAccess } from "../../../lib/admin/admin-access.js";
import { listAdminAnnouncements } from "../../../lib/announcements/announcement-service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";

export const dynamic = "force-dynamic";

export default async function AdminAnnouncementsRoute(): Promise<JSX.Element> {
  const supabase = await createServerSupabase();
  await requireAdminPanelAccess(supabase);
  const announcements = await listAdminAnnouncements(createServiceSupabase(), { pageSize: 50 });
  return <AdminAnnouncementsPage initial={announcements} />;
}
