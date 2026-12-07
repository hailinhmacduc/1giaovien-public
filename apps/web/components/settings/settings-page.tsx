"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Check, ChevronRight, Clock3, Eye, FileCheck2, Gift, GraduationCap, Loader2, Palette, ShieldCheck, UserRound } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { PageLoadingSkeleton } from "../ui/page-loading-skeleton.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { createBrowserSupabase } from "../../lib/supabase/client.js";
import { describePasswordProblem, describeTeacherNameProblem, describeUsernameProblem } from "../../lib/settings/settings-input.js";
import type { SubscriptionPlan, SubscriptionStatus } from "../../lib/licensing/account-entitlement.js";
import type { PlanKey } from "../../lib/billing/catalog.js";
import { WorkspaceFields } from "../preschool/workspace-fields.js";
import { workspaceHome, resolveWorkspace, type TeachingLevel, type AgeGroup, type TeachingWorkspace } from "../../lib/preschool/workspace.js";

type Gender = "male" | "female" | "other";
type EducationLevelCode = TeachingLevel;
type AuthProvider = "email" | "google";

interface SettingsState {
  displayName: string;
  username: string;
  onboardingRequired: boolean;
  gender: Gender | "";
  levels: EducationLevelCode[];
  ageGroups: AgeGroup[];
  defaultWorkspace: TeachingWorkspace;
  gradeId: string;
  subjectId: string;
  duration: string;
  theme: "light" | "system";
}

interface LicenseInfo {
  plan: string;
  planId?: SubscriptionPlan;
  planKey?: PlanKey | null;
  ownerEmail: string;
  activatedAt: string | null;
  expiresAt?: string | null;
  status?: SubscriptionStatus;
  hasAccess?: boolean;
  billingCycle?: "MONTHLY" | "ANNUAL" | null;
  cancelAtPeriodEnd?: boolean;
  canManageBilling?: boolean;
  scheduledPlan?: PlanKey | null;
  scheduledChangeAt?: string | null;
  quotas?: Array<{ meterKey: string; limit: number; used: number; remaining: number; resetAt: string | null; scope: string }>;
}

interface SettingsResponse {
  authProvider?: AuthProvider;
  profile: { fullName: string; username?: string | null; onboardingRequired?: boolean; school: string | null; gender: Gender | null; levels: EducationLevelCode[]; avatarUrl?: string | null; ageGroups?: AgeGroup[]; defaultWorkspace?: TeachingWorkspace };
  preferences: {
    defaultGradeId: number | null;
    defaultSubjectId: string | null;
    defaultDurationMinutes: number;
    remindLesson: boolean;
    curriculumUpdates: boolean;
    materialSuggestions: boolean;
    theme: "light" | "system";
    updatedAt: string | null;
  };
  catalog: {
    grades: Array<{ id: number; nameVi: string }>;
    subjects: Array<{ id: string; nameVi: string }>;
    educationLevels: Array<{ code: EducationLevelCode; nameVi: string }>;
    gradeSubjects?: Array<{ gradeId: number; subjectId: string }>;
  };
  license: LicenseInfo;
}

const GENDER_OPTIONS: Array<{ value: Gender; label: string }> = [
  { value: "female", label: "Nữ" },
  { value: "male", label: "Nam" },
  { value: "other", label: "Khác" },
];

const DEMO_SETTINGS: SettingsState = {
  displayName: "Cô Minh Anh",
  username: "minhanh",
  onboardingRequired: false,
  gender: "female",
  levels: ["primary"],
  ageGroups: [],
  defaultWorkspace: "general",
  gradeId: "5",
  subjectId: "Tiếng Việt",
  duration: "40",
  theme: "light",
};

const DEMO_CATALOG: SettingsResponse["catalog"] = {
  grades: [3, 4, 5, 6, 7, 8, 9].map((id) => ({ id, nameVi: `Lớp ${id}` })),
  subjects: ["Tiếng Việt", "Toán", "Khoa học tự nhiên", "Lịch sử và Địa lí"].map((nameVi) => ({ id: nameVi, nameVi })),
  educationLevels: [
    { code: "primary", nameVi: "Tiểu học" },
    { code: "lower_secondary", nameVi: "THCS" },
    { code: "upper_secondary", nameVi: "THPT" },
  ],
};

const DEMO_LICENSE: LicenseInfo = { plan: "Pro", planId: "pro", planKey: "PRO", ownerEmail: "demo@example.test", activatedAt: null, expiresAt: null, status: "active", hasAccess: true, quotas: [{ meterKey: "lesson_plan_ai", limit: 30, used: 0, remaining: 30, resetAt: null, scope: "USER" }] };

const EMPTY_SETTINGS: SettingsState = {
  displayName: "",
  username: "",
  onboardingRequired: false,
  gender: "",
  levels: [],
  ageGroups: [],
  defaultWorkspace: "general",
  gradeId: "",
  subjectId: "",
  duration: "",
  theme: "light",
};

const EMPTY_CATALOG: SettingsResponse["catalog"] = { grades: [], subjects: [], educationLevels: [], gradeSubjects: [] };

function fromResponse(response: SettingsResponse): SettingsState {
  return {
    displayName: response.profile.fullName,
    username: response.profile.username ?? "",
    onboardingRequired: response.profile.onboardingRequired === true,
    gender: response.profile.gender ?? "",
    levels: response.profile.levels ?? [],
    ageGroups: response.profile.ageGroups ?? [],
    defaultWorkspace: resolveWorkspace(response.profile.levels ?? [], response.profile.defaultWorkspace),
    gradeId: response.preferences.defaultGradeId === null ? "" : String(response.preferences.defaultGradeId),
    subjectId: response.preferences.defaultSubjectId ?? "",
    duration: String(response.preferences.defaultDurationMinutes),
    theme: response.preferences.theme,
  };
}

function formatSavedAt(timestamp: string): string {
  return new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(timestamp));
}

function formatDate(timestamp: string | null): string {
  if (!timestamp) return "—";
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(timestamp));
}

function licenseStatusLabel(license: LicenseInfo | null): string {
  if (!license || license.status === "missing") return "Chưa kích hoạt";
  if (license.status === "expired") return "Đã hết hạn";
  if (license.status === "paused") return "Tạm dừng";
  return license.hasAccess === false ? "Chưa kích hoạt" : "Đang hoạt động";
}

/** Two-letter initials shown until the teacher uploads a photo. */
function avatarInitialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/u).filter(Boolean);
  if (parts.length === 0) return "GV";
  if (parts.length === 1) return (parts[0] ?? "").slice(0, 2).toUpperCase();
  return `${parts[parts.length - 2]?.charAt(0) ?? ""}${parts[parts.length - 1]?.charAt(0) ?? ""}`.toUpperCase();
}

function avatarErrorMessage(status: number): string {
  if (status === 413) return "Ảnh quá lớn. Vui lòng chọn ảnh dưới 5 MB.";
  if (status === 400) return "Ảnh không hợp lệ. Hãy chọn tệp JPG, PNG hoặc WebP.";
  return "Không tải được ảnh. Vui lòng thử lại.";
}

async function fetchSettings(): Promise<SettingsResponse> {
  const response = await fetch("/api/settings", { cache: "no-store" });
  if (!response.ok) throw new Error("settings_load_failed");
  return response.json() as Promise<SettingsResponse>;
}

export function SettingsPage({ persisted = false, onboarding = false }: { persisted?: boolean; onboarding?: boolean }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  // Entitlement can be changed by an Admin while this browser remains open.
  // Keep the restored snapshot for instant paint, but always revalidate it on
  // mount so a plan upgrade is not hidden behind the five-minute profile cache.
  const settingsQuery = useQuery({ queryKey: queryKeys.settings, queryFn: fetchSettings, enabled: persisted, staleTime: 0, refetchOnMount: "always" });
  const [settings, setSettings] = useState<SettingsState | null>(persisted ? null : DEMO_SETTINGS);
  const [catalog, setCatalog] = useState<SettingsResponse["catalog"]>(persisted ? EMPTY_CATALOG : DEMO_CATALOG);
  const [license, setLicense] = useState<LicenseInfo | null>(persisted ? null : DEMO_LICENSE);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [demoChanged, setDemoChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [billingAction, setBillingAction] = useState<"cancel" | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [promotionCode, setPromotionCode] = useState("");
  const [promotionBusy, setPromotionBusy] = useState(false);
  const [promotionMessage, setPromotionMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!persisted || !settingsQuery.data) return;
    setSettings(fromResponse(settingsQuery.data));
    setCatalog(settingsQuery.data.catalog);
    setLicense(settingsQuery.data.license);
    setSavedAt(settingsQuery.data.preferences.updatedAt);
    setAvatarUrl(settingsQuery.data.profile.avatarUrl ?? null);
  }, [persisted, settingsQuery.data]);

  /** Keeps the header cluster and the cached settings in step with the change. */
  function applyAvatar(nextUrl: string | null) {
    setAvatarUrl(nextUrl);
    queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (current) =>
      current ? { ...current, profile: { ...current.profile, avatarUrl: nextUrl } } : current);
    router.refresh();
  }

  async function uploadAvatar(file: File) {
    if (!persisted) {
      setDemoChanged(true);
      return;
    }
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const body = new FormData();
      body.set("avatar", file);
      const response = await fetch("/api/settings/avatar", { method: "POST", body });
      if (!response.ok) {
        setAvatarError(avatarErrorMessage(response.status));
        return;
      }
      const result = await response.json() as { avatar_url?: string };
      if (result.avatar_url) applyAvatar(result.avatar_url);
    } catch (uploadError) {
      console.error("avatar upload failed", uploadError);
      setAvatarError("Không tải được ảnh. Vui lòng thử lại.");
    } finally {
      setAvatarBusy(false);
    }
  }

  async function removeAvatar() {
    if (!persisted) {
      setDemoChanged(true);
      return;
    }
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const response = await fetch("/api/settings/avatar", { method: "DELETE" });
      if (!response.ok) {
        setAvatarError("Không xóa được ảnh. Vui lòng thử lại.");
        return;
      }
      applyAvatar(null);
    } catch (removeError) {
      console.error("avatar removal failed", removeError);
      setAvatarError("Không xóa được ảnh. Vui lòng thử lại.");
    } finally {
      setAvatarBusy(false);
    }
  }

  function update<K extends keyof SettingsState>(key: K, value: SettingsState[K]) {
    setSettings((current) => current ? { ...current, [key]: value } : current);
    setError(null);
    setSavedAt(null);
    if (!persisted) setDemoChanged(true);
  }

  async function cancelBilling() {
    if (!license?.hasAccess || !license.canManageBilling || license.cancelAtPeriodEnd || billingAction) return;
    if (typeof window !== "undefined" && !window.confirm("Gói vẫn dùng được đến hết kỳ hiện tại. Bạn muốn hủy gia hạn tự động?")) return;
    setBillingAction("cancel");
    setError(null);
    try {
      const response = await fetch("/api/billing/cancel", { method: "POST" });
      const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message || "Không thể hủy gia hạn lúc này.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thể hủy gia hạn lúc này.");
    } finally {
      setBillingAction(null);
    }
  }

  async function redeemPromotion() {
    const code = promotionCode.trim();
    if (!code || promotionBusy) return;
    if (!persisted) {
      setPromotionMessage({ tone: "error", text: "Hãy đăng nhập tài khoản 1giaovien để áp dụng mã." });
      return;
    }
    setPromotionBusy(true);
    setPromotionMessage(null);
    try {
      const response = await fetch("/api/license/promotion-redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string; plan?: SubscriptionPlan; expiresAt?: string | null };
      if (!response.ok) {
        const messages: Record<string, string> = {
          promotion_account_not_activated: "Mã chỉ áp dụng cho tài khoản đã được kích hoạt.",
          promotion_code_already_used: "Tài khoản này đã sử dụng mã khuyến mại.",
          promotion_code_exhausted: "Mã khuyến mại đã hết lượt sử dụng.",
          promotion_code_invalid: "Mã khuyến mại không hợp lệ hoặc đã hết hạn.",
        };
        throw new Error(messages[body.error ?? ""] ?? "Không thể áp dụng mã khuyến mại. Vui lòng thử lại.");
      }
      setPromotionCode("");
      setLicense((current) => current ? {
        ...current,
        plan: body.plan ? (body.plan === "medium" ? "Standard" : body.plan === "max" ? "Team" : `${body.plan.charAt(0).toUpperCase()}${body.plan.slice(1)}`) : current.plan,
        planId: body.plan ?? current.planId,
        expiresAt: body.expiresAt ?? current.expiresAt,
        hasAccess: true,
        status: "active",
      } : current);
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings });
      setPromotionMessage({ tone: "success", text: body.expiresAt ? `Đã cộng thêm quyền ${body.plan === "pro" ? "Pro" : "khuyến mại"}, dùng đến ${formatDate(body.expiresAt)}.` : "Đã áp dụng mã khuyến mại cho tài khoản." });
    } catch (caught) {
      setPromotionMessage({ tone: "error", text: caught instanceof Error ? caught.message : "Không thể áp dụng mã khuyến mại. Vui lòng thử lại." });
    } finally {
      setPromotionBusy(false);
    }
  }

  function toggleLevel(code: EducationLevelCode) {
    setSettings((current) => {
      if (!current) return current;
      const has = current.levels.includes(code);
      return { ...current, levels: has ? current.levels.filter((item) => item !== code) : [...current.levels, code] };
    });
    setError(null);
    setSavedAt(null);
    if (!persisted) setDemoChanged(true);
  }

  async function save() {
    if (!persisted) {
      setDemoChanged(true);
      return;
    }
    if (!settings) return;
    if (settings.levels.includes("preschool") && !settings.ageGroups.length) {
      setError("Vui lòng chọn cấp dạy học và độ tuổi Mầm non đang dạy.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          profile: {
            displayName: settings.displayName,
            gender: settings.gender === "" ? null : settings.gender,
            levels: settings.levels,
            ageGroups: settings.ageGroups,
            defaultWorkspace: settings.defaultWorkspace,
          },
          preferences: {
            defaultGradeId: settings.gradeId ? Number(settings.gradeId) : null,
            defaultSubjectId: settings.subjectId || null,
            defaultDurationMinutes: Number(settings.duration),
            theme: settings.theme,
          },
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        // A rejected grade + subject pair is the teacher's to fix; everything
        // else is ours, and keeps the generic "your draft is kept" wording.
        if (body.error === "invalid_catalog_pair") {
          setError("Lớp và môn học này không có trong danh mục chương trình. Hãy chọn cặp khác.");
          return;
        }
        throw new Error("settings_save_failed");
      }
      const result = await response.json() as SettingsResponse;
      queryClient.setQueryData(queryKeys.settings, result);
      // The dashboard suggests lessons for the saved default subject + grade,
      // so a changed default must not be served from the previous snapshot.
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSuggestions });
      setSettings(fromResponse(result));
      setCatalog(result.catalog);
      setLicense(result.license);
      setSavedAt(result.preferences.updatedAt);
      router.refresh();
    } catch (saveError) {
      console.error("settings save failed", saveError);
      setError("Không thể lưu cài đặt. Bản nháp của bạn vẫn đang được giữ lại.");
    } finally {
      setSaving(false);
    }
  }

  const formSettings = settings ?? EMPTY_SETTINGS;
  const gradeOptions = useMemo(() => catalog.grades.map((grade) => ({ value: String(grade.id), label: grade.nameVi })), [catalog.grades]);
  // Only the subjects the chosen grade actually teaches: save_teacher_settings
  // rejects any other pair, and a teacher should not be able to pick one.
  const subjectOptions = useMemo(() => {
    const pairs = catalog.gradeSubjects ?? [];
    const grade = Number(formSettings.gradeId);
    const allowed = formSettings.gradeId && pairs.length > 0
      ? new Set(pairs.filter((pair) => pair.gradeId === grade).map((pair) => pair.subjectId))
      : null;
    return catalog.subjects
      .filter((subject) => !allowed || allowed.has(subject.id))
      .map((subject) => ({ value: subject.id, label: subject.nameVi }));
  }, [catalog.gradeSubjects, catalog.subjects, formSettings.gradeId]);
  const lessonQuota = license?.quotas?.find((quota) => quota.meterKey === "lesson_plan_ai") ?? null;
  const slideQuota = license?.quotas?.find((quota) => quota.meterKey === "slide_ai") ?? null;
  const lessonUsagePercent = lessonQuota && lessonQuota.limit > 0 ? Math.min(100, Math.max(0, Math.round((lessonQuota.used / lessonQuota.limit) * 100))) : 0;
  const loading = persisted && settingsQuery.isPending;
  const loadError = persisted && settingsQuery.isError ? "Không thể tải cài đặt. Vui lòng tải lại trang." : null;
  const formDisabled = loading || saving || (persisted && settings === null);
  // The query flag is only a navigation hint. Once the authenticated settings
  // response has loaded, the persisted profile state is authoritative; this
  // prevents a stale `?onboarding=1` URL from reopening setup after completion.
  const needsOnboarding = persisted ? formSettings.onboardingRequired === true : onboarding;
  const status = persisted
    ? savedAt ? `Đã lưu lúc ${formatSavedAt(savedAt)}.` : null
    : demoChanged ? "Đã cập nhật cài đặt minh họa trên thiết bị này." : null;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-brand-600">Không gian cá nhân</p>
          <h1 className="mt-1 text-2xl font-semibold text-ink-900">Cài đặt</h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-500">Tùy chỉnh không gian soạn bài theo cách bạn làm việc.</p>
        </div>
        <div className="flex items-center gap-3">
          {status ? <p role="status" className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700"><Check className="h-4 w-4" aria-hidden="true" /> {status}</p> : null}
          {!needsOnboarding ? <button type="button" onClick={() => void save()} disabled={formDisabled} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {saving ? "Đang lưu" : "Lưu cài đặt"}
          </button> : null}
        </div>
      </div>

      {error || loadError ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error ?? loadError}</p> : null}
      {loading ? <PageLoadingSkeleton layout="settings" label="Đang tải cài đặt" /> : null}

      {!loading ? needsOnboarding ? <OnboardingCard
        email={license?.ownerEmail ?? ""}
        authProvider={settingsQuery.data?.authProvider ?? (onboarding ? "google" : "email")}
        initialUsername={formSettings.username}
        initialTeacherName={formSettings.displayName}
        onCompleted={(profile) => {
          queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (current) => current ? {
            ...current,
            profile: {
              ...current.profile,
              fullName: profile.fullName,
              username: profile.username,
              levels: profile.levels ?? current.profile.levels,
              ageGroups: profile.ageGroups ?? [],
              defaultWorkspace: profile.defaultWorkspace ?? "general",
              onboardingRequired: false,
            },
          } : current);
          // Keep the optimistic completion in the cache for the next visit,
          // but make that snapshot stale without racing a refetch during the
          // route transition.
          void queryClient.invalidateQueries({ queryKey: queryKeys.settings, refetchType: "none" });
          router.replace(workspaceHome(profile.defaultWorkspace ?? "general"));
          router.refresh();
        }}
      /> : <div className={`grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px] ${formDisabled ? "opacity-60" : ""}`} aria-busy={formDisabled}>
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <SectionHeading icon={<UserRound className="h-5 w-5" aria-hidden="true" />} title="Hồ sơ hiển thị" description="Thông tin hiển thị trong không gian làm việc của bạn." />
            <div className="mt-5 flex flex-wrap items-center gap-4 border-b border-canvas-200 pb-5">
              {avatarUrl
                ? <img src={avatarUrl} alt="Ảnh đại diện của bạn" className="h-20 w-20 shrink-0 rounded-full object-cover ring-1 ring-canvas-300" />
                : <span aria-hidden="true" className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xl font-semibold text-brand-600">{avatarInitialsFrom(formSettings.displayName)}</span>}
              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm font-semibold text-ink-700 transition hover:border-brand-300 hover:bg-canvas-100">
                    {avatarBusy ? "Đang xử lý…" : avatarUrl ? "Đổi ảnh" : "Tải ảnh lên"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      aria-label="Tải ảnh đại diện"
                      disabled={formDisabled || avatarBusy}
                      className="sr-only"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        // Clear the field so re-picking the same photo still fires a change.
                        event.target.value = "";
                        if (file) void uploadAvatar(file);
                      }}
                    />
                  </label>
                  {avatarUrl ? (
                    <button type="button" onClick={() => void removeAvatar()} disabled={avatarBusy} className="inline-flex h-10 items-center justify-center rounded-lg px-3 text-sm font-semibold text-ink-500 transition hover:bg-canvas-100 hover:text-ink-700 disabled:cursor-not-allowed disabled:opacity-60">Xóa ảnh</button>
                  ) : null}
                </div>
                <p className="text-xs text-ink-500">JPG, PNG hoặc WebP, tối đa 5 MB. Ảnh hiển thị ở góc màn hình và trong hồ sơ của bạn.</p>
                {avatarError ? <p role="alert" className="text-xs font-semibold text-red-600">{avatarError}</p> : null}
              </div>
            </div>
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
                Tên hiển thị (thầy/cô)
                <input value={formSettings.displayName} disabled={formDisabled} onChange={(event) => update("displayName", event.target.value)} placeholder="VD: Cô Minh Anh" className="h-11 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:opacity-60" />
              </label>
              <SelectField label="Giới tính" value={formSettings.gender} disabled={formDisabled} onChange={(value) => update("gender", value as Gender | "")} options={GENDER_OPTIONS.map((option) => ({ value: option.value, label: option.label }))} placeholder="Chưa đặt" />
              <div className="flex flex-col gap-1.5 text-sm font-medium text-ink-700 md:col-span-2">
                Email tài khoản
                <div className="flex h-11 items-center gap-2 rounded-lg border border-canvas-200 bg-canvas-100 px-3 text-sm font-normal text-ink-500"><ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" /> {license?.ownerEmail || "Tài khoản đã xác thực"}</div>
              </div>
            </div>
          </Card>

          <Card>
            <WorkspaceFields value={formSettings} disabled={formDisabled} onChange={(value) => { setSettings((current) => current ? { ...current, ...value } : current); setSavedAt(null); setError(null); if (!persisted) setDemoChanged(true); }} />
          </Card>

          <Card>
            <SectionHeading icon={<BookOpen className="h-5 w-5" aria-hidden="true" />} title={formSettings.defaultWorkspace === "preschool" ? "Mặc định hoạt động Mầm non" : "Mặc định soạn bài"} description={formSettings.defaultWorkspace === "preschool" ? "Độ tuổi ưu tiên được lấy từ hồ sơ; thời lượng này dùng khi cô tạo hoạt động mới." : "Các lựa chọn này sẽ được dùng để điền nhanh khi tạo giáo án mới."} />
            <div className={`mt-5 grid gap-4 ${formSettings.defaultWorkspace === "preschool" ? "md:grid-cols-1" : "md:grid-cols-3"}`}>
              {formSettings.defaultWorkspace !== "preschool" ? <>
              <SelectField label="Khối lớp" value={formSettings.gradeId} disabled={formDisabled} onChange={(value) => {
                update("gradeId", value);
                // Drop a subject the new grade does not teach, so the pair sent
                // to the server is always one the catalog accepts.
                const stillOffered = (catalog.gradeSubjects ?? []).some((pair) => pair.gradeId === Number(value) && pair.subjectId === formSettings.subjectId);
                if (!value || !stillOffered) update("subjectId", "");
              }} options={gradeOptions} placeholder="Chưa đặt" />
              <SelectField label="Môn học" value={formSettings.subjectId} disabled={formDisabled} onChange={(value) => {
                update("subjectId", value);
                if (!value) update("gradeId", "");
              }} options={subjectOptions} placeholder="Chưa đặt" />
              </> : null}
              <NumberField label={formSettings.defaultWorkspace === "preschool" ? "Thời lượng hoạt động" : "Thời lượng"} value={formSettings.duration} disabled={formDisabled} onChange={(value) => update("duration", value)} />
            </div>
          </Card>

          {persisted ? <PasswordCard /> : null}

          <Card>
            <SectionHeading icon={<Palette className="h-5 w-5" aria-hidden="true" />} title="Giao diện" description="Điều chỉnh cách hiển thị cho mắt dễ chịu hơn." />
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <ThemeOption label="Sáng" description="Nền trắng, tương phản rõ ràng" selected={formSettings.theme === "light"} disabled={formDisabled} onClick={() => update("theme", "light")} />
              <ThemeOption label="Theo hệ thống" description="Tự đổi theo cài đặt thiết bị" selected={formSettings.theme === "system"} disabled={formDisabled} onClick={() => update("theme", "system")} />
            </div>
          </Card>
        </div>

        <aside className="flex flex-col gap-6">
          <Card className="overflow-hidden p-0">
            <div className="bg-brand-50 px-5 py-5">
              <p className="text-sm font-semibold text-ink-900">Gói {license?.plan ?? "Chưa kích hoạt"}</p>
              <p className="mt-1 text-sm leading-6 text-ink-500">{license?.hasAccess === false ? "Kích hoạt mã hoặc mua gói để bắt đầu sử dụng." : "Theo dõi quyền sử dụng của tài khoản này."}</p>
            </div>
            <div className="flex flex-col gap-4 p-5">
              <div className="flex items-end justify-between gap-3"><div><p className="text-3xl font-semibold text-ink-900">{license?.hasAccess === false || !lessonQuota ? "—" : `${lessonUsagePercent}%`}</p><p className="text-xs text-ink-500">{license?.hasAccess === false || !lessonQuota ? "chưa có hạn mức" : "hạn mức tháng này"}</p></div><p className="text-sm font-medium text-brand-600">{license?.hasAccess === false || !lessonQuota ? "Chưa kích hoạt" : `${lessonQuota.used} / ${lessonQuota.limit} giáo án`}</p></div>
              <div className="h-2 overflow-hidden rounded-full bg-canvas-200"><div className="h-full rounded-full bg-brand-500" style={{ width: license?.hasAccess && lessonQuota ? `${lessonUsagePercent}%` : "0%" }} /></div>
              {license?.hasAccess && slideQuota ? <div className="flex items-center justify-between gap-3 rounded-lg bg-canvas-100 px-3 py-2 text-xs"><span className="font-medium text-ink-500">Slide AI{slideQuota.scope === "TEAM" ? " dùng chung" : ""}</span><span className="font-semibold text-ink-700">{slideQuota.used} / {slideQuota.limit} trong tháng</span></div> : null}
              {license?.billingCycle ? <p className="text-xs text-ink-500">Chu kỳ {license.billingCycle === "ANNUAL" ? "năm" : "tháng"}{license.expiresAt ? ` · gia hạn đến ${formatDate(license.expiresAt)}` : ""}</p> : null}
              {license?.scheduledPlan ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">Đã hẹn chuyển sang gói {license.scheduledPlan} vào {formatDate(license.scheduledChangeAt ?? null)}.</p> : null}
              {license?.hasAccess && license.cancelAtPeriodEnd ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">Gói sẽ dừng sau ngày {formatDate(license.expiresAt ?? null)}.</p> : null}
              {license?.hasAccess && license.canManageBilling && !license.cancelAtPeriodEnd ? <button type="button" onClick={() => void cancelBilling()} disabled={billingAction !== null} className="text-left text-xs font-medium text-ink-500 underline decoration-ink-300 underline-offset-2 hover:text-red-700 disabled:opacity-60">{billingAction === "cancel" ? "Đang lưu yêu cầu…" : "Hủy gia hạn cuối kỳ"}</button> : null}
              <Link href="/pricing" className="inline-flex items-center justify-between rounded-lg border border-brand-200 bg-brand-50 px-3 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><span>Nâng cấp gói</span><ChevronRight className="h-4 w-4" aria-hidden="true" /></Link>
            </div>
          </Card>

          <Card>
            <SectionHeading id="license" icon={<FileCheck2 className="h-5 w-5" aria-hidden="true" />} title="Thông tin bản quyền tài khoản" description="Bản quyền sử dụng gắn với tài khoản của bạn." />
            <dl className="mt-4 flex flex-col divide-y divide-canvas-200 text-sm">
              <LicenseRow term="Gói bản quyền" value={license?.plan ?? "Chưa kích hoạt"} />
              <LicenseRow term="Chủ sở hữu" value={license?.ownerEmail || "—"} />
              <LicenseRow term="Ngày kích hoạt" value={formatDate(license?.activatedAt ?? null)} />
              <LicenseRow term="Ngày hết hạn" value={formatDate(license?.expiresAt ?? null)} />
              <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <dt className="text-ink-500">Trạng thái</dt>
                <dd className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${license?.hasAccess === false ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> {licenseStatusLabel(license)}</dd>
              </div>
            </dl>
          </Card>

          <PromotionCodeCard
            value={promotionCode}
            message={promotionMessage}
            busy={promotionBusy}
            disabled={formDisabled}
            onChange={(value) => { setPromotionCode(value); setPromotionMessage(null); }}
            onSubmit={() => void redeemPromotion()}
          />

          <Card className="bg-canvas-100">
            <div className="flex items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-canvas-50 text-brand-600"><Clock3 className="h-4 w-4" aria-hidden="true" /></span><div><p className="text-sm font-semibold text-ink-900">{persisted ? "Cài đặt tài khoản" : "Bản demo an toàn"}</p><p className="mt-1 text-sm leading-6 text-ink-500">{persisted ? "Các thay đổi được lưu vào tài khoản của bạn sau khi bạn xác nhận." : "Các thay đổi trên trang này chỉ lưu trong trình duyệt, chưa cập nhật tài khoản thật."}</p></div></div>
          </Card>
        </aside>
      </div> : null}
    </div>
  );
}

function PromotionCodeCard({ value, message, busy, disabled, onChange, onSubmit }: { value: string; message: { tone: "success" | "error"; text: string } | null; busy: boolean; disabled: boolean; onChange: (value: string) => void; onSubmit: () => void }) {
  return <Card>
    <SectionHeading icon={<Gift className="h-5 w-5" aria-hidden="true" />} title="Nhập mã khuyến mại" description="Mã do Admin cung cấp chỉ áp dụng cho tài khoản 1giaovien đã được kích hoạt." />
    <form className="mt-4 flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
        Mã khuyến mại
        <input aria-label="Mã khuyến mại" value={value} disabled={disabled || busy} onChange={(event) => onChange(event.target.value.toUpperCase())} placeholder="VD: 1GV-PROMO-PRO30" autoComplete="off" className="h-11 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm font-normal tracking-[0.06em] text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:opacity-60" />
      </label>
      <button type="submit" disabled={disabled || busy || !value.trim()} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Gift className="h-4 w-4" aria-hidden="true" />}
        {busy ? "Đang áp dụng…" : "Áp dụng mã"}
      </button>
      {message ? <p role="status" className={`rounded-lg px-3 py-2 text-xs font-medium ${message.tone === "success" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{message.text}</p> : null}
    </form>
  </Card>;
}

function SectionHeading({ icon, title, description, id }: { icon: React.ReactNode; title: string; description: string; id?: string }) {
  return <div className="flex items-start gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">{icon}</span><div><h2 id={id} className={`font-semibold text-ink-900 ${id ? "scroll-mt-24" : ""}`}>{title}</h2><p className="mt-1 text-sm leading-6 text-ink-500">{description}</p></div></div>;
}

function SelectField({ label, value, onChange, options, disabled, placeholder = "Chưa đặt" }: { label: string; value: string; onChange: (value: string) => void; options: Array<{ value: string; label: string }>; disabled: boolean; placeholder?: string }) {
  return <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">{label}<select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="h-11 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:opacity-60"><option value="">{placeholder}</option>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
}

function NumberField({ label, value, onChange, disabled }: { label: string; value: string; onChange: (value: string) => void; disabled: boolean }) {
  return <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">{label}<input aria-label={label} type="number" min="1" max="600" inputMode="numeric" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="h-11 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:opacity-60" /><span className="text-xs font-normal text-ink-500">Từ 1 đến 600 phút</span></label>;
}

function LevelOption({ label, selected, onToggle, disabled }: { label: string; selected: boolean; onToggle: () => void; disabled: boolean }) {
  return <button type="button" role="checkbox" aria-checked={selected} disabled={disabled} onClick={onToggle} className={`flex items-center gap-2.5 rounded-xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-60 ${selected ? "border-brand-400 bg-brand-50" : "border-canvas-300 bg-canvas-50 hover:border-brand-200"}`}><span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${selected ? "border-brand-500 bg-brand-500 text-white" : "border-canvas-300 text-transparent"}`}><Check className="h-3.5 w-3.5" aria-hidden="true" /></span><span className="text-sm font-semibold text-ink-900">{label}</span></button>;
}

function LicenseRow({ term, value }: { term: string; value: string }) {
  return <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0"><dt className="text-ink-500">{term}</dt><dd className="truncate font-medium text-ink-900">{value}</dd></div>;
}

function ThemeOption({ label, description, selected, onClick, disabled }: { label: string; description: string; selected: boolean; onClick: () => void; disabled: boolean }) {
  return <button type="button" aria-pressed={selected} disabled={disabled} onClick={onClick} className={`flex items-start gap-3 rounded-xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-60 ${selected ? "border-brand-400 bg-brand-50" : "border-canvas-300 bg-canvas-50 hover:border-brand-200"}`}><span className={`mt-0.5 flex h-5 w-5 items-center justify-center rounded-full border ${selected ? "border-brand-500 bg-brand-500 text-white" : "border-canvas-300 text-transparent"}`}><Check className="h-3.5 w-3.5" aria-hidden="true" /></span><span><span className="block text-sm font-semibold text-ink-900">{label}</span><span className="mt-1 block text-xs leading-5 text-ink-500">{description}</span></span></button>;
}

type CompletedProfile = { username: string; fullName: string; profileCompletedAt: string | null; levels?: TeachingLevel[]; ageGroups?: AgeGroup[]; defaultWorkspace?: TeachingWorkspace };

type OnboardingField = "username" | "teacherName" | "levels" | "ageGroups" | "password" | "confirmPassword";
type OnboardingErrors = Partial<Record<OnboardingField, string>>;

const ONBOARDING_FIELD_LABELS: Record<OnboardingField, string> = {
  username: "Tên đăng nhập",
  teacherName: "Tên giáo viên",
  levels: "Cấp dạy học",
  ageGroups: "Độ tuổi đang dạy",
  password: "Mật khẩu",
  confirmPassword: "Xác nhận mật khẩu",
};

const WEAK_PASSWORD_REASONS: Record<string, string> = {
  length: "quá ngắn",
  characters: "cần có đủ chữ thường, chữ HOA, số và ký hiệu",
  pwned: "đã từng bị lộ trên Internet, dễ bị đoán ra",
};

function validateOnboarding(input: { username: string; teacherName: string; levels: TeachingLevel[]; ageGroups: AgeGroup[]; isGoogle: boolean; password: string; confirmPassword: string }): OnboardingErrors {
  const errors: OnboardingErrors = {};
  const usernameProblem = describeUsernameProblem(input.username);
  if (usernameProblem) errors.username = usernameProblem;
  const teacherNameProblem = describeTeacherNameProblem(input.teacherName);
  if (teacherNameProblem) errors.teacherName = teacherNameProblem;
  if (input.levels.length === 0) errors.levels = "Vui lòng chọn ít nhất một cấp dạy học.";
  else if (input.levels.includes("preschool") && input.ageGroups.length === 0) errors.ageGroups = "Bạn dạy Mầm non: vui lòng chọn ít nhất một độ tuổi đang dạy.";
  if (input.isGoogle) {
    const passwordProblem = describePasswordProblem(input.password);
    if (passwordProblem) errors.password = passwordProblem;
    else if (!input.confirmPassword) errors.confirmPassword = "Vui lòng nhập lại mật khẩu để xác nhận.";
    else if (input.confirmPassword !== input.password) errors.confirmPassword = "Mật khẩu xác nhận chưa khớp với mật khẩu vừa tạo.";
  }
  return errors;
}

/** Maps the server's `issues` ("username: Invalid", "levels: …") back onto form fields. */
function serverIssueFields(issues: unknown): OnboardingField[] {
  if (!Array.isArray(issues)) return [];
  const fields = issues.map((issue) => String(issue).split(/[/:]/u)[0]?.trim()).filter((field): field is OnboardingField => Boolean(field && field in ONBOARDING_FIELD_LABELS));
  return [...new Set(fields)];
}

function summarizeOnboardingErrors(errors: OnboardingErrors): string {
  const fields = (Object.keys(errors) as OnboardingField[]).map((field) => ONBOARDING_FIELD_LABELS[field]);
  return `Chưa hoàn tất được hồ sơ. Vui lòng sửa: ${fields.join(", ")}.`;
}

function FieldError({ id, text }: { id: string; text?: string }) {
  return text ? <span id={id} className="text-xs font-normal text-red-600">{text}</span> : null;
}

/** Eye toggle beside a password input; one shared state shows both password and confirmation. */
function PasswordReveal({ shown, onToggle, children }: { shown: boolean; onToggle: () => void; children: React.ReactNode }) {
  return <span className="relative block">
    {children}
    <button type="button" aria-label={shown ? "Ẩn mật khẩu" : "Hiện mật khẩu"} aria-pressed={shown} onClick={(event) => { event.preventDefault(); onToggle(); }} className={`absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md transition hover:bg-brand-50 hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${shown ? "text-brand-600" : "text-ink-500"}`}><Eye className="h-5 w-5" aria-hidden="true" /></button>
  </span>;
}

function OnboardingCard({ email, authProvider, initialUsername, initialTeacherName, onCompleted }: { email: string; authProvider: AuthProvider; initialUsername: string; initialTeacherName: string; onCompleted: (profile: CompletedProfile) => void }) {
  const isGoogle = authProvider === "google";
  const [username, setUsername] = useState(initialUsername);
  const [teacherName, setTeacherName] = useState(initialTeacherName);
  const [password, setPassword] = useState("");
  const [workspace, setWorkspace] = useState<{ levels: TeachingLevel[]; ageGroups: AgeGroup[]; defaultWorkspace: TeachingWorkspace }>({ levels: [], ageGroups: [], defaultWorkspace: "general" });
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [serverErrors, setServerErrors] = useState<OnboardingErrors>({});
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const trimmedUsername = username.trim();
  const trimmedTeacherName = teacherName.trim();
  const clientErrors = validateOnboarding({ username, teacherName, levels: workspace.levels, ageGroups: workspace.ageGroups, isGoogle, password, confirmPassword });
  // Before the first submit only speak up about what the teacher has already typed,
  // so an untouched form is not painted red.
  const visibleErrors: OnboardingErrors = attempted ? { ...serverErrors, ...clientErrors } : {
    ...serverErrors,
    ...(username ? { username: clientErrors.username } : {}),
    ...(password ? { password: clientErrors.password } : {}),
    ...(confirmPassword ? { confirmPassword: clientErrors.confirmPassword } : {}),
  };

  function clearServerError(field: OnboardingField) {
    setServerErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setAttempted(true);
    if (Object.keys(clientErrors).length > 0) {
      setMessage({ tone: "error", text: summarizeOnboardingErrors(clientErrors) });
      return;
    }
    setBusy(true);
    setMessage(null);
    setServerErrors({});
    try {
      let response: Response;
      try {
        response = await fetch("/api/settings", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: trimmedUsername, teacherName: trimmedTeacherName, ...workspace, ...(isGoogle ? { password } : {}) }),
        });
      } catch {
        throw new Error("Không kết nối được máy chủ. Hãy kiểm tra mạng Internet rồi bấm “Hoàn tất hồ sơ” lần nữa.");
      }
      let payload: { error?: string; issues?: unknown; reasons?: unknown; profile?: CompletedProfile } = {};
      try {
        payload = await response.json() as typeof payload;
      } catch {
        // Handled below with the HTTP status so the message still says something concrete.
      }
      if (!response.ok) {
        const fieldErrors: OnboardingErrors = {};
        switch (payload.error) {
          case "username_taken":
            fieldErrors.username = `Tên đăng nhập “${trimmedUsername}” đã có người dùng. Hãy thêm số hoặc chữ khác, ví dụ “${trimmedUsername}.${new Date().getFullYear() % 100}”.`;
            break;
          case "weak_password": {
            const reasons = Array.isArray(payload.reasons) ? payload.reasons.map((reason) => WEAK_PASSWORD_REASONS[String(reason)]).filter(Boolean) : [];
            fieldErrors.password = reasons.length > 0 ? `Mật khẩu chưa đủ mạnh: ${reasons.join("; ")}.` : "Mật khẩu chưa đủ mạnh. Hãy dùng mật khẩu dài hơn, trộn chữ HOA, chữ thường, số và ký hiệu.";
            break;
          }
          case "same_password":
            fieldErrors.password = "Mật khẩu này trùng mật khẩu hiện tại của tài khoản. Hãy chọn mật khẩu khác.";
            break;
          case "password_update_failed":
            fieldErrors.password = "Hệ thống chưa đặt được mật khẩu này. Hãy thử một mật khẩu khác; nếu vẫn lỗi, đăng xuất rồi đăng nhập Google lại.";
            break;
          case "invalid_input": {
            const described = validateOnboarding({ username, teacherName, levels: workspace.levels, ageGroups: workspace.ageGroups, isGoogle, password, confirmPassword });
            for (const field of serverIssueFields(payload.issues)) {
              fieldErrors[field] = described[field] ?? `${ONBOARDING_FIELD_LABELS[field]} chưa hợp lệ. Vui lòng kiểm tra lại.`;
            }
            if (Object.keys(fieldErrors).length === 0) throw new Error("Thông tin gửi lên chưa hợp lệ. Hãy tải lại trang (F5) rồi nhập lại.");
            break;
          }
          case "unauthorized":
            throw new Error("Phiên đăng nhập đã hết hạn. Hãy tải lại trang và đăng nhập lại, sau đó hoàn tất hồ sơ.");
          default:
            throw new Error(`Máy chủ gặp sự cố khi lưu hồ sơ (mã lỗi ${payload.error ?? `HTTP ${response.status}`}). Thông tin bạn nhập không sai — vui lòng thử lại sau ít phút.`);
        }
        setServerErrors(fieldErrors);
        throw new Error(summarizeOnboardingErrors(fieldErrors));
      }
      if (!payload.profile) throw new Error("Hồ sơ có thể đã được lưu nhưng chưa xác nhận được. Hãy tải lại trang để kiểm tra.");
      setMessage({ tone: "ok", text: "Hồ sơ đã được lưu. Đang mở không gian làm việc…" });
      onCompleted(payload.profile);
    } catch (submitError) {
      const text = submitError instanceof Error ? submitError.message : "Không thể hoàn tất hồ sơ lúc này. Vui lòng thử lại.";
      setMessage({ tone: "error", text });
    } finally {
      setBusy(false);
    }
  }

  const inputClass = (field: OnboardingField) => `h-11 rounded-lg border bg-canvas-50 px-3 text-sm font-normal text-ink-900 outline-none focus:ring-2 ${visibleErrors[field] ? "border-red-400 focus:border-red-500 focus:ring-red-100" : "border-canvas-300 focus:border-brand-500 focus:ring-brand-100"}`;

  return (
    <Card className="mx-auto w-full max-w-3xl">
      <div className="mx-auto max-w-2xl">
        <SectionHeading icon={<UserRound className="h-5 w-5" aria-hidden="true" />} title="Hoàn tất hồ sơ" description="Chỉ còn vài thông tin để cá nhân hóa không gian soạn bài của bạn." />
        <div className="mt-5 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm leading-6 text-brand-800">
          {isGoogle
            ? "Tài khoản Google đã được liên kết. Email này được dùng để đăng nhập và nhận thông báo bản quyền."
            : "Email đã được xác minh. Hoàn thiện hồ sơ để bắt đầu sử dụng 1GIAOVIEN."}
        </div>
        <form className="mt-6 grid gap-5" noValidate onSubmit={(event) => void submit(event)}>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
            {isGoogle ? "Email liên kết Google" : "Email tài khoản"}
            <input value={email} readOnly aria-readonly="true" className="h-11 rounded-lg border border-canvas-200 bg-canvas-100 px-3 text-sm font-normal text-ink-500" />
            <span className="text-xs font-normal text-ink-500">{isGoogle ? "Email này được xác thực bởi Google và không thể sửa tại đây." : "Email này đã được xác minh và không thể sửa tại đây."}</span>
          </label>
          <div className="grid gap-5 md:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Tên đăng nhập
              <input aria-label="Tên đăng nhập" aria-invalid={Boolean(visibleErrors.username)} aria-describedby={visibleErrors.username ? "onboarding-username-error" : undefined} maxLength={40} autoComplete="username" value={username} onChange={(event) => { setUsername(event.target.value.toLowerCase()); clearServerError("username"); }} placeholder="VD: minh.anh" className={inputClass("username")} />
              {visibleErrors.username ? <FieldError id="onboarding-username-error" text={visibleErrors.username} /> : <span className="text-xs font-normal text-ink-500">Viết liền, không dấu, bắt đầu bằng chữ cái; 3–32 ký tự gồm chữ thường, số, dấu chấm, gạch ngang hoặc gạch dưới.</span>}
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Tên giáo viên
              <input aria-label="Tên giáo viên" aria-invalid={Boolean(visibleErrors.teacherName)} aria-describedby={visibleErrors.teacherName ? "onboarding-teacher-name-error" : undefined} autoComplete="name" value={teacherName} onChange={(event) => { setTeacherName(event.target.value); clearServerError("teacherName"); }} placeholder="VD: Cô Minh Anh" className={inputClass("teacherName")} />
              <FieldError id="onboarding-teacher-name-error" text={visibleErrors.teacherName} />
            </label>
          </div>
          <div className="grid gap-2">
            <WorkspaceFields value={workspace} onChange={(next) => { setWorkspace(next); clearServerError("levels"); clearServerError("ageGroups"); }} disabled={busy} />
            <FieldError id="onboarding-levels-error" text={visibleErrors.levels ?? visibleErrors.ageGroups} />
          </div>
          {isGoogle ? <div className="grid gap-5 md:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Tạo mật khẩu đăng nhập bằng email
              <PasswordReveal shown={showPassword} onToggle={() => setShowPassword((current) => !current)}>
                <input aria-label="Tạo mật khẩu" aria-invalid={Boolean(visibleErrors.password)} aria-describedby={visibleErrors.password ? "onboarding-password-error" : undefined} type={showPassword ? "text" : "password"} autoComplete="new-password" value={password} onChange={(event) => { setPassword(event.target.value); clearServerError("password"); }} placeholder="Ít nhất 8 ký tự" className={`${inputClass("password")} w-full pr-12`} />
              </PasswordReveal>
              <FieldError id="onboarding-password-error" text={visibleErrors.password} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Xác nhận mật khẩu
              <PasswordReveal shown={showPassword} onToggle={() => setShowPassword((current) => !current)}>
                <input aria-label="Xác nhận mật khẩu" aria-invalid={Boolean(visibleErrors.confirmPassword)} aria-describedby={visibleErrors.confirmPassword ? "onboarding-confirm-password-error" : undefined} type={showPassword ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Nhập lại mật khẩu" className={`${inputClass("confirmPassword")} w-full pr-12`} />
              </PasswordReveal>
              <FieldError id="onboarding-confirm-password-error" text={visibleErrors.confirmPassword} />
            </label>
          </div> : null}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-canvas-200 pt-5">
            <p className="min-w-0 flex-1 text-xs" role={message ? "status" : undefined}>
              {message ? <span className={message.tone === "ok" ? "font-semibold text-emerald-700" : "text-red-600"}>{message.text}</span>
                : <span className="text-ink-500">{isGoogle ? "Bạn có thể dùng email Google hoặc tên đăng nhập cho lần sau." : "Email đã xác minh; chỉ cần hoàn thiện tên đăng nhập và tên giáo viên."}</span>}
            </p>
            <button type="submit" disabled={busy} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {busy ? "Đang lưu hồ sơ" : "Hoàn tất hồ sơ"}
            </button>
          </div>
        </form>
      </div>
    </Card>
  );
}

/**
 * Self-contained password change. Updates the current Supabase session's
 * password directly (the user is already authenticated), independent of the
 * settings PATCH so a profile save never mixes with a credential change.
 */
function PasswordCard() {
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const tooShort = newPassword.length > 0 && newPassword.length < 8;
  const mismatch = confirm.length > 0 && confirm !== newPassword;
  const canSubmit = newPassword.length >= 8 && confirm === newPassword && !busy;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setMessage(null);
    try {
      const supabase = createBrowserSupabase();
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setNewPassword("");
      setConfirm("");
      setMessage({ tone: "ok", text: "Đã đổi mật khẩu thành công." });
    } catch (updateError) {
      console.error("password update failed", updateError);
      setMessage({ tone: "error", text: "Không thể đổi mật khẩu. Vui lòng thử lại." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <SectionHeading icon={<ShieldCheck className="h-5 w-5" aria-hidden="true" />} title="Đổi mật khẩu" description="Đặt mật khẩu mới cho tài khoản của bạn (tối thiểu 8 ký tự)." />
      <form className="mt-5 grid gap-4 md:grid-cols-2" onSubmit={(event) => void submit(event)}>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
          Mật khẩu mới
          <input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => { setNewPassword(event.target.value); setMessage(null); }} className="h-11 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
          Xác nhận mật khẩu
          <input type="password" autoComplete="new-password" value={confirm} onChange={(event) => { setConfirm(event.target.value); setMessage(null); }} className="h-11 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
        </label>
        <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs" role={message ? "status" : undefined}>
            {tooShort ? <span className="text-red-600">Mật khẩu cần tối thiểu 8 ký tự.</span>
              : mismatch ? <span className="text-red-600">Mật khẩu xác nhận chưa khớp.</span>
              : message ? <span className={message.tone === "ok" ? "font-semibold text-emerald-700" : "text-red-600"}>{message.text}</span>
              : <span className="text-ink-500">Bạn sẽ dùng mật khẩu mới cho lần đăng nhập kế tiếp.</span>}
          </p>
          <button type="submit" disabled={!canSubmit} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-4 text-sm font-semibold text-brand-700 hover:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {busy ? "Đang đổi" : "Đổi mật khẩu"}
          </button>
        </div>
      </form>
    </Card>
  );
}
