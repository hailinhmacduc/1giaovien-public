"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Ban,
  Check,
  Copy,
  Download,
  Eye,
  Loader2,
  Plus,
  Search,
  Ticket,
  Trash2,
  X,
} from "../ui/icons.js";
import { Card } from "../ui/card.js";
import type {
  AdminTrialCampaign,
  AdminTrialCampaignCode,
  AdminTrialCampaignCreateInput,
  AdminTrialCampaignPlan,
} from "../../lib/admin/admin-trial-campaign-service.js";
import { adminPlanLabel } from "../../lib/admin/plan-labels.js";
import { AdminPagination } from "./admin-pagination.js";

type CreatedCode = { code: string; codeHash: string };
type CampaignDetail = {
  campaign: AdminTrialCampaign;
  codes: AdminTrialCampaignCode[];
  page: number;
  pageSize: number;
  total: number;
};

const PLAN_LABEL: Record<AdminTrialCampaignPlan, string> = {
  lite: adminPlanLabel("lite"),
  medium: adminPlanLabel("medium"),
  pro: adminPlanLabel("pro"),
  max: adminPlanLabel("max"),
};

function dateLabel(value: string | null): string {
  if (!value) return "Không đặt hạn";
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(new Date(value));
}

function statusLabel(status: AdminTrialCampaign["status"]): string {
  if (status === "active") return "Đang hoạt động";
  if (status === "revoked") return "Đã thu hồi";
  return "Hết hạn";
}

function statusClass(status: AdminTrialCampaign["status"]): string {
  if (status === "active") return "bg-jade-50 text-jade-700";
  if (status === "revoked") return "bg-red-50 text-red-700";
  return "bg-canvas-100 text-ink-500";
}

function codeStatusClass(status: AdminTrialCampaignCode["status"]): string {
  if (status === "available") return "bg-jade-50 text-jade-700";
  if (status === "redeemed") return "bg-brand-50 text-brand-700";
  return "bg-canvas-100 text-ink-500";
}

function codeStatusLabel(status: AdminTrialCampaignCode["status"]): string {
  if (status === "available") return "Chưa dùng";
  if (status === "redeemed") return "Đã kích hoạt";
  return "Đã thu hồi";
}

function errorLabel(error: unknown, fallback: string): string {
  if (!error || typeof error !== "object") return fallback;
  const code = (error as { error?: unknown }).error;
  if (code === "invalid_input") return "Thông tin chiến dịch chưa hợp lệ.";
  if (code === "already_redeemed")
    return "Chiến dịch đã có mã được dùng nên không thể sửa thông tin này.";
  if (code === "not_found") return "Không tìm thấy chiến dịch.";
  return fallback;
}

async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("clipboard_unavailable");
}

export function downloadTrialCampaignCsv(
  campaign: AdminTrialCampaign,
  codes: CreatedCode[],
): void {
  const rows = [
    ["Chiến dịch", "Mã kích hoạt", "Gói", "Thời hạn (ngày)"],
    ...codes.map((code) => [
      campaign.name,
      code.code,
      PLAN_LABEL[campaign.plan],
      String(campaign.durationDays),
    ]),
  ];
  const csv = `\ufeff${rows.map((row) => row.map((value) => `"${value.replaceAll('"', '""')}"`).join(",")).join("\r\n")}\r\n`;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${campaign.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/gu, "") || "trial-campaign"}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function AdminTrialCampaigns({
  initialCampaigns = [],
  initialTotal = initialCampaigns.length,
  initialPage = 1,
  initialPageSize = 20,
  canManage = false,
}: {
  initialCampaigns?: AdminTrialCampaign[];
  initialTotal?: number;
  initialPage?: number;
  initialPageSize?: number;
  canManage?: boolean;
}): JSX.Element {
  const [campaigns, setCampaigns] = useState(initialCampaigns);
  const [campaignQuery, setCampaignQuery] = useState("");
  const [campaignPage, setCampaignPage] = useState(initialPage);
  const [campaignTotal, setCampaignTotal] = useState(initialTotal);
  const [campaignPageSize] = useState(initialPageSize);
  const [campaignBusy, setCampaignBusy] = useState(false);
  const [campaignError, setCampaignError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [campaignName, setCampaignName] = useState("");
  const [campaignPlan, setCampaignPlan] =
    useState<AdminTrialCampaignPlan>("lite");
  const [campaignDays, setCampaignDays] = useState("30");
  const [campaignCount, setCampaignCount] = useState("100");
  const [campaignExpiry, setCampaignExpiry] = useState("");
  const [createdBatch, setCreatedBatch] = useState<{
    campaign: AdminTrialCampaign;
    codes: CreatedCode[];
  } | null>(null);
  const [detail, setDetail] = useState<CampaignDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailQuery, setDetailQuery] = useState("");
  const [detailPage, setDetailPage] = useState(1);
  // The drawer renders in a portal above the console, so Esc is the only
  // keyboard way out of it.
  useEffect(() => {
    if (!detail) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setDetail(null); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [detail]);
  const [revokeCampaign, setRevokeCampaign] =
    useState<AdminTrialCampaign | null>(null);
  const [revokeCode, setRevokeCode] = useState<AdminTrialCampaignCode | null>(
    null,
  );
  const [deleteCampaign, setDeleteCampaign] =
    useState<AdminTrialCampaign | null>(null);
  const [mutationBusy, setMutationBusy] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [copiedCodeHash, setCopiedCodeHash] = useState<string | null>(null);
  const plaintextByCampaign = useRef(new Map<string, Map<string, string>>());

  const visibleCampaigns = useMemo(() => {
    return campaigns;
  }, [campaigns]);

  const resetCreate = () => {
    setCreateOpen(false);
    setCreatedBatch(null);
    setCreateError(null);
    setCampaignName("");
    setCampaignPlan("lite");
    setCampaignDays("30");
    setCampaignCount("100");
    setCampaignExpiry("");
  };

  const submitCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreateBusy(true);
    setCreateError(null);
    const input: AdminTrialCampaignCreateInput = {
      name: campaignName.trim(),
      plan: campaignPlan,
      durationDays: Number(campaignDays),
      codeCount: Number(campaignCount),
      // Date inputs are calendar dates in the Admin's Vietnam timezone. Store
      // the end of that local day instead of accidentally extending it by 7h.
      expiresAt: campaignExpiry
        ? new Date(`${campaignExpiry}T23:59:59.999+07:00`).toISOString()
        : null,
    };
    try {
      const response = await fetch("/api/admin/trial-campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const payload = (await response.json().catch(() => null)) as {
        campaign?: AdminTrialCampaign;
        codes?: CreatedCode[];
        error?: string;
      } | null;
      if (!response.ok || !payload?.campaign || !Array.isArray(payload.codes))
        throw payload ?? new Error("trial_campaign_create_failed");
      plaintextByCampaign.current.set(
        payload.campaign.id,
        new Map(payload.codes.map((code) => [code.codeHash, code.code])),
      );
      setCampaigns((current) => [
        payload.campaign as AdminTrialCampaign,
        ...current.filter((item) => item.id !== payload.campaign?.id),
      ]);
      setCampaignTotal((current) => current + 1);
      setCampaignPage(1);
      setCreatedBatch({ campaign: payload.campaign, codes: payload.codes });
    } catch (error) {
      setCreateError(
        errorLabel(error, "Không thể tạo chiến dịch. Vui lòng thử lại."),
      );
    } finally {
      setCreateBusy(false);
    }
  };

  const loadCampaigns = async (page: number, query = campaignQuery) => {
    setCampaignBusy(true);
    setCampaignError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(campaignPageSize),
      });
      if (query.trim()) params.set("q", query.trim());
      const response = await fetch(
        `/api/admin/trial-campaigns?${params.toString()}`,
      );
      const payload = (await response.json().catch(() => null)) as {
        campaigns?: AdminTrialCampaign[];
        page?: number;
        pageSize?: number;
        total?: number;
        error?: string;
      } | null;
      if (!response.ok || !payload || !Array.isArray(payload.campaigns))
        throw payload ?? new Error("trial_campaign_list_failed");
      setCampaigns(payload.campaigns);
      setCampaignPage(payload.page ?? page);
      setCampaignTotal(payload.total ?? payload.campaigns.length);
    } catch (error) {
      setCampaignError(
        errorLabel(error, "Không thể tải danh sách chiến dịch."),
      );
    } finally {
      setCampaignBusy(false);
    }
  };

  const loadDetail = async (
    campaignId: string,
    page = 1,
    query = detailQuery,
  ) => {
    setDetailBusy(true);
    setDetailError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: "25",
      });
      if (query.trim()) params.set("q", query.trim());
      const response = await fetch(
        `/api/admin/trial-campaigns/${campaignId}?${params.toString()}`,
      );
      const payload = (await response.json().catch(() => null)) as
        | CampaignDetail
        | { error?: string }
        | null;
      if (
        !response.ok ||
        !payload ||
        !("campaign" in payload) ||
        !Array.isArray(payload.codes)
      )
        throw payload ?? new Error("trial_campaign_detail_failed");
      setDetail(payload);
      setDetailPage(page);
    } catch (error) {
      setDetailError(errorLabel(error, "Không thể tải chi tiết chiến dịch."));
    } finally {
      setDetailBusy(false);
    }
  };

  /**
   * The server returns the code whenever it can decrypt it, which is what makes
   * copying work in a session that did not create the campaign. The
   * create-time map stays as a fallback for campaigns issued before codes were
   * kept encrypted, and for a deployment with no encryption key configured.
   */
  const codePlaintext = (item: AdminTrialCampaignCode): string | null =>
    item.code ??
    (detail
      ? plaintextByCampaign.current.get(detail.campaign.id)?.get(item.codeHash) ??
        null
      : null);

  const copyCode = async (item: AdminTrialCampaignCode) => {
    if (item.status !== "available") return;
    const plaintext = codePlaintext(item);
    if (!plaintext) return;
    try {
      await copyText(plaintext);
      setCopiedCodeHash(item.codeHash);
    } catch {
      setMutationError(
        "Không thể sao chép tự động. Hãy tải CSV mã ở cửa sổ tạo chiến dịch.",
      );
    }
  };

  const downloadCurrentCampaign = (campaign: AdminTrialCampaign) => {
    const plaintext = plaintextByCampaign.current.get(campaign.id);
    if (!plaintext || plaintext.size === 0) return;
    downloadTrialCampaignCsv(
      campaign,
      [...plaintext.entries()].map(([codeHash, code]) => ({ codeHash, code })),
    );
  };

  const confirmCampaignRevoke = async () => {
    if (!revokeCampaign) return;
    setMutationBusy(true);
    setMutationError(null);
    try {
      const response = await fetch(
        `/api/admin/trial-campaigns/${revokeCampaign.id}/revoke`,
        { method: "POST" },
      );
      const payload = (await response.json().catch(() => null)) as {
        campaign?: AdminTrialCampaign;
        error?: string;
      } | null;
      if (!response.ok || !payload?.campaign)
        throw payload ?? new Error("trial_campaign_revoke_failed");
      setCampaigns((current) =>
        current.map((item) =>
          item.id === payload.campaign?.id
            ? (payload.campaign as AdminTrialCampaign)
            : item,
        ),
      );
      if (detail?.campaign.id === payload.campaign.id)
        setDetail((current) =>
          current
            ? { ...current, campaign: payload.campaign as AdminTrialCampaign }
            : current,
        );
      setRevokeCampaign(null);
    } catch (error) {
      setMutationError(errorLabel(error, "Không thể thu hồi chiến dịch."));
    } finally {
      setMutationBusy(false);
    }
  };

  const confirmCampaignDelete = async () => {
    if (!deleteCampaign) return;
    setMutationBusy(true);
    setMutationError(null);
    try {
      const response = await fetch(
        `/api/admin/trial-campaigns/${deleteCampaign.id}`,
        { method: "DELETE" },
      );
      const payload = (await response.json().catch(() => null)) as {
        id?: string;
        error?: string;
      } | null;
      if (!response.ok)
        throw payload ?? new Error("trial_campaign_delete_failed");
      const removedId = deleteCampaign.id;
      setCampaigns((current) => current.filter((item) => item.id !== removedId));
      setCampaignTotal((current) => Math.max(0, current - 1));
      plaintextByCampaign.current.delete(removedId);
      if (detail?.campaign.id === removedId) setDetail(null);
      setDeleteCampaign(null);
      // The page is now short one row, so refresh it — and step back a page
      // when the deleted campaign was the only row left on the last page.
      const nextPage =
        campaigns.length <= 1 && campaignPage > 1
          ? campaignPage - 1
          : campaignPage;
      await loadCampaigns(nextPage);
    } catch (error) {
      setMutationError(errorLabel(error, "Không thể xóa chiến dịch."));
    } finally {
      setMutationBusy(false);
    }
  };

  const confirmCodeRevoke = async () => {
    if (!revokeCode || !detail) return;
    setMutationBusy(true);
    setMutationError(null);
    try {
      const response = await fetch("/api/admin/activation-codes", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codeHash: revokeCode.codeHash }),
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok)
        throw payload ?? new Error("activation_code_revoke_failed");
      await loadDetail(detail.campaign.id, detailPage);
      setRevokeCode(null);
    } catch (error) {
      setMutationError(errorLabel(error, "Không thể thu hồi mã."));
    } finally {
      setMutationBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="trial-campaigns-title"
      className="mt-6 overflow-hidden rounded-2xl border border-canvas-200 bg-canvas-50 shadow-sm"
    >
      <div className="flex flex-col gap-4 border-b border-canvas-200 px-4 py-4 sm:flex-row sm:items-end sm:justify-between sm:px-5">
        <div>
          <div className="flex items-center gap-2">
            <Ticket className="h-5 w-5 text-brand-600" aria-hidden="true" />
            <h2
              id="trial-campaigns-title"
              className="text-base font-semibold text-ink-900"
            >
              Chiến dịch dùng thử
            </h2>
          </div>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-500">
            Tạo nhanh 1–1.000 mã riêng, theo dõi số đã dùng và quản lý theo từng
            chiến dịch.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <form
            className="relative block"
            onSubmit={(event) => {
              event.preventDefault();
              void loadCampaigns(1);
            }}
          >
            <label>
              <span className="sr-only">Tìm chiến dịch</span>
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
                aria-hidden="true"
              />
              <input
                aria-label="Tìm chiến dịch"
                value={campaignQuery}
                onChange={(event) => setCampaignQuery(event.target.value)}
                placeholder="Tìm chiến dịch"
                className="min-h-10 w-full rounded-xl border border-canvas-300 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-brand-500 sm:w-52"
              />
            </label>
          </form>
          {canManage ? (
            <button
              type="button"
              onClick={() => {
                setCreateOpen(true);
                setCreatedBatch(null);
                setCreateError(null);
              }}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Tạo chiến dịch
            </button>
          ) : null}
        </div>
      </div>
      {mutationError ? (
        <p
          role="alert"
          className="mx-4 mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:mx-5"
        >
          {mutationError}
        </p>
      ) : null}
      {campaignError ? (
        <p
          role="alert"
          className="mx-4 mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:mx-5"
        >
          {campaignError}
        </p>
      ) : null}
      {visibleCampaigns.length === 0 ? (
        <div className="px-5 py-9 text-center text-sm text-ink-500">
          {campaignQuery
            ? "Không tìm thấy chiến dịch phù hợp."
            : "Chưa có chiến dịch dùng thử. Hãy tạo lô mã đầu tiên."}
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-[860px] w-full text-left text-sm">
              <thead className="bg-canvas-100/70 text-xs uppercase tracking-[0.08em] text-ink-500">
                <tr>
                  <th className="px-5 py-3 font-semibold">Chiến dịch</th>
                  <th className="px-5 py-3 font-semibold">Gói / thời hạn</th>
                  <th className="px-5 py-3 font-semibold">Tiến độ</th>
                  <th className="px-5 py-3 font-semibold">Trạng thái</th>
                  <th className="px-5 py-3 text-right font-semibold">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-canvas-200">
                {visibleCampaigns.map((item) => (
                  <tr key={item.id}>
                    <td className="px-5 py-4">
                      <p className="font-semibold text-ink-900">{item.name}</p>
                      <p className="mt-1 text-xs text-ink-500">
                        Tạo {dateLabel(item.createdAt)} ·{" "}
                        {item.codeCount.toLocaleString("vi-VN")} mã
                      </p>
                    </td>
                    <td className="px-5 py-4">
                      <p className="font-semibold text-ink-900">
                        {PLAN_LABEL[item.plan]}
                      </p>
                      <p className="mt-1 text-xs text-ink-500">
                        {item.durationDays} ngày · hết hạn{" "}
                        {dateLabel(item.expiresAt)}
                      </p>
                    </td>
                    <td className="px-5 py-4">
                      <p className="font-semibold text-ink-900">
                        Đã dùng {item.redeemedCount.toLocaleString("vi-VN")}
                      </p>
                      <p className="mt-1 text-xs text-ink-500">
                        Còn lại {item.availableCount.toLocaleString("vi-VN")} /{" "}
                        {item.totalCount.toLocaleString("vi-VN")}
                      </p>
                      <div className="mt-2 h-1.5 w-40 overflow-hidden rounded-full bg-canvas-200">
                        <div
                          className="h-full rounded-full bg-brand-500"
                          style={{
                            width: `${item.totalCount ? Math.min(100, (item.redeemedCount * 100) / item.totalCount) : 0}%`,
                          }}
                        />
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass(item.status)}`}
                      >
                        {statusLabel(item.status)}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void loadDetail(item.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-canvas-300 px-3 py-2 text-xs font-semibold text-ink-700 hover:bg-canvas-100"
                          aria-label={`Xem chi tiết: ${item.name}`}
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          Xem chi tiết
                        </button>
                        {plaintextByCampaign.current.get(item.id)?.size ? (
                          <button
                            type="button"
                            onClick={() => downloadCurrentCampaign(item)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                            aria-label={`Tải CSV: ${item.name}`}
                          >
                            <Download
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Tải CSV
                          </button>
                        ) : null}
                        {canManage && item.status === "active" ? (
                          <button
                            type="button"
                            onClick={() => {
                              setRevokeCampaign(item);
                              setMutationError(null);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                            aria-label={`Thu hồi chiến dịch: ${item.name}`}
                          >
                            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                            Thu hồi
                          </button>
                        ) : null}
                        {canManage ? (
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteCampaign(item);
                              setMutationError(null);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                            aria-label={`Xóa hẳn chiến dịch: ${item.name}`}
                          >
                            <Trash2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Xóa hẳn
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-3 p-4 md:hidden">
            {visibleCampaigns.map((item) => (
              <article
                key={item.id}
                className="rounded-xl border border-canvas-200 bg-white p-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-ink-900">{item.name}</h3>
                    <p className="mt-1 text-xs text-ink-500">
                      {item.codeCount.toLocaleString("vi-VN")} mã ·{" "}
                      {PLAN_LABEL[item.plan]} · {item.durationDays} ngày
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusClass(item.status)}`}
                  >
                    {statusLabel(item.status)}
                  </span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <p className="text-xs text-ink-500">Đã dùng</p>
                    <p className="mt-1 font-semibold text-ink-900">
                      {item.redeemedCount.toLocaleString("vi-VN")}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-ink-500">Còn lại</p>
                    <p className="mt-1 font-semibold text-ink-900">
                      {item.availableCount.toLocaleString("vi-VN")}
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void loadDetail(item.id)}
                    className="min-h-10 min-w-0 flex-1 rounded-lg border border-canvas-300 px-3 py-2 text-xs font-semibold text-ink-700"
                    aria-label={`Xem chi tiết: ${item.name}`}
                  >
                    <Eye
                      className="mr-1 inline h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                    Chi tiết
                  </button>
                  {plaintextByCampaign.current.get(item.id)?.size ? (
                    <button
                      type="button"
                      onClick={() => downloadCurrentCampaign(item)}
                      className="min-h-10 min-w-0 flex-1 rounded-lg border border-brand-200 px-3 py-2 text-xs font-semibold text-brand-700"
                      aria-label={`Tải CSV: ${item.name}`}
                    >
                      <Download
                        className="mr-1 inline h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                      CSV mã
                    </button>
                  ) : null}
                  {canManage && item.status === "active" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setRevokeCampaign(item);
                        setMutationError(null);
                      }}
                      className="min-h-10 min-w-0 flex-1 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700"
                      aria-label={`Thu hồi chiến dịch: ${item.name}`}
                    >
                      <Ban
                        className="mr-1 inline h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                      Thu hồi
                    </button>
                  ) : null}
                  {canManage ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteCampaign(item);
                        setMutationError(null);
                      }}
                      className="min-h-10 min-w-0 flex-1 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"
                      aria-label={`Xóa hẳn chiến dịch: ${item.name}`}
                    >
                      <Trash2
                        className="mr-1 inline h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                      Xóa hẳn
                    </button>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        </>
      )}
      {campaignTotal > campaignPageSize ? (
        <div className="flex items-center justify-between gap-3 border-t border-canvas-200 px-4 py-3 text-sm sm:px-5">
          <p className="text-ink-500">
            Trang {campaignPage} · {campaignTotal.toLocaleString("vi-VN")} chiến
            dịch
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={campaignPage <= 1 || campaignBusy}
              onClick={() => void loadCampaigns(campaignPage - 1)}
              className="min-h-10 rounded-lg border border-canvas-300 px-3 py-2 font-semibold text-ink-700 disabled:opacity-40"
            >
              Trước
            </button>
            <button
              type="button"
              disabled={
                campaignPage * campaignPageSize >= campaignTotal || campaignBusy
              }
              onClick={() => void loadCampaigns(campaignPage + 1)}
              className="min-h-10 rounded-lg border border-canvas-300 px-3 py-2 font-semibold text-ink-700 disabled:opacity-40"
            >
              Sau
            </button>
          </div>
        </div>
      ) : null}

      {canManage && createOpen ? createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/30 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) resetCreate();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="trial-campaign-dialog-title"
            className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl border border-canvas-200 bg-canvas-50 p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">
                  Phát hành hàng loạt
                </p>
                <h2
                  id="trial-campaign-dialog-title"
                  className="mt-1 text-xl font-semibold text-ink-900"
                >
                  Tạo chiến dịch dùng thử
                </h2>
                <p className="mt-2 text-sm leading-5 text-ink-500">
                  Mỗi mã chỉ kích hoạt được một tài khoản. Bạn có thể tải CSV
                  ngay sau khi tạo.
                </p>
              </div>
              <button
                type="button"
                onClick={resetCreate}
                aria-label="Đóng tạo chiến dịch"
                className="rounded-lg p-2 text-ink-500 hover:bg-canvas-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {createError ? (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                {createError}
              </p>
            ) : null}
            {createdBatch ? (
              <div className="mt-5 space-y-4">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <div className="flex items-start gap-3">
                    <Check
                      className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-semibold text-emerald-900">
                        Đã tạo{" "}
                        {createdBatch.codes.length.toLocaleString("vi-VN")} mã
                      </p>
                      <p className="mt-1 text-sm text-emerald-800">
                        {createdBatch.campaign.name} ·{" "}
                        {PLAN_LABEL[createdBatch.campaign.plan]} ·{" "}
                        {createdBatch.campaign.durationDays} ngày
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      downloadTrialCampaignCsv(
                        createdBatch.campaign,
                        createdBatch.codes,
                      )
                    }
                    className="mt-4 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
                    aria-label="Tải CSV mã"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Tải CSV mã
                  </button>
                </div>
                <div className="max-h-48 overflow-y-auto rounded-xl border border-canvas-200 bg-white p-3">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink-500">
                    Xem nhanh mã vừa tạo
                  </p>
                  {createdBatch.codes.slice(0, 10).map((item) => (
                    <code
                      key={item.codeHash}
                      className="block break-all py-1 text-xs text-ink-800"
                    >
                      {item.code}
                    </code>
                  ))}
                  {createdBatch.codes.length > 10 ? (
                    <p className="mt-2 text-xs text-ink-500">
                      Còn{" "}
                      {(createdBatch.codes.length - 10).toLocaleString("vi-VN")}{" "}
                      mã trong file CSV.
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={resetCreate}
                  className="min-h-10 w-full rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700"
                  aria-label="Đóng kết quả tạo mã"
                >
                  Đóng
                </button>
              </div>
            ) : (
              <form
                className="mt-5 space-y-4"
                onSubmit={(event) => void submitCreate(event)}
              >
                <label className="block text-sm font-medium text-ink-700">
                  Tên chiến dịch
                  <input
                    aria-label="Tên chiến dịch"
                    required
                    value={campaignName}
                    onChange={(event) => setCampaignName(event.target.value)}
                    maxLength={120}
                    placeholder="Dùng thử tháng 9"
                    className="mt-2 min-h-11 w-full rounded-xl border border-soft bg-white px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                  />
                </label>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm font-medium text-ink-700">
                    Gói
                    <select
                      aria-label="Gói chiến dịch"
                      value={campaignPlan}
                      onChange={(event) =>
                        setCampaignPlan(
                          event.target.value as AdminTrialCampaignPlan,
                        )
                      }
                      className="mt-2 min-h-11 w-full rounded-xl border border-soft bg-white px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                    >
                      <option value="lite">Lite</option>
                      <option value="medium">Standard</option>
                      <option value="pro">Pro</option>
                      <option value="max">Team</option>
                    </select>
                  </label>
                  <label className="block text-sm font-medium text-ink-700">
                    Thời hạn (ngày)
                    <input
                      aria-label="Thời hạn chiến dịch"
                      type="number"
                      min="1"
                      max="3650"
                      required
                      value={campaignDays}
                      onChange={(event) => setCampaignDays(event.target.value)}
                      className="mt-2 min-h-11 w-full rounded-xl border border-soft bg-white px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                    />
                  </label>
                </div>
                <label className="block text-sm font-medium text-ink-700">
                  Số lượng mã{" "}
                  <span className="font-normal text-ink-500">
                    (tối đa 1.000)
                  </span>
                  <input
                    aria-label="Số lượng mã"
                    type="number"
                    min="1"
                    max="1000"
                    required
                    value={campaignCount}
                    onChange={(event) => setCampaignCount(event.target.value)}
                    className="mt-2 min-h-11 w-full rounded-xl border border-soft bg-white px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                  />
                </label>
                <label className="block text-sm font-medium text-ink-700">
                  Ngày hết hạn{" "}
                  <span className="font-normal text-ink-500">(tùy chọn)</span>
                  <input
                    aria-label="Ngày hết hạn chiến dịch"
                    type="date"
                    value={campaignExpiry}
                    onChange={(event) => setCampaignExpiry(event.target.value)}
                    className="mt-2 min-h-11 w-full rounded-xl border border-soft bg-white px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                  />
                </label>
                <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={resetCreate}
                    className="min-h-11 rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={createBusy}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {createBusy ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Plus className="h-4 w-4" aria-hidden="true" />
                    )}
                    {createBusy ? "Đang tạo…" : "Tạo chiến dịch dùng thử"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>,
        document.body,
      ) : null}

      {detail ? createPortal(
        <div
          className="fixed inset-0 z-[70] flex justify-end bg-ink-900/30"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDetail(null);
          }}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="trial-campaign-detail-title"
            className="flex h-full w-full max-w-2xl flex-col overflow-hidden bg-canvas-50 shadow-2xl"
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-canvas-200 bg-canvas-50 p-4 sm:p-5">
              <div className="min-w-0">
                {/* The drawer covers the whole phone screen, so it carries its
                    own way back: the console header behind it leaves Admin. */}
                <button
                  type="button"
                  onClick={() => setDetail(null)}
                  aria-label="Quay lại Admin Console"
                  className="-ml-2 mb-1 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50 sm:hidden"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Quay lại
                </button>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">
                  Chi tiết chiến dịch
                </p>
                <h2
                  id="trial-campaign-detail-title"
                  className="mt-1 truncate text-lg font-semibold text-ink-900 sm:text-xl"
                >
                  {detail.campaign.name}
                </h2>
                <p className="mt-1 text-sm text-ink-500">
                  {PLAN_LABEL[detail.campaign.plan]} ·{" "}
                  {detail.campaign.durationDays} ngày · tạo{" "}
                  {dateLabel(detail.campaign.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                aria-label="Đóng chi tiết chiến dịch"
                className="shrink-0 rounded-lg p-2 text-ink-500 hover:bg-canvas-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Card>
                  <p className="text-xs text-ink-500">Tổng mã</p>
                  <p className="mt-1 text-xl font-semibold text-ink-900">
                    {detail.campaign.totalCount.toLocaleString("vi-VN")}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs text-ink-500">Còn lại</p>
                  <p className="mt-1 text-xl font-semibold text-jade-700">
                    {detail.campaign.availableCount.toLocaleString("vi-VN")}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs text-ink-500">Đã dùng</p>
                  <p className="mt-1 text-xl font-semibold text-brand-700">
                    {detail.campaign.redeemedCount.toLocaleString("vi-VN")}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs text-ink-500">Thu hồi</p>
                  <p className="mt-1 text-xl font-semibold text-ink-600">
                    {detail.campaign.revokedCount.toLocaleString("vi-VN")}
                  </p>
                </Card>
              </div>
              <div className="mt-5 h-2 overflow-hidden rounded-full bg-canvas-200">
                <div
                  className="h-full rounded-full bg-brand-500"
                  style={{
                    width: `${detail.campaign.totalCount ? Math.min(100, (detail.campaign.redeemedCount * 100) / detail.campaign.totalCount) : 0}%`,
                  }}
                />
              </div>
              <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                <form
                  className="relative flex-1"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void loadDetail(detail.campaign.id, 1, detailQuery);
                  }}
                >
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
                    aria-hidden="true"
                  />
                  <input
                    aria-label="Tìm mã hoặc email"
                    value={detailQuery}
                    onChange={(event) => setDetailQuery(event.target.value)}
                    placeholder="Tìm mã hoặc email đã kích hoạt"
                    className="min-h-10 w-full rounded-xl border border-canvas-300 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-brand-500"
                  />
                </form>
                {canManage && detail.campaign.status === "active" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRevokeCampaign(detail.campaign);
                      setMutationError(null);
                    }}
                    className="min-h-10 rounded-xl border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    Thu hồi chiến dịch
                  </button>
                ) : null}
                {canManage ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteCampaign(detail.campaign);
                      setMutationError(null);
                    }}
                    className="min-h-10 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    Xóa hẳn chiến dịch
                  </button>
                ) : null}
              </div>
              {detailError ? (
                <p
                  role="alert"
                  className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                >
                  {detailError}
                </p>
              ) : null}
              <div className="mt-4 overflow-hidden rounded-xl border border-canvas-200 bg-white">
                {detailBusy ? (
                  <div className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-ink-500">
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    Đang tải…
                  </div>
                ) : detail.codes.length === 0 ? (
                  <p className="px-4 py-10 text-center text-sm text-ink-500">
                    Không có mã phù hợp.
                  </p>
                ) : (
                  <div className="divide-y divide-canvas-200">
                    {detail.codes.map((item) => (
                      <div
                        key={item.codeHash}
                        className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <code className="text-sm font-semibold tracking-[0.08em] text-ink-900">
                            {item.codeLabel}
                          </code>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-500">
                            <span
                              className={`rounded-full px-2 py-0.5 font-semibold ${codeStatusClass(item.status)}`}
                            >
                              {codeStatusLabel(item.status)}
                            </span>
                            {item.redeemedByEmail ? (
                              <span className="break-all">
                                {item.redeemedByEmail}
                              </span>
                            ) : null}
                            {item.redeemedAt ? (
                              <span>{dateLabel(item.redeemedAt)}</span>
                            ) : null}
                          </div>
                        </div>
                        <div className="flex gap-2 sm:shrink-0">
                          <button
                            type="button"
                            disabled={
                              item.status !== "available" ||
                              !codePlaintext(item)
                            }
                            onClick={() => void copyCode(item)}
                            title={
                              item.status !== "available"
                                ? "Chỉ sao chép được mã chưa dùng"
                                : codePlaintext(item)
                                  ? "Sao chép mã"
                                  : "Mã của chiến dịch này được tạo trước khi hệ thống lưu mã, chỉ sao chép được trong phiên tạo"
                            }
                            className="min-h-10 flex-1 rounded-lg border border-brand-200 px-3 py-2 text-xs font-semibold text-brand-700 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
                            aria-label={`Sao chép mã: ${item.codeLabel}`}
                          >
                            <Copy
                              className="mr-1 inline h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            {copiedCodeHash === item.codeHash
                              ? "Đã sao chép"
                              : "Sao chép"}
                          </button>
                          {canManage && item.status === "available" ? (
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeCode(item);
                                setMutationError(null);
                              }}
                              className="min-h-10 flex-1 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 sm:flex-none"
                              aria-label={`Thu hồi mã: ${item.codeLabel}`}
                            >
                              <Trash2
                                className="mr-1 inline h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Thu hồi
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="mt-4 flex flex-col gap-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <p className="text-ink-500">
                  {detail.total} mã phù hợp · trang {detail.page}
                </p>
                <AdminPagination
                  label="Phân trang mã kích hoạt"
                  page={detail.page}
                  totalPages={Math.max(1, Math.ceil(detail.total / detail.pageSize))}
                  busy={detailBusy}
                  onChange={(page) => void loadDetail(detail.campaign.id, page, detailQuery)}
                />
              </div>
            </div>
          </aside>
        </div>,
        document.body,
      ) : null}

      {canManage && revokeCampaign ? createPortal(
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink-900/30 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="trial-campaign-revoke-title"
            className="w-full max-w-md rounded-2xl border border-canvas-200 bg-canvas-50 p-6 shadow-2xl"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-red-700">
              Thu hồi chiến dịch
            </p>
            <h2
              id="trial-campaign-revoke-title"
              className="mt-1 text-xl font-semibold text-ink-900"
            >
              Thu hồi toàn bộ mã?
            </h2>
            <p className="mt-3 text-sm leading-6 text-ink-600">
              Các mã chưa dùng trong <strong>{revokeCampaign.name}</strong> sẽ
              không thể kích hoạt. Mã đã dùng vẫn được giữ lại để đối soát.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setRevokeCampaign(null)}
                className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={mutationBusy}
                onClick={() => void confirmCampaignRevoke()}
                className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              >
                {mutationBusy ? "Đang thu hồi…" : "Xác nhận thu hồi chiến dịch"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
      {canManage && deleteCampaign ? createPortal(
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink-900/30 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="trial-campaign-delete-title"
            className="w-full max-w-md rounded-2xl border border-canvas-200 bg-canvas-50 p-6 shadow-2xl"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-red-700">
              Xóa chiến dịch
            </p>
            <h2
              id="trial-campaign-delete-title"
              className="mt-1 text-xl font-semibold text-ink-900"
            >
              Xóa hẳn khỏi danh sách?
            </h2>
            <p className="mt-3 text-sm leading-6 text-ink-600">
              <strong>{deleteCampaign.name}</strong> sẽ biến mất khỏi bảng chiến
              dịch và không khôi phục được.{" "}
              {(
                deleteCampaign.totalCount - deleteCampaign.redeemedCount
              ).toLocaleString("vi-VN")}{" "}
              mã chưa kích hoạt bị xóa vĩnh viễn.
              {deleteCampaign.redeemedCount > 0 ? (
                <>
                  {" "}
                  {deleteCampaign.redeemedCount.toLocaleString("vi-VN")} mã đã
                  kích hoạt vẫn giữ nguyên hiệu lực cho tài khoản đang dùng và
                  được chuyển sang danh sách mã lẻ để đối soát.
                </>
              ) : null}
            </p>
            {mutationError ? (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                {mutationError}
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteCampaign(null)}
                className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={mutationBusy}
                onClick={() => void confirmCampaignDelete()}
                className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              >
                {mutationBusy ? "Đang xóa…" : "Xác nhận xóa hẳn"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
      {canManage && revokeCode ? createPortal(
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink-900/30 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="trial-code-revoke-title"
            className="w-full max-w-md rounded-2xl border border-canvas-200 bg-canvas-50 p-6 shadow-2xl"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-red-700">
              Thu hồi mã
            </p>
            <h2
              id="trial-code-revoke-title"
              className="mt-1 text-xl font-semibold text-ink-900"
            >
              Thu hồi mã này?
            </h2>
            <p className="mt-3 text-sm leading-6 text-ink-600">
              Mã <code className="font-semibold">{revokeCode.codeLabel}</code>{" "}
              sẽ không thể dùng tiếp.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setRevokeCode(null)}
                className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={mutationBusy}
                onClick={() => void confirmCodeRevoke()}
                className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              >
                {mutationBusy ? "Đang thu hồi…" : "Xác nhận thu hồi mã"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </section>
  );
}
