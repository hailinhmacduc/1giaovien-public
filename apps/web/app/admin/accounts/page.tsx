import React from "react";
import { AdminAccountsPage } from "../../../components/admin/admin-accounts-page.js";
import { listAdminAccountPage } from "../../../lib/admin/admin-account-service.js";
import { listAdminActivationCodes } from "../../../lib/admin/admin-activation-code-service.js";
import { listAdminTrialCampaigns } from "../../../lib/admin/admin-trial-campaign-service.js";
import { requireAdminPanelAccess } from "../../../lib/admin/admin-access.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";

export default async function AdminAccountsRoute(): Promise<JSX.Element> {
  const supabase = await createServerSupabase();
  const access = await requireAdminPanelAccess(supabase);
  const service = createServiceSupabase();
  const [accounts, activationCodes, trialCampaigns] = await Promise.all([
    listAdminAccountPage(service),
    listAdminActivationCodes(service),
    listAdminTrialCampaigns(service, { page: 1, pageSize: 20 }),
  ]);
  return (
    <AdminAccountsPage
      accounts={accounts.accounts}
      accountPage={accounts}
      activationCodes={activationCodes}
      trialCampaigns={trialCampaigns.campaigns}
      trialCampaignTotal={trialCampaigns.total}
      trialCampaignPage={trialCampaigns.page}
      trialCampaignPageSize={trialCampaigns.pageSize}
      canManagePlatform={access.canManagePlatform}
      canIssueActivationCodes={access.canIssueActivationCodes}
    />
  );
}
