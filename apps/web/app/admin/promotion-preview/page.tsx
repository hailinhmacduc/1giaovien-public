import type { Metadata } from "next";
import React from "react";
import { ActivationPromoAdmin } from "../../../components/admin/activation-promo-admin.js";
import { listAdminPromotionCodes } from "../../../lib/admin/admin-promotion-code-service.js";
import { requireAdminPanelAccess } from "../../../lib/admin/admin-access.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";

export const metadata: Metadata = {
  title: "Khuyến mãi & mã kích hoạt | 1giaovien",
  robots: { index: false, follow: false },
};

export default async function ActivationPromoAdminRoute(): Promise<JSX.Element> {
  const session = await createServerSupabase();
  const access = await requireAdminPanelAccess(session);
  const promotionCodes = await listAdminPromotionCodes(createServiceSupabase());
  return <ActivationPromoAdmin promotionCodes={promotionCodes} canManagePromotionCodes={access.canManagePlatform} />;
}
