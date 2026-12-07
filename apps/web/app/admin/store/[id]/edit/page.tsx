import React from "react";
import { notFound } from "next/navigation";
import { AdminStoreItemPage, type AdminStoreInitialNotice } from "../../../../../components/admin/store/admin-store-item-page.js";
import type { AdminStoreUploadFailureCode } from "../../../../../components/admin/store/admin-store-upload.js";
import { requireAdminPanelAccess } from "../../../../../lib/admin/admin-access.js";
import { getAdminStoreItem } from "../../../../../lib/store/admin-service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

const RECOVERY_STAGES = new Set(["uploading-image", "assigning-image", "uploading-download"]);

export default async function AdminStoreEditRoute({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }): Promise<JSX.Element> {
  const session = await createServerSupabase();
  await requireAdminPanelAccess(session);
  const service = createServiceSupabase();
  const route = await params;
  const catalog = await getAdminStoreItem(service, route.id);
  const item = catalog.item;
  if (!item) notFound();
  const query = await searchParams;
  return <AdminStoreItemPage mode="edit" categories={catalog.categories.filter((category) => category.isActive)} item={item} initialNotice={noticeFromQuery(query)} />;
}

function noticeFromQuery(query: Record<string, string | string[] | undefined>): AdminStoreInitialNotice {
  const created = query.created === "1";
  if (query.published === "1") return { kind: "published" };
  if (query.publish === "failed") return { kind: "publish-failed" };
  const uploadFailed = query.upload === "failed";
  const stage = typeof query.stage === "string" && RECOVERY_STAGES.has(query.stage) ? query.stage : null;
  const code = typeof query.code === "string" && isUploadFailureCode(query.code) ? query.code : undefined;
  if (uploadFailed && stage) return { kind: "upload-failed", stage: stage as "uploading-image" | "assigning-image" | "uploading-download", code };
  return created ? { kind: "draft-saved" } : null;
}

function isUploadFailureCode(value: string): value is AdminStoreUploadFailureCode {
  return [
    "STORE_INVALID_INPUT",
    "STORE_UPLOAD_INVALID",
    "STORE_ZIP_UNSAFE_PATH",
    "STORE_ZIP_EXECUTABLE",
    "STORE_ZIP_ENTRYPOINT_MISSING",
    "STORE_INTERNAL_ERROR",
  ].includes(value as AdminStoreUploadFailureCode);
}
