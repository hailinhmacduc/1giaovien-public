"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Copy, Plus, Ticket } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { AdminSurfaceFrame } from "./admin-surface-frame.js";
import { AdminUserDrawer } from "./admin-user-drawer.js";
import { AdminUsersTable } from "./admin-users-table.js";
import { AdminBulkActionsBar, type BulkDeleteResult, type BulkRenewRule } from "./admin-bulk-actions-bar.js";
import { filterAdminUsers } from "../../lib/admin/admin-user-filters.js";
import { BULK_RENEW_MAX_ACCOUNTS, BULK_RENEW_MONTHS, type AdminBulkRenewResult, type BulkRenewMonths } from "../../lib/admin/bulk-renew-plan.js";
import { AdminTrialCampaigns } from "./admin-trial-campaigns.js";
import type {
  AdminPlan,
  AdminUser,
  AdminUserStatus,
} from "../../lib/admin/mock-data.js";
import type {
  AdminAccount,
  AdminAccountCreateRole,
  AdminAccountPatch,
  AdminAccountPage,
} from "../../lib/admin/admin-account-service.js";
import type {
  AdminActivationCode,
  AdminActivationCodePatch,
} from "../../lib/admin/admin-activation-code-service.js";
import type { AdminTrialCampaign } from "../../lib/admin/admin-trial-campaign-service.js";
import { ADMIN_PLAN_LABEL } from "../../lib/admin/plan-labels.js";
import { AdminPagination } from "./admin-pagination.js";

type SortMode = "recent" | "name";
type ActivationPlan = "lite" | "medium" | "pro" | "max";
type DrawerAction = "view" | "edit" | "delete";
type ActivationCodeStatus = "available" | "redeemed" | "revoked";

const PLAN_LABEL: Record<AdminAccount["plan"], AdminPlan> = ADMIN_PLAN_LABEL;

function initials(value: string): string {
  return (
    value
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((part) => part[0])
      .join("")
      .toLocaleUpperCase() || "TK"
  );
}

function accountToUser(account: AdminAccount): AdminUser {
  const name =
    account.fullName.trim() || account.email || "Tài khoản chưa đặt tên";
  return {
    id: account.id,
    initials: initials(name),
    name,
    email: account.email,
    role: account.role,
    plan: PLAN_LABEL[account.plan],
    status:
      account.accountStatus === "locked" ? "paused" : account.accountStatus,
    lastActive: account.lastSignInAt ?? account.createdAt,
    events: [],
    topFeatures: [],
    account,
  };
}

function apiErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const error = (payload as { error?: unknown }).error;
  if (error === "dependency_conflict") {
    const detail = (payload as { detail?: unknown }).detail;
    const blockers = typeof detail === "string" && detail.trim() ? ` Tài khoản còn ${detail}.` : "";
    return `Tài khoản còn nội dung nên chưa thể xóa.${blockers} Hãy xóa nội dung đó trước, hoặc dùng "Khóa đăng nhập" nếu chỉ cần ngăn truy cập.`;
  }
  if (error === "self_delete")
    return "Bạn không thể xóa chính tài khoản quản trị đang đăng nhập.";
  if (error === "primary_admin_protected")
    return "Không thể xóa tài khoản quản trị cao nhất.";
  if (error === "self_role_change")
    return "Bạn không thể tự hạ quyền tài khoản quản trị đang đăng nhập. Hãy dùng một quản trị viên khác.";
  if (error === "role_change_forbidden")
    return "Quyền quản trị của bạn đã thay đổi hoặc thao tác sẽ làm hệ thống không còn quản trị viên. Hãy tải lại trang.";
  if (error === "confirmation_mismatch") return "Email xác nhận chưa khớp.";
  if (error === "email_exists")
    return "Email này đã có tài khoản. Hãy dùng email khác.";
  if (error === "invalid_input") return "Thông tin cập nhật chưa hợp lệ.";
  if (error === "already_redeemed")
    return "Mã đã được sử dụng nên không thể đổi trạng thái.";
  return fallback;
}

function activationStatusLabel(status: ActivationCodeStatus): string {
  if (status === "available") return "Đang hoạt động";
  if (status === "redeemed") return "Đã kích hoạt";
  return "Đã thu hồi";
}

function activationDate(value: string | null): string {
  if (!value) return "Không đặt hạn";
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(new Date(value));
}

/** Mirrors the server's expiry rule (same clock time, N calendar months later). */
function createAccountExpiryPreview(months: number): string {
  const expiry = new Date();
  expiry.setUTCMonth(expiry.getUTCMonth() + months);
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(expiry);
}

function activationDateInput(value: string | null): string {
  return value ? new Date(value).toISOString().slice(0, 10) : "";
}

export function AdminAccountsPage({
  accounts = [],
  accountPage,
  activationCodes: initialActivationCodes = [],
  trialCampaigns = [],
  trialCampaignTotal,
  trialCampaignPage,
  trialCampaignPageSize,
  canManagePlatform = false,
  canIssueActivationCodes = false,
}: {
  accounts?: AdminAccount[];
  accountPage?: AdminAccountPage;
  activationCodes?: AdminActivationCode[];
  trialCampaigns?: AdminTrialCampaign[];
  trialCampaignTotal?: number;
  trialCampaignPage?: number;
  trialCampaignPageSize?: number;
  canManagePlatform?: boolean;
  canIssueActivationCodes?: boolean;
}): JSX.Element {
  const canIssueCodes = canManagePlatform || canIssueActivationCodes;
  const [users, setUsers] = useState<AdminUser[]>(() =>
    accounts.map(accountToUser),
  );
  const [activationCodes, setActivationCodes] = useState<AdminActivationCode[]>(
    () => initialActivationCodes,
  );
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<AdminUserStatus | "all">("all");
  const [plan, setPlan] = useState<AdminPlan | "all">("all");
  const [sort, setSort] = useState<SortMode>("recent");
  const [accountPagination, setAccountPagination] = useState(accountPage);
  const [accountPageNumber, setAccountPageNumber] = useState(accountPage?.page ?? 1);
  const [accountReadBusy, setAccountReadBusy] = useState(false);
  const [accountReadError, setAccountReadError] = useState<string | null>(null);
  const [accountReadRevision, setAccountReadRevision] = useState(0);
  const initialAccountRead = useRef(true);
  const accountReadController = useRef<AbortController | null>(null);
  const accountReadGeneration = useRef(0);
  function accountQueryParams(page: number, pageSize: number): URLSearchParams {
    const planKey = ({ "Chưa kích hoạt": "free", Lite: "lite", Standard: "medium", Pro: "pro", Team: "max", all: "all" } as const)[plan];
    return new URLSearchParams({ page: String(page), pageSize: String(pageSize), search: query, status: status === "paused" ? "locked" : status, plan: planKey, sort });
  }
  function refreshAccounts() {
    accountReadGeneration.current += 1;
    accountReadController.current?.abort();
    setAccountReadRevision(value => value + 1);
  }
  useEffect(() => {
    if (!accountPage) return;
    if (initialAccountRead.current) { initialAccountRead.current = false; return; }
    const controller = new AbortController();
    accountReadController.current = controller;
    const generation = ++accountReadGeneration.current;
    const isCurrent = () => !controller.signal.aborted && generation === accountReadGeneration.current;
    const timer = setTimeout(() => {
      if (!isCurrent()) return;
      setAccountReadBusy(true);
      setAccountReadError(null);
      const params = accountQueryParams(accountPageNumber, accountPage.pageSize);
      void fetch(`/api/admin/accounts?${params}`, { cache: "no-store", signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error("account_read_failed");
        const result = await response.json() as AdminAccountPage;
        if (!Array.isArray(result.accounts) || !Number.isSafeInteger(result.total)) throw new Error("account_read_failed");
        if (isCurrent()) { setUsers(result.accounts.map(accountToUser)); setAccountPagination(result); }
      }).catch(() => {
        if (isCurrent()) setAccountReadError("Không tải được tài khoản. Bạn có thể thử lại.");
      }).finally(() => { if (isCurrent()) setAccountReadBusy(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [accountPage, accountPageNumber, query, status, plan, sort, accountReadRevision]);
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  // Bulk selection survives paging but not a filter change, so the batch never
  // silently includes accounts the admin can no longer see in the list.
  const [bulkSelectedIds, setBulkSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [bulkSelectingAll, setBulkSelectingAll] = useState(false);
  useEffect(() => {
    setBulkSelectedIds(new Set());
  }, [query, status, plan]);
  const [drawerAction, setDrawerAction] = useState<DrawerAction>("view");
  const [createAccountOpen, setCreateAccountOpen] = useState(false);
  const [createAccountEmail, setCreateAccountEmail] = useState("");
  const [createAccountPassword, setCreateAccountPassword] = useState("");
  const [createAccountPlan, setCreateAccountPlan] =
    useState<AdminAccount["plan"]>("pro");
  const [createAccountRole, setCreateAccountRole] =
    useState<AdminAccountCreateRole>("teacher");
  const [createAccountMonths, setCreateAccountMonths] =
    useState<BulkRenewMonths>(1);
  const [createAccountBusy, setCreateAccountBusy] = useState(false);
  const [createAccountError, setCreateAccountError] = useState<string | null>(
    null,
  );
  const [createAccountSent, setCreateAccountSent] = useState<string | null>(
    null,
  );
  const [activationOpen, setActivationOpen] = useState(false);
  const [activationPlan, setActivationPlan] = useState<ActivationPlan>("pro");
  const [activationDays, setActivationDays] = useState("30");
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [plaintextCodes, setPlaintextCodes] = useState<Record<string, string>>(
    {},
  );
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [copiedActivationHash, setCopiedActivationHash] = useState<
    string | null
  >(null);
  const [activationBusy, setActivationBusy] = useState(false);
  const [activationError, setActivationError] = useState<string | null>(null);
  const [editingActivationCode, setEditingActivationCode] =
    useState<AdminActivationCode | null>(null);
  const [codeEditPlan, setCodeEditPlan] = useState<ActivationPlan>("pro");
  const [codeEditDays, setCodeEditDays] = useState("30");
  const [codeEditExpiry, setCodeEditExpiry] = useState("");
  const [codeEditStatus, setCodeEditStatus] =
    useState<Extract<ActivationCodeStatus, "available" | "revoked">>(
      "available",
    );
  const [codeManagementBusy, setCodeManagementBusy] = useState(false);
  const [codeManagementError, setCodeManagementError] = useState<string | null>(
    null,
  );
  const [revokingActivationCode, setRevokingActivationCode] =
    useState<AdminActivationCode | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const sortedUsers = useMemo(
    () =>
      [...users].sort((a, b) =>
        sort === "name"
          ? a.name.localeCompare(b.name, "vi")
          : new Date(b.lastActive).getTime() - new Date(a.lastActive).getTime(),
      ),
    [users, sort],
  );
  const closeDrawer = useCallback(() => {
    triggerRef.current?.focus();
    setSelectedUser(null);
    setDrawerAction("view");
  }, []);
  const openCreateAccount = () => {
    setCreateAccountOpen(true);
    setCreateAccountEmail("");
    setCreateAccountPassword("");
    setCreateAccountPlan("pro");
    setCreateAccountRole("teacher");
    setCreateAccountMonths(1);
    setCreateAccountError(null);
    setCreateAccountSent(null);
  };
  const closeCreateAccount = () => {
    if (createAccountBusy) return;
    setCreateAccountOpen(false);
    setCreateAccountPassword("");
  };
  const selectUser = (user: AdminUser, action: DrawerAction = "view") => {
    setDrawerAction(action);
    setSelectedUser(user);
  };

  // The paged list comes from a projection table that can lag the real plan.
  // Reload the opened account so the drawer shows the activation and expiry
  // the app enforces; keep the list row if that read fails.
  const selectedUserId = selectedUser?.account ? selectedUser.id : null;
  useEffect(() => {
    if (!selectedUserId) return;
    const controller = new AbortController();
    void fetch(`/api/admin/accounts/${selectedUserId}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as { account?: AdminAccount } | null;
        if (!response.ok || !payload?.account || controller.signal.aborted) return;
        const next = accountToUser(payload.account);
        setUsers((current) => current.map((user) => (user.id === next.id ? next : user)));
        setSelectedUser((current) => (current?.id === next.id ? next : current));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [selectedUserId]);

  useEffect(() => {
    if (!createAccountOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeCreateAccount();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [createAccountOpen, createAccountBusy]);

  useEffect(() => {
    if (!editingActivationCode && !revokingActivationCode) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || codeManagementBusy) return;
      setEditingActivationCode(null);
      setRevokingActivationCode(null);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [editingActivationCode, revokingActivationCode, codeManagementBusy]);

  const submitCreateAccount = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    setCreateAccountBusy(true);
    setCreateAccountError(null);
    try {
      const response = await fetch("/api/admin/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: createAccountEmail,
          password: createAccountPassword,
          plan: createAccountPlan,
          role: createAccountRole,
          months: createAccountMonths,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        account?: AdminAccount;
        error?: string;
      } | null;
      if (!response.ok || !payload?.account)
        throw new Error(payload?.error ?? "admin_account_create_failed");
      refreshAccounts();
      setUsers((current) => [
        accountToUser(payload.account!),
        ...current.filter((user) => user.id !== payload.account!.id),
      ]);
      setCreateAccountSent(payload.account.email);
      setCreateAccountEmail("");
      setCreateAccountPassword("");
    } catch (error) {
      setCreateAccountError(
        apiErrorMessage(
          { error: error instanceof Error ? error.message : null },
          "Không thể tạo tài khoản. Vui lòng thử lại.",
        ),
      );
    } finally {
      setCreateAccountBusy(false);
    }
  };

  const submitActivationCode = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    setActivationBusy(true);
    setActivationError(null);
    setGeneratedCode(null);
    setCopyStatus(null);
    try {
      const response = await fetch("/api/admin/activation-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan: activationPlan,
          durationDays: Number(activationDays),
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        code?: string;
        codeHash?: string | null;
        plan?: ActivationPlan;
        durationDays?: number;
        codeExpiresAt?: string | null;
        createdAt?: string | null;
        error?: string;
      } | null;
      if (!response.ok || !payload?.code)
        throw new Error(payload?.error ?? "activation_code_create_failed");
      setGeneratedCode(payload.code);
      setCopyStatus(null);
      if (payload.codeHash) {
        const createdCodeHash = payload.codeHash;
        setPlaintextCodes((current) => ({
          ...current,
          [createdCodeHash]: payload.code as string,
        }));
        setActivationCodes((current) => [
          {
            codeHash: createdCodeHash,
            codeLabel: `Mã ••••${createdCodeHash.slice(-8)}`,
            plan: payload.plan ?? activationPlan,
            durationDays: payload.durationDays ?? Number(activationDays),
            status: "available",
            createdAt: payload.createdAt ?? new Date().toISOString(),
            expiresAt: payload.codeExpiresAt ?? null,
            redeemedAt: null,
            redeemedBy: null,
            redeemedByEmail: null,
            redeemedCount: 0,
          },
          ...current,
        ]);
      }
    } catch {
      setActivationError("Không thể tạo mã kích hoạt. Vui lòng thử lại.");
    } finally {
      setActivationBusy(false);
    }
  };

  const copyText = async (value: string) => {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
    const textArea = document.createElement("textarea");
    textArea.value = value;
    textArea.setAttribute("readonly", "true");
    textArea.style.position = "fixed";
    textArea.style.opacity = "0";
    document.body.appendChild(textArea);
    textArea.select();
    const copied = document.execCommand("copy");
    textArea.remove();
    if (!copied) throw new Error("clipboard_unavailable");
  };

  const copyGeneratedCode = async () => {
    if (!generatedCode) return;
    try {
      await copyText(generatedCode);
      setCopyStatus("Đã sao chép mã");
    } catch {
      setCopyStatus(
        "Không thể sao chép tự động. Hãy chọn và sao chép mã thủ công.",
      );
    }
  };

  const copyActivationCode = async (activationCode: AdminActivationCode) => {
    const plaintext = plaintextCodes[activationCode.codeHash];
    if (!plaintext) return;
    try {
      await copyText(plaintext);
      setCopiedActivationHash(activationCode.codeHash);
    } catch {
      setCopiedActivationHash(null);
    }
  };

  const openActivationEditor = (activationCode: AdminActivationCode) => {
    setEditingActivationCode(activationCode);
    setCodeEditPlan(activationCode.plan);
    setCodeEditDays(String(activationCode.durationDays));
    setCodeEditExpiry(activationDateInput(activationCode.expiresAt));
    setCodeEditStatus(
      activationCode.status === "revoked" ? "revoked" : "available",
    );
    setCodeManagementError(null);
  };

  const submitActivationEdit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    if (!editingActivationCode) return;
    setCodeManagementBusy(true);
    setCodeManagementError(null);
    const patch: AdminActivationCodePatch = {
      plan: codeEditPlan,
      durationDays: Number(codeEditDays),
      expiresAt: codeEditExpiry
        ? new Date(`${codeEditExpiry}T23:59:59.999Z`).toISOString()
        : null,
      ...(editingActivationCode.status === "redeemed"
        ? {}
        : { status: codeEditStatus }),
    };
    try {
      const response = await fetch("/api/admin/activation-codes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          codeHash: editingActivationCode.codeHash,
          ...patch,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        activationCode?: AdminActivationCode;
        error?: string;
      } | null;
      if (!response.ok || !payload?.activationCode)
        throw new Error(payload?.error ?? "activation_code_update_failed");
      setActivationCodes((current) =>
        current.map((code) =>
          code.codeHash === editingActivationCode.codeHash
            ? (payload.activationCode as AdminActivationCode)
            : code,
        ),
      );
      setEditingActivationCode(null);
    } catch (error) {
      setCodeManagementError(
        apiErrorMessage(
          { error: error instanceof Error ? error.message : null },
          "Không thể cập nhật mã kích hoạt. Vui lòng thử lại.",
        ),
      );
    } finally {
      setCodeManagementBusy(false);
    }
  };

  const confirmRevokeActivation = async () => {
    if (!revokingActivationCode) return;
    setCodeManagementBusy(true);
    setCodeManagementError(null);
    try {
      const response = await fetch("/api/admin/activation-codes", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codeHash: revokingActivationCode.codeHash }),
      });
      const payload = (await response.json().catch(() => null)) as {
        activationCode?: AdminActivationCode;
        error?: string;
      } | null;
      if (!response.ok || !payload?.activationCode)
        throw new Error(payload?.error ?? "activation_code_revoke_failed");
      setActivationCodes((current) =>
        current.map((code) =>
          code.codeHash === revokingActivationCode.codeHash
            ? (payload.activationCode as AdminActivationCode)
            : code,
        ),
      );
      setRevokingActivationCode(null);
    } catch (error) {
      setCodeManagementError(
        apiErrorMessage(
          { error: error instanceof Error ? error.message : null },
          "Không thể xóa mã kích hoạt. Vui lòng thử lại.",
        ),
      );
    } finally {
      setCodeManagementBusy(false);
    }
  };

  const toggleBulkSelected = (userIds: string[], selected: boolean) => {
    setBulkSelectedIds((current) => {
      const next = new Set(current);
      for (const id of userIds) {
        if (selected) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };
  const bulkMatchingTotal = accountPagination?.total
    ?? filterAdminUsers(users, query, status, plan).length;
  const selectAllMatching = async () => {
    if (!accountPagination) {
      setBulkSelectedIds(new Set(filterAdminUsers(users, query, status, plan).map((user) => user.id)));
      return;
    }
    setBulkSelectingAll(true);
    try {
      // Walk the filtered inventory with the same query the list uses, one
      // hundred rows at a time, stopping past the per-batch ceiling.
      const ids: string[] = [];
      for (let page = 1; ids.length <= BULK_RENEW_MAX_ACCOUNTS; page += 1) {
        const response = await fetch(`/api/admin/accounts?${accountQueryParams(page, 100)}`, { cache: "no-store" });
        const result = (await response.json().catch(() => null)) as AdminAccountPage | null;
        if (!response.ok || !result || !Array.isArray(result.accounts)) throw new Error("account_read_failed");
        ids.push(...result.accounts.map((account) => account.id));
        if (result.accounts.length < 100 || ids.length >= result.total) break;
      }
      setBulkSelectedIds(new Set(ids));
    } catch {
      setAccountReadError("Không tải được toàn bộ danh sách để chọn. Bạn có thể thử lại.");
    } finally {
      setBulkSelectingAll(false);
    }
  };
  const renewSelectedAccounts = async (rule: BulkRenewRule): Promise<AdminBulkRenewResult[]> => {
    const response = await fetch("/api/admin/accounts/bulk-renew", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userIds: [...bulkSelectedIds], ...rule }),
    });
    const payload = (await response.json().catch(() => null)) as { results?: AdminBulkRenewResult[] } | null;
    if (!response.ok || !payload || !Array.isArray(payload.results)) {
      throw new Error(apiErrorMessage(payload, "Chưa gia hạn được. Vui lòng thử lại."));
    }
    const renewed = new Map(
      payload.results.flatMap((result) => (result.status === "renewed" ? [[result.userId, accountToUser(result.account)] as const] : [])),
    );
    setUsers((current) => current.map((user) => renewed.get(user.id) ?? user));
    setSelectedUser((current) => (current ? renewed.get(current.id) ?? current : current));
    // Keep only what still needs attention selected.
    setBulkSelectedIds((current) => new Set([...current].filter((id) => !renewed.has(id))));
    if (accountPagination) refreshAccounts();
    return payload.results;
  };

  const deleteSelectedAccounts = async (confirmation: string): Promise<BulkDeleteResult[]> => {
    const userIds = [...bulkSelectedIds];
    const response = await fetch("/api/admin/accounts/bulk-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userIds, confirmation, confirmCount: userIds.length }),
    });
    const payload = (await response.json().catch(() => null)) as { results?: BulkDeleteResult[]; error?: string } | null;
    if (!response.ok || !payload || !Array.isArray(payload.results)) {
      throw new Error(payload?.error === "confirmation_mismatch"
        ? "Xác nhận chưa khớp hoặc danh sách đã thay đổi. Hãy mở lại và thử lại."
        : apiErrorMessage(payload, "Chưa xóa được. Vui lòng thử lại."));
    }
    const queued = new Map(
      payload.results.flatMap((result) => (result.status === "queued" ? [[result.userId, accountToUser(result.account)] as const] : [])),
    );
    setUsers((current) => current.map((user) => queued.get(user.id) ?? user));
    setSelectedUser((current) => (current ? queued.get(current.id) ?? current : current));
    setBulkSelectedIds((current) => new Set([...current].filter((id) => !queued.has(id))));
    if (accountPagination) refreshAccounts();
    return payload.results;
  };

  const updateAccount = async (
    userId: string,
    patch: AdminAccountPatch,
  ): Promise<void> => {
    const response = await fetch(`/api/admin/accounts/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (
      !response.ok ||
      !payload ||
      typeof payload !== "object" ||
      !("account" in payload)
    )
      throw new Error(
        apiErrorMessage(
          payload,
          "Không thể cập nhật tài khoản. Vui lòng thử lại.",
        ),
      );
    applyAccount(userId, (payload as { account: AdminAccount }).account);
  };

  const applyAccount = (userId: string, account: AdminAccount): void => {
    refreshAccounts();
    const next = accountToUser(account);
    setUsers((current) => current.map((user) => (user.id === userId ? next : user)));
    setSelectedUser((current) => (current?.id === userId ? next : current));
  };

  const deleteAccount = async (
    userId: string,
    confirmEmail: string,
  ): Promise<void> => {
    const response = await fetch(`/api/admin/accounts/${userId}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmEmail }),
    });
    const payload: unknown =
      response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(
        apiErrorMessage(payload, "Chưa thể xóa tài khoản. Vui lòng thử lại."),
      );
    // Tài khoản không biến mất nữa: nó chuyển sang trạng thái chờ xóa 7 ngày.
    const queued = (payload as { account?: AdminAccount } | null)?.account;
    if (queued) applyAccount(userId, queued);
    closeDrawer();
  };

  const purgeAccount = async (userId: string, confirmEmail: string): Promise<void> => {
    const response = await fetch(`/api/admin/accounts/${userId}/purge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmEmail }),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(
        apiErrorMessage(payload, "Chưa thể xóa tài khoản. Vui lòng thử lại."),
      );
    // Tài khoản không còn tồn tại: bỏ khỏi danh sách đang hiển thị rồi đọc lại.
    setUsers((current) => current.filter((user) => user.id !== userId));
    refreshAccounts();
    closeDrawer();
  };

  const restoreAccount = async (userId: string): Promise<void> => {
    const response = await fetch(`/api/admin/accounts/${userId}/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(
        apiErrorMessage(payload, "Chưa thể khôi phục tài khoản. Vui lòng thử lại."),
      );
    const restored = (payload as { account?: AdminAccount } | null)?.account;
    if (restored) applyAccount(userId, restored);
  };

  const activeCount = accountPagination?.summary.active ?? users.filter((user) => user.status === "active").length;
  const needsAttention = accountPagination?.summary.needsAttention ?? users.length - activeCount;

  return (
    <AdminSurfaceFrame
      activeItem="users"
      title="Tài khoản"
      description="Quản lý hồ sơ, gói thuê bao và quyền đăng nhập của các tài khoản đã đăng ký trên 1giaovien."
      actions={
        canIssueCodes ? (
          <div className="flex flex-wrap items-center gap-2">
            {canIssueCodes ? (
              <button
                type="button"
                onClick={() => {
                  setActivationOpen(true);
                  setGeneratedCode(null);
                  setCopyStatus(null);
                  setActivationError(null);
                }}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-300 motion-reduce:transition-none"
              >
                <Ticket className="h-4 w-4" aria-hidden="true" />
                Tạo mã kích hoạt
              </button>
            ) : null}
            {canManagePlatform ? (
              <button
                type="button"
                onClick={openCreateAccount}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-canvas-300 bg-canvas-50 px-4 py-2.5 text-sm font-semibold text-ink-800 transition hover:bg-canvas-100 focus:outline-none focus:ring-2 focus:ring-brand-300 motion-reduce:transition-none"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Tạo tài khoản
              </button>
            ) : null}
          </div>
        ) : (
          <span className="rounded-full bg-canvas-100 px-3 py-1.5 text-xs font-semibold text-ink-500">
            Chế độ chỉ xem
          </span>
        )
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <p className="text-sm text-ink-500">Tổng tài khoản</p>
          <p className="mt-1 text-2xl font-semibold text-ink-900">
            {accountPagination?.summary.total ?? users.length}
          </p>
          <p className="mt-1 text-xs font-semibold text-ink-500">
            Từ Supabase Auth
          </p>
        </Card>
        <Card>
          <p className="text-sm text-ink-500">Đang hoạt động</p>
          <p className="mt-1 text-2xl font-semibold text-ink-900">
            {activeCount}
          </p>
          <p className="mt-1 text-xs font-semibold text-jade-700">
            Có thể đăng nhập
          </p>
        </Card>
        <Card>
          <p className="text-sm text-ink-500">Cần theo dõi</p>
          <p className="mt-1 text-2xl font-semibold text-ink-900">
            {needsAttention}
          </p>
          <p className="mt-1 text-xs font-semibold text-gold-700">
            Chờ xác minh hoặc đã khóa
          </p>
        </Card>
      </div>
      <AdminTrialCampaigns
        initialCampaigns={trialCampaigns}
        initialTotal={trialCampaignTotal}
        initialPage={trialCampaignPage}
        initialPageSize={trialCampaignPageSize}
        canManage={canManagePlatform}
      />
      <section
        aria-labelledby="activation-management-title"
        className="mt-6 overflow-hidden rounded-2xl border border-canvas-200 bg-canvas-50 shadow-sm"
      >
        <div className="flex flex-col gap-2 border-b border-canvas-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <h2
              id="activation-management-title"
              className="text-base font-semibold text-ink-900"
            >
              Quản lý mã kích hoạt
            </h2>
            <p className="mt-1 text-sm text-ink-500">
              Theo dõi gói, thời hạn và số tài khoản đã dùng từng mã (mỗi mã
              dùng tối đa một tài khoản). Mã chỉ hiển thị dạng che; nút sao chép
              dùng được ngay sau khi tạo.
            </p>
          </div>
          <span className="inline-flex w-fit items-center rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
            {activationCodes.length} mã
          </span>
        </div>
        {codeManagementError ? (
          <p
            role="alert"
            className="mx-4 mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:mx-5"
          >
            {codeManagementError}
          </p>
        ) : null}
        {activationCodes.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-ink-500">
            Chưa có mã kích hoạt nào. Hãy bấm “Tạo mã kích hoạt” để bắt đầu.
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="min-w-[760px] w-full text-left text-sm">
                <thead className="bg-canvas-100/70 text-xs uppercase tracking-[0.08em] text-ink-500">
                  <tr>
                    <th className="px-5 py-3 font-semibold">Mã</th>
                    <th className="px-5 py-3 font-semibold">Gói / thời hạn</th>
                    <th className="px-5 py-3 font-semibold">Trạng thái</th>
                    <th className="px-5 py-3 font-semibold">Đã dùng</th>
                    <th className="px-5 py-3 text-right font-semibold">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-canvas-200">
                  {activationCodes.map((activationCode) => (
                    <tr key={activationCode.codeHash}>
                      <td className="px-5 py-4">
                        <code className="font-semibold tracking-[0.08em] text-ink-900">
                          {activationCode.codeLabel}
                        </code>
                        <p className="mt-1 text-xs text-ink-500">
                          Tạo {activationDate(activationCode.createdAt)}
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <p className="font-semibold text-ink-900">
                          {PLAN_LABEL[activationCode.plan]}
                        </p>
                        <p className="mt-1 text-xs text-ink-500">
                          {activationCode.durationDays} ngày · hết hạn{" "}
                          {activationDate(activationCode.expiresAt)}
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${activationCode.status === "available" ? "bg-jade-50 text-jade-700" : activationCode.status === "redeemed" ? "bg-brand-50 text-brand-700" : "bg-canvas-100 text-ink-500"}`}
                        >
                          {activationStatusLabel(activationCode.status)}
                        </span>
                      </td>
                      <td className="px-5 py-4">
                        <p className="font-semibold text-ink-900">
                          Đã dùng {activationCode.redeemedCount} tài khoản
                        </p>
                        {activationCode.redeemedByEmail ? (
                          <p className="mt-1 break-all text-xs text-ink-500">
                            Tài khoản: {activationCode.redeemedByEmail}
                          </p>
                        ) : null}
                        {activationCode.redeemedAt ? (
                          <p className="mt-1 text-xs text-ink-500">
                            {activationDate(activationCode.redeemedAt)}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-5 py-4">
                        {canIssueCodes ? (
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              disabled={
                                !plaintextCodes[activationCode.codeHash]
                              }
                              title={
                                plaintextCodes[activationCode.codeHash]
                                  ? "Sao chép mã kích hoạt"
                                  : "Mã chỉ có thể sao chép ngay sau khi tạo"
                              }
                              onClick={() =>
                                void copyActivationCode(activationCode)
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50"
                              aria-label={`Sao chép mã kích hoạt: ${activationCode.codeLabel}`}
                            >
                              <Copy
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              {copiedActivationHash === activationCode.codeHash
                                ? "Đã sao chép"
                                : "Sao chép"}
                            </button>
                            {canManagePlatform ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openActivationEditor(activationCode)
                                  }
                                  className="rounded-lg border border-canvas-300 px-3 py-2 text-xs font-semibold text-ink-700 hover:bg-canvas-100"
                                  aria-label={`Sửa mã: ${activationCode.codeLabel}`}
                                >
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  disabled={activationCode.status !== "available"}
                                  title={
                                    activationCode.status === "available"
                                      ? "Thu hồi mã kích hoạt"
                                      : "Mã đã dùng hoặc đã thu hồi, lịch sử được giữ nguyên"
                                  }
                                  onClick={() => {
                                    setRevokingActivationCode(activationCode);
                                    setCodeManagementError(null);
                                  }}
                                  className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                                  aria-label={`Xóa/thu hồi mã: ${activationCode.codeLabel}`}
                                >
                                  Xóa/thu hồi
                                </button>
                              </>
                            ) : null}
                          </div>
                        ) : (
                          <span className="block text-right text-xs font-semibold text-ink-400">
                            Chỉ xem
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-3 p-4 md:hidden">
              {activationCodes.map((activationCode) => (
                <article
                  key={activationCode.codeHash}
                  className="rounded-xl border border-canvas-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <code className="break-all text-sm font-bold tracking-[0.08em] text-ink-900">
                        {activationCode.codeLabel}
                      </code>
                      <p className="mt-1 text-xs text-ink-500">
                        Tạo {activationDate(activationCode.createdAt)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${activationCode.status === "available" ? "bg-jade-50 text-jade-700" : activationCode.status === "redeemed" ? "bg-brand-50 text-brand-700" : "bg-canvas-100 text-ink-500"}`}
                    >
                      {activationStatusLabel(activationCode.status)}
                    </span>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <dt className="text-xs text-ink-500">Gói</dt>
                      <dd className="mt-1 font-semibold text-ink-900">
                        {PLAN_LABEL[activationCode.plan]}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-500">Thời hạn</dt>
                      <dd className="mt-1 font-semibold text-ink-900">
                        {activationCode.durationDays} ngày
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-xs text-ink-500">Sử dụng</dt>
                      <dd className="mt-1 font-semibold text-ink-900">
                        Đã dùng {activationCode.redeemedCount} tài khoản
                      </dd>
                      {activationCode.redeemedByEmail ? (
                        <dd className="mt-1 break-all text-xs text-ink-500">
                          Tài khoản: {activationCode.redeemedByEmail}
                        </dd>
                      ) : null}
                    </div>
                  </dl>
                  {canIssueCodes ? (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={!plaintextCodes[activationCode.codeHash]}
                        title={
                          plaintextCodes[activationCode.codeHash]
                            ? "Sao chép mã kích hoạt"
                            : "Mã chỉ có thể sao chép ngay sau khi tạo"
                        }
                        onClick={() => void copyActivationCode(activationCode)}
                        className="min-h-10 min-w-0 flex-1 rounded-lg border border-brand-200 px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50"
                        aria-label={`Sao chép mã kích hoạt: ${activationCode.codeLabel}`}
                      >
                        <span className="inline-flex items-center justify-center gap-1.5">
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          {copiedActivationHash === activationCode.codeHash
                            ? "Đã sao chép"
                            : "Sao chép"}
                        </span>
                      </button>
                      {canManagePlatform ? (
                        <>
                          <button
                            type="button"
                            onClick={() => openActivationEditor(activationCode)}
                            className="min-h-10 min-w-0 flex-1 rounded-lg border border-canvas-300 px-3 py-2 text-xs font-semibold text-ink-700"
                            aria-label={`Sửa mã: ${activationCode.codeLabel}`}
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            disabled={activationCode.status !== "available"}
                            title={
                              activationCode.status === "available"
                                ? "Thu hồi mã kích hoạt"
                                : "Mã đã dùng hoặc đã thu hồi, lịch sử được giữ nguyên"
                            }
                            onClick={() => {
                              setRevokingActivationCode(activationCode);
                              setCodeManagementError(null);
                            }}
                            className="min-h-10 min-w-0 flex-1 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                            aria-label={`Xóa/thu hồi mã: ${activationCode.codeLabel}`}
                          >
                            Xóa/thu hồi
                          </button>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          </>
        )}
      </section>
      <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
        <label className="text-sm font-medium text-ink-700">
          <span className="sr-only">Sắp xếp tài khoản</span>
          <select
            aria-label="Sắp xếp tài khoản"
            value={sort}
            onChange={(event) => { setSort(event.target.value as SortMode); setAccountPageNumber(1); }}
            className="rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
          >
            <option value="recent">Hoạt động gần nhất</option>
            <option value="name">Tên A–Z</option>
          </select>
        </label>
      </div>
      <div className="mt-3">
        <AdminUsersTable
          users={sortedUsers}
          query={query}
          status={status}
          plan={plan}
          serverFiltered={Boolean(accountPage)}
          total={accountPagination?.total}
          planSummary={accountPagination?.summary.plans}
          pendingDeletionCount={accountPagination?.summary.pendingDeletion}
          onQueryChange={(value) => { setQuery(value); setAccountPageNumber(1); }}
          onStatusChange={(value) => { setStatus(value); setAccountPageNumber(1); }}
          onPlanChange={(value) => { setPlan(value); setAccountPageNumber(1); }}
          onSelect={(user) => selectUser(user)}
          onManage={
            canManagePlatform
              ? (user, action) => selectUser(user, action)
              : undefined
          }
          onAddAccount={canManagePlatform ? openCreateAccount : undefined}
          onSelectTrigger={(trigger) => {
            triggerRef.current = trigger;
          }}
          selectedIds={canManagePlatform ? bulkSelectedIds : undefined}
          onToggleSelected={canManagePlatform ? toggleBulkSelected : undefined}
          selectionToolbar={
            canManagePlatform ? (
              <AdminBulkActionsBar
                selectedIds={bulkSelectedIds}
                loadedUsers={users}
                matchingTotal={bulkMatchingTotal}
                selectingAll={bulkSelectingAll}
                onSelectAllMatching={() => void selectAllMatching()}
                onClear={() => setBulkSelectedIds(new Set())}
                onRenew={renewSelectedAccounts}
                onDelete={deleteSelectedAccounts}
              />
            ) : undefined
          }
        />
        {accountPagination ? <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm" aria-busy={accountReadBusy}>
          <span>{accountReadBusy ? "Đang tải tài khoản…" : `Trang ${accountPagination.page} / ${Math.max(1, Math.ceil(accountPagination.total / accountPagination.pageSize))} · ${accountPagination.total} tài khoản`}</span>
          <AdminPagination
            label="Phân trang tài khoản"
            page={accountPageNumber}
            totalPages={Math.max(1, Math.ceil(accountPagination.total / accountPagination.pageSize))}
            busy={accountReadBusy}
            onChange={setAccountPageNumber}
          />
          {accountReadError ? <p role="alert">{accountReadError} <button type="button" onClick={refreshAccounts}>Thử lại</button></p> : null}
        </div> : null}
      </div>
      <AdminUserDrawer
        user={selectedUser}
        initialAction={drawerAction}
        onClose={closeDrawer}
        onUpdate={canManagePlatform ? updateAccount : undefined}
        onDelete={canManagePlatform ? deleteAccount : undefined}
        onRestore={canManagePlatform ? restoreAccount : undefined}
        onPurge={canManagePlatform ? purgeAccount : undefined}
      />
      {canManagePlatform && editingActivationCode ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/30 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget)
              setEditingActivationCode(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="activation-edit-dialog-title"
            className="w-full max-w-md rounded-2xl border border-canvas-200 bg-canvas-50 p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">
                  Mã kích hoạt
                </p>
                <h2
                  id="activation-edit-dialog-title"
                  className="mt-1 text-xl font-semibold text-ink-900"
                >
                  Sửa thông tin mã
                </h2>
                <p className="mt-2 text-sm leading-5 text-ink-500">
                  {editingActivationCode.codeLabel} · chỉ chỉnh sửa gói và thời
                  hạn, không thể xem lại mã gốc.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingActivationCode(null)}
                aria-label="Đóng sửa mã"
                className="rounded-lg px-2 py-1 text-sm text-ink-500 hover:bg-canvas-100"
              >
                Đóng
              </button>
            </div>
            <form
              className="mt-5 space-y-4"
              onSubmit={(event) => void submitActivationEdit(event)}
            >
              <label className="block text-sm font-medium text-ink-700">
                Gói
                <select
                  aria-label="Gói mã kích hoạt"
                  value={codeEditPlan}
                  onChange={(event) =>
                    setCodeEditPlan(event.target.value as ActivationPlan)
                  }
                  className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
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
                  aria-label="Thời hạn mã kích hoạt"
                  type="number"
                  min="1"
                  max="3650"
                  required
                  value={codeEditDays}
                  onChange={(event) => setCodeEditDays(event.target.value)}
                  className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                />
              </label>
              <label className="block text-sm font-medium text-ink-700">
                Ngày hết hạn
                <input
                  aria-label="Ngày hết hạn mã kích hoạt"
                  type="date"
                  value={codeEditExpiry}
                  onChange={(event) => setCodeEditExpiry(event.target.value)}
                  className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                />
              </label>
              {editingActivationCode.status !== "redeemed" ? (
                <label className="block text-sm font-medium text-ink-700">
                  Trạng thái
                  <select
                    aria-label="Trạng thái mã kích hoạt"
                    value={codeEditStatus}
                    onChange={(event) =>
                      setCodeEditStatus(
                        event.target.value as "available" | "revoked",
                      )
                    }
                    className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                  >
                    <option value="available">Đang hoạt động</option>
                    <option value="revoked">Đã thu hồi</option>
                  </select>
                </label>
              ) : (
                <p className="rounded-xl bg-brand-50 px-3 py-2.5 text-sm text-brand-800">
                  Mã đã kích hoạt; trạng thái và lịch sử sử dụng được giữ
                  nguyên.
                </p>
              )}
              {codeManagementError ? (
                <p
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                >
                  {codeManagementError}
                </p>
              ) : null}
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingActivationCode(null)}
                  className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={codeManagementBusy}
                  className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                >
                  {codeManagementBusy ? "Đang lưu…" : "Lưu thay đổi"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
      {canManagePlatform && revokingActivationCode ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/30 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget)
              setRevokingActivationCode(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="activation-delete-dialog-title"
            className="w-full max-w-md rounded-2xl border border-canvas-200 bg-canvas-50 p-6 shadow-2xl"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-red-700">
              Thu hồi mã
            </p>
            <h2
              id="activation-delete-dialog-title"
              className="mt-1 text-xl font-semibold text-ink-900"
            >
              Xóa mã kích hoạt?
            </h2>
            <p className="mt-3 text-sm leading-6 text-ink-600">
              Mã{" "}
              <code className="font-semibold">
                {revokingActivationCode.codeLabel}
              </code>{" "}
              sẽ không thể dùng tiếp. Lịch sử đã dùng mã vẫn được giữ lại để đối
              soát.
            </p>
            {codeManagementError ? (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                {codeManagementError}
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setRevokingActivationCode(null)}
                className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={codeManagementBusy}
                onClick={() => void confirmRevokeActivation()}
                className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              >
                {codeManagementBusy ? "Đang xóa…" : "Xác nhận xóa mã"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {canIssueCodes && activationOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/30 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setActivationOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="activation-dialog-title"
            className="w-full max-w-md rounded-2xl border border-canvas-200 bg-canvas-50 p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">
                  Bản quyền
                </p>
                <h2
                  id="activation-dialog-title"
                  className="mt-1 text-xl font-semibold text-ink-900"
                >
                  Tạo mã kích hoạt
                </h2>
                <p className="mt-2 text-sm leading-5 text-ink-500">
                  Mã chỉ hiển thị một lần. Hãy sao chép và gửi đúng tài khoản
                  giáo viên.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActivationOpen(false)}
                aria-label="Đóng tạo mã"
                className="rounded-lg px-2 py-1 text-sm text-ink-500 hover:bg-canvas-100"
              >
                Đóng
              </button>
            </div>
            {activationError ? (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                {activationError}
              </p>
            ) : null}
            {generatedCode ? (
              <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-emerald-700">
                  Mã mới
                </p>
                <code className="mt-2 block break-all rounded-lg bg-canvas-50 px-3 py-3 text-center text-lg font-bold tracking-[0.12em] text-ink-900">
                  {generatedCode}
                </code>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyGeneratedCode()}
                    className="min-h-10 flex-1 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
                    aria-label="Sao chép mã kích hoạt"
                  >
                    Sao chép mã
                  </button>
                  {copyStatus ? (
                    <span
                      role="status"
                      className="text-xs font-medium text-emerald-800"
                    >
                      {copyStatus}
                    </span>
                  ) : null}
                </div>
                <p className="mt-2 text-xs leading-5 text-emerald-800">
                  Mã đã được lưu dưới dạng băm, không thể xem lại sau khi đóng
                  cửa sổ này.
                </p>
              </div>
            ) : (
              <form
                className="mt-5 space-y-4"
                onSubmit={(event) => void submitActivationCode(event)}
              >
                <label className="block text-sm font-medium text-ink-700">
                  Gói
                  <select
                    aria-label="Gói cấp mã"
                    value={activationPlan}
                    onChange={(event) =>
                      setActivationPlan(event.target.value as ActivationPlan)
                    }
                    className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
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
                    aria-label="Thời hạn mã (ngày)"
                    type="number"
                    min="1"
                    max="3650"
                    required
                    value={activationDays}
                    onChange={(event) => setActivationDays(event.target.value)}
                    className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                  />
                </label>
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setActivationOpen(false)}
                    className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={activationBusy}
                    className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {activationBusy ? "Đang tạo…" : "Tạo mã"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      ) : null}
      {canManagePlatform && createAccountOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/30 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeCreateAccount();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-account-dialog-title"
            className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-canvas-200 bg-canvas-50 p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">
                  Tài khoản
                </p>
                <h2
                  id="create-account-dialog-title"
                  className="mt-1 text-xl font-semibold text-ink-900"
                >
                  Tạo tài khoản
                </h2>
                <p className="mt-2 text-sm leading-5 text-ink-500">
                  Tạo tài khoản đăng nhập thật. Email được xác nhận để người
                  dùng có thể vào phần mềm ngay.
                </p>
              </div>
              <button
                type="button"
                onClick={closeCreateAccount}
                aria-label="Đóng tạo tài khoản"
                className="rounded-lg px-2 py-1 text-sm text-ink-500 hover:bg-canvas-100"
              >
                Đóng
              </button>
            </div>
            {createAccountError ? (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                {createAccountError}
              </p>
            ) : null}
            {createAccountSent ? (
              <div
                role="status"
                className="mt-5 rounded-xl border border-jade-200 bg-jade-50 px-4 py-3 text-sm leading-6 text-jade-800"
              >
                Đã tạo tài khoản <strong>{createAccountSent}</strong>. Người
                dùng có thể đăng nhập ngay.
              </div>
            ) : (
              <form
                className="mt-5 space-y-4"
                onSubmit={(event) => void submitCreateAccount(event)}
              >
                <label className="block text-sm font-medium text-ink-700">
                  Email đăng nhập
                  <input
                    aria-label="Email đăng nhập"
                    type="email"
                    autoComplete="off"
                    required
                    value={createAccountEmail}
                    onChange={(event) =>
                      setCreateAccountEmail(event.target.value)
                    }
                    placeholder="teacher@example.com"
                    className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                  />
                </label>
                <label className="block text-sm font-medium text-ink-700">
                  Mật khẩu đăng nhập
                  <input
                    aria-label="Mật khẩu đăng nhập"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    required
                    value={createAccountPassword}
                    onChange={(event) =>
                      setCreateAccountPassword(event.target.value)
                    }
                    placeholder="Tối thiểu 8 ký tự"
                    className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                  />
                </label>
                <label className="block text-sm font-medium text-ink-700">
                  Gói tài khoản
                  <select
                    aria-label="Gói tài khoản"
                    value={createAccountPlan}
                    onChange={(event) =>
                      setCreateAccountPlan(
                        event.target.value as AdminAccount["plan"],
                      )
                    }
                    className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                  >
                    <option value="free">{PLAN_LABEL.free}</option>
                    <option value="lite">{PLAN_LABEL.lite}</option>
                    <option value="medium">{PLAN_LABEL.medium}</option>
                    <option value="pro">{PLAN_LABEL.pro}</option>
                    <option value="max">{PLAN_LABEL.max}</option>
                  </select>
                </label>
                {createAccountPlan !== "free" ? (
                  <label className="block text-sm font-medium text-ink-700">
                    Thời gian sử dụng
                    <select
                      aria-label="Thời gian sử dụng"
                      value={createAccountMonths}
                      onChange={(event) =>
                        setCreateAccountMonths(
                          Number(event.target.value) as BulkRenewMonths,
                        )
                      }
                      className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                    >
                      {BULK_RENEW_MONTHS.map((months) => (
                        <option key={months} value={months}>
                          {months === 12 ? "12 tháng (1 năm)" : `${months} tháng`}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="block text-sm font-medium text-ink-700">
                  Vai trò tài khoản
                  <select
                    aria-label="Vai trò tài khoản"
                    value={createAccountRole}
                    onChange={(event) =>
                      setCreateAccountRole(
                        event.target.value as AdminAccountCreateRole,
                      )
                    }
                    className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"
                  >
                    <option value="teacher">Giáo viên</option>
                    <option value="content_reviewer">Kiểm duyệt viên</option>
                  </select>
                </label>
                <p className="rounded-xl bg-brand-50 px-3 py-2.5 text-xs leading-5 text-brand-800">
                  {createAccountPlan === "free"
                    ? "Gói Free không có hạn dùng."
                    : `Gói ${PLAN_LABEL[createAccountPlan]} dùng ${createAccountMonths} tháng kể từ hôm nay (hết hạn ${createAccountExpiryPreview(createAccountMonths)}).`}{" "}
                  Có thể điều chỉnh sau trong chi tiết tài khoản.
                </p>
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={closeCreateAccount}
                    className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={createAccountBusy}
                    className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                  >
                    {createAccountBusy ? "Đang tạo…" : "Tạo tài khoản"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </AdminSurfaceFrame>
  );
}
