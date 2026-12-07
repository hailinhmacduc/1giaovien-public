import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const workspaceMocks = vi.hoisted(() => ({ ensureUserWorkspaceWith: vi.fn() }));
vi.mock("../lib/auth/ensure-workspace.js", () => workspaceMocks);

import {
  AdminAccountServiceError,
  createAdminAccount,
  deleteAdminAccount,
  getAdminAccountForActor,
  listAdminAccounts,
  parseAdminAccountCreateInput,
  parseAdminAccountPatch,
  updateAdminAccount,
  withAdminAccountMutationLease,
} from "../lib/admin/admin-account-service.js";

type Result = { data: unknown; error: null; count?: number };
type TestAuthUser = {
  id: string;
  email: string;
  created_at: string;
  last_sign_in_at: string | null;
  email_confirmed_at: string | null;
  banned_until: string | null;
};

function rows(data: unknown): Result {
  return { data, error: null };
}

function query(result: Result, onUpsert?: (value: unknown) => void, onIn?: (ids: unknown[]) => void, onDelete?: () => void) {
  const chain = {
    select: () => chain,
    delete: () => {
      onDelete?.();
      return chain;
    },
    in: (_column: string, ids: unknown[]) => {
      onIn?.(ids);
      return chain;
    },
    eq: () => chain,
    maybeSingle: async () => result,
    upsert: async (value: unknown) => {
      onUpsert?.(value);
      return result;
    },
    then: (resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve),
  };
  return chain;
}

function serviceDb(
  overrides: Partial<Record<string, unknown>> = {},
  platformRoles: Array<{ user_id: string; role: string }> = [{ user_id: "user-1", role: "content_admin" }],
  relationCounts: Record<string, { result: Result }> = {},
) {
  const authUsers: TestAuthUser[] = [
    {
      id: "user-1",
      email: "teacher@example.test",
      created_at: "2026-08-01T00:00:00.000Z",
      last_sign_in_at: "2026-08-27T08:00:00.000Z",
      email_confirmed_at: "2026-08-01T00:00:00.000Z",
      banned_until: null,
    },
    {
      id: "user-2",
      email: "locked@example.test",
      created_at: "2026-08-02T00:00:00.000Z",
      last_sign_in_at: null,
      email_confirmed_at: null,
      banned_until: "2099-01-01T00:00:00.000Z",
    },
  ];
  const updates: Array<{ table: string; value: unknown }> = [];
  const requestedIdBatches: Array<{ table: string; ids: unknown[] }> = [];
  const deletedTables: string[] = [];
  const accountRelations: Record<string, { result: Result } | undefined> = {};
  for (const table of ["subscriptions", "billing_orders", "billing_referral_rewards", "promo_redemptions", "quota_events", "lesson_plans", "worksheets", "derivative_outputs", "lesson_templates", "source_documents", "homeroom_classes", "generation_runs", "ai_usage_events"]) {
    accountRelations[table] = { result: { data: [], error: null } as Result };
  }
  Object.assign(accountRelations, relationCounts);
  const auth = {
    admin: {
      listUsers: vi.fn(async ({ page }: { page: number }) => ({ data: { users: page === 1 ? authUsers : [] }, error: null })),
      getUserById: vi.fn(async (id: string) => ({ data: { user: authUsers.find((user) => user.id === id) ?? null }, error: null })),
      updateUserById: vi.fn(async () => ({ data: { user: authUsers[0] }, error: null })),
      deleteUser: vi.fn(async () => ({ data: { user: authUsers[0] }, error: null })),
    },
  };
  const db = {
    auth,
    from(table: string) {
      const captureBatch = (ids: unknown[]) => requestedIdBatches.push({ table, ids });
      if (table === "teacher_profiles") return query(rows([{ user_id: "user-1", full_name: "Cô Mai", school: "THPT Nguyễn Trãi" }]), (value) => updates.push({ table, value }), captureBatch);
      if (table === "organization_members") return query(rows([{ user_id: "user-1", role: "teacher" }]), undefined, captureBatch);
      if (table === "platform_user_roles") return query(rows(platformRoles), undefined, captureBatch);
      if (table === "account_subscriptions") return query(rows([{ user_id: "user-1", plan: "pro", status: "active", starts_at: "2026-08-01T00:00:00.000Z", expires_at: "2027-08-01T00:00:00.000Z" }]), (value) => updates.push({ table, value }), captureBatch);
      if (table === "account_deletion_requests") return query(rows([]), undefined, captureBatch);
      if (accountRelations[table]) return query(accountRelations[table]!.result, undefined, captureBatch, () => deletedTables.push(table));
      throw new Error(`Unexpected table ${table}`);
    },
  };

  return { db: { ...db, ...overrides } as never, auth, updates, requestedIdBatches, deletedTables };
}

describe("admin account service", () => {
  it("releases the Admin mutation lease even when the protected work fails", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: "11111111-1111-4111-8111-111111111111", error: null })
      .mockResolvedValueOnce({ data: true, error: null });

    await expect(withAdminAccountMutationLease({ rpc } as never, "admin-1", async () => {
      throw new Error("work_failed");
    })).rejects.toThrow("work_failed");

    expect(rpc).toHaveBeenNthCalledWith(1, "admin_begin_account_mutation", { p_actor_id: "admin-1" });
    expect(rpc).toHaveBeenNthCalledWith(2, "admin_finish_account_mutation", {
      p_actor_id: "admin-1",
      p_token: "11111111-1111-4111-8111-111111111111",
    });
  });

  it("normalizes and validates the fields needed to create a login account", () => {
    expect(() => parseAdminAccountCreateInput({
      email: "  TEACHER@Example.Test ",
      password: "Passw0rd!",
      plan: "medium",
      role: "content_admin",
    })).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(parseAdminAccountCreateInput({
      email: "reviewer@example.test",
      password: "Passw0rd!",
      plan: "free",
      role: "content_reviewer",
    }).role).toBe("content_reviewer");

    expect(() => parseAdminAccountCreateInput({ email: "not-an-email", password: "short", plan: "pro", role: "teacher" })).toThrowError(expect.objectContaining({ code: "invalid_input" }));

    const base = { email: "a@example.test", password: "Passw0rd!", plan: "pro", role: "teacher" };
    expect(parseAdminAccountCreateInput(base).months).toBe(1);
    expect(parseAdminAccountCreateInput({ ...base, months: 3 }).months).toBe(3);
    for (const months of [0, 2, 24, "3", 1.5]) {
      expect(() => parseAdminAccountCreateInput({ ...base, months })).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    }
  });

  it("creates a confirmed Auth user and persists workspace, profile, role, and subscription", async () => {
    workspaceMocks.ensureUserWorkspaceWith.mockResolvedValue({ organizationId: "org-new", needsProfileSetup: false });
    const createdAt = "2026-09-01T00:00:00.000Z";
    const user = { id: "user-new", email: "new.teacher@example.test", created_at: createdAt, last_sign_in_at: null, email_confirmed_at: createdAt, banned_until: null };
    const auth = {
      admin: {
        createUser: vi.fn(async () => ({ data: { user }, error: null })),
        deleteUser: vi.fn(async () => ({ data: { user }, error: null })),
        getUserById: vi.fn(async () => ({ data: { user }, error: null })),
      },
    };
    const updates: Array<{ table: string; value: unknown }> = [];
    const inserts: Array<{ table: string; value: unknown }> = [];
    const rowsByTable: Record<string, unknown> = {
      teacher_profiles: { user_id: user.id, full_name: "new.teacher", school: null },
      platform_user_roles: [{ user_id: user.id, role: "content_reviewer" }],
      account_subscriptions: { user_id: user.id, plan: "pro", status: "active", expires_at: "2026-10-01T00:00:00.000Z" },
    };
    const db = {
      auth,
      from(table: string) {
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: async () => ({ data: rowsByTable[table] ?? [], error: null }),
          maybeSingle: async () => ({ data: rowsByTable[table] ?? null, error: null }),
          upsert: async (value: unknown) => { updates.push({ table, value }); return { data: null, error: null }; },
          insert: async (value: unknown) => { inserts.push({ table, value }); return { data: null, error: null }; },
        };
        return chain;
      },
    };

    const result = await createAdminAccount(db as never, "admin-1", {
      email: "new.teacher@example.test",
      password: "Passw0rd!",
      plan: "pro",
      role: "content_reviewer",
      months: 3,
    });

    expect(auth.admin.createUser).toHaveBeenCalledWith(expect.objectContaining({
      email: "new.teacher@example.test",
      password: "Passw0rd!",
      email_confirm: true,
    }));
    expect(workspaceMocks.ensureUserWorkspaceWith).toHaveBeenCalledWith(db, user.id);
    expect(updates).toContainEqual({ table: "teacher_profiles", value: expect.objectContaining({ user_id: user.id, onboarding_required: false }) });
    expect(inserts).toContainEqual({ table: "platform_user_roles", value: { user_id: user.id, role: "content_reviewer" } });
    expect(updates).toContainEqual({ table: "account_subscriptions", value: expect.objectContaining({ user_id: user.id, plan: "pro", status: "active", updated_by: "admin-1" }) });
    const subscription = updates.find((entry) => entry.table === "account_subscriptions")?.value as { starts_at: string; expires_at: string };
    const expected = new Date(subscription.starts_at);
    expected.setUTCMonth(expected.getUTCMonth() + 3);
    expect(subscription.expires_at).toBe(expected.toISOString());
    expect(result).toMatchObject({ id: user.id, email: user.email, role: "Kiểm duyệt viên", plan: "pro" });
  });

  it("reports a lapsed subscription as expired even while the stored row still says active", async () => {
    const { db } = serviceDb({
      from(table: string) {
        if (table === "account_subscriptions") {
          return query(rows([{ user_id: "user-1", plan: "lite", status: "active", starts_at: "2024-01-01T00:00:00.000Z", expires_at: "2025-01-01T00:00:00.000Z" }]));
        }
        return query(rows([]));
      },
    });

    const accounts = await listAdminAccounts(db);

    expect(accounts.find((account) => account.id === "user-1")).toMatchObject({
      plan: "lite",
      subscriptionStatus: "expired",
      expiresAt: "2025-01-01T00:00:00.000Z",
    });
  });

  it("lists every Auth user and enriches identity rows while preserving missing-profile defaults", async () => {
    const { db } = serviceDb();

    await expect(listAdminAccounts(db)).resolves.toEqual([
      {
        id: "user-1",
        email: "teacher@example.test",
        fullName: "Cô Mai",
        school: "THPT Nguyễn Trãi",
        role: "Quản trị viên cao nhất",
        plan: "pro",
        subscriptionStatus: "active",
        expiresAt: "2027-08-01T00:00:00.000Z",
        accountStatus: "active",
        createdAt: "2026-08-01T00:00:00.000Z",
        lastSignInAt: "2026-08-27T08:00:00.000Z",
        deletionRequestedAt: null,
        purgeAfter: null,
      },
      {
        id: "user-2",
        email: "locked@example.test",
        fullName: "",
        school: null,
        role: "Giáo viên",
        plan: "free",
        subscriptionStatus: "active",
        expiresAt: null,
        accountStatus: "locked",
        createdAt: "2026-08-02T00:00:00.000Z",
        lastSignInAt: null,
        deletionRequestedAt: null,
        purgeAfter: null,
      },
    ]);
  });

  it("classifies dual platform roles deterministically with Admin taking precedence", async () => {
    const first = serviceDb({}, [
      { user_id: "user-1", role: "content_admin" },
      { user_id: "user-1", role: "content_reviewer" },
    ]);
    const second = serviceDb({}, [
      { user_id: "user-1", role: "content_reviewer" },
      { user_id: "user-1", role: "content_admin" },
    ]);

    await expect(listAdminAccounts(first.db)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ id: "user-1", role: "Quản trị viên cao nhất" })]));
    await expect(listAdminAccounts(second.db)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ id: "user-1", role: "Quản trị viên cao nhất" })]));
  });

  it("splits enrichment IDs into bounded batches after Auth pagination", async () => {
    const { db, auth, requestedIdBatches } = serviceDb();
    const users: TestAuthUser[] = Array.from({ length: 101 }, (_, index) => ({
      id: `user-${index + 1}`,
      email: `teacher-${index + 1}@example.test`,
      created_at: "2026-08-01T00:00:00.000Z",
      last_sign_in_at: null,
      email_confirmed_at: "2026-08-01T00:00:00.000Z",
      banned_until: null,
    }));
    auth.admin.listUsers.mockImplementation(async ({ page }: { page: number }) => ({
      data: { users: page === 1 ? users.slice(0, 100) : page === 2 ? users.slice(100) : [] },
      error: null,
    }));

    const accounts = await listAdminAccounts(db);

    expect(accounts).toHaveLength(101);
    expect(auth.admin.listUsers).toHaveBeenNthCalledWith(1, { page: 1, perPage: 100 });
    expect(auth.admin.listUsers).toHaveBeenNthCalledWith(2, { page: 2, perPage: 100 });
    expect(requestedIdBatches.filter(({ table }) => table === "teacher_profiles").map(({ ids }) => ids)).toEqual([
      users.slice(0, 100).map(({ id }) => id),
      ["user-101"],
    ]);
    expect(requestedIdBatches.filter(({ table }) => table === "account_subscriptions").map(({ ids }) => ids)).toEqual([
      users.slice(0, 100).map(({ id }) => id),
      ["user-101"],
    ]);
  });

  it("rejects a plan outside the entitlement allowlist before changing an account", async () => {
    const { db } = serviceDb();

    await expect(updateAdminAccount(db, "admin-1", "user-1", { plan: "enterprise" as never })).rejects.toMatchObject({
      code: "invalid_input",
    } satisfies Partial<AdminAccountServiceError>);
  });

  it("promotes and demotes another account through the platform role table", async () => {
    const user = {
      id: "user-1",
      email: "teacher@example.test",
      created_at: "2026-08-01T00:00:00.000Z",
      last_sign_in_at: null,
      email_confirmed_at: "2026-08-01T00:00:00.000Z",
      banned_until: null,
    };
    let selectedRole: "teacher" | "content_reviewer" = "teacher";
    const roleWrites: unknown[] = [];
    const db = {
      auth: { admin: { getUserById: vi.fn(async () => ({ data: { user }, error: null })) } },
      rpc: vi.fn(async (_name: string, value: { p_role: typeof selectedRole }) => {
        selectedRole = value.p_role;
        roleWrites.push(value);
        return { data: selectedRole, error: null };
      }),
      from(table: string) {
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          maybeSingle: async () => {
            if (table === "teacher_profiles") return { data: { full_name: "Cô Mai", school: null }, error: null };
            if (table === "account_subscriptions") return { data: { plan: "free", status: "active", expires_at: null }, error: null };
            if (table === "account_deletion_requests") return { data: null, error: null };
            throw new Error(`Unexpected table ${table}`);
          },
          then: (resolve: (value: Result) => unknown) => {
            const data = table === "platform_user_roles" && selectedRole !== "teacher"
              ? [{ user_id: user.id, role: selectedRole }]
              : [];
            return Promise.resolve(rows(data)).then(resolve);
          },
        };
        return chain;
      },
    };

    await expect(updateAdminAccount(db as never, "admin-2", user.id, { role: "content_reviewer" })).resolves.toMatchObject({ role: "Kiểm duyệt viên" });
    await expect(updateAdminAccount(db as never, "admin-2", user.id, { role: "teacher" })).resolves.toMatchObject({ role: "Giáo viên" });
    expect(roleWrites).toEqual([
      { p_actor_id: "admin-2", p_target_user_id: user.id, p_role: "content_reviewer" },
      { p_actor_id: "admin-2", p_target_user_id: user.id, p_role: "teacher" },
    ]);
  });

  it("rejects an invalid role and preserves the primary administrator role", async () => {
    const { db } = serviceDb({
      rpc: vi.fn(async () => ({ data: null, error: { message: "admin_primary_admin_protected" } })),
    });

    await expect(updateAdminAccount(db, "admin-1", "user-1", { role: "owner" as never })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(updateAdminAccount(db, "admin-1", "user-1", { role: "content_admin" as never })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(updateAdminAccount(db, "admin-2", "user-1", { role: "teacher", fullName: "Cô Mai mới" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(updateAdminAccount(db, "user-1", "user-1", { role: "teacher" })).rejects.toMatchObject({ code: "self_role_change" });
  });

  it("rejects a role mutation when the database recheck finds a stale Admin actor", async () => {
    const { db } = serviceDb({
      rpc: vi.fn(async () => ({ data: null, error: { message: "admin_role_actor_forbidden" } })),
    });

    await expect(updateAdminAccount(db, "admin-2", "user-1", { role: "teacher" })).rejects.toMatchObject({
      code: "role_change_forbidden",
    });
  });

  it("refuses to lock the primary administrator account", async () => {
    const { db, auth } = serviceDb();

    await expect(updateAdminAccount(db, "user-1", "user-1", {
      accountStatus: "locked",
    })).rejects.toMatchObject({ code: "primary_admin_protected" });
    expect(auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it("updates only supported profile, entitlement, and lock fields", async () => {
    const { db, auth, updates } = serviceDb({}, []);

    await updateAdminAccount(db, "admin-1", "user-1", {
      fullName: "Cô Mai mới",
      school: "THPT Lê Quý Đôn",
      plan: "medium",
      subscriptionStatus: "paused",
      expiresAt: "2027-12-31T00:00:00.000Z",
      accountStatus: "locked",
    });

    expect(updates).toContainEqual({ table: "teacher_profiles", value: { user_id: "user-1", full_name: "Cô Mai mới", school: "THPT Lê Quý Đôn" } });
    expect(updates).toContainEqual({
      table: "account_subscriptions",
      value: {
        user_id: "user-1",
        plan: "medium",
        status: "paused",
        // The fixture row reads as free, so upgrading starts the plan now.
        starts_at: expect.any(String),
        expires_at: "2027-12-31T00:00:00.000Z",
        updated_by: "admin-1",
      },
    });
    expect(auth.admin.updateUserById).toHaveBeenCalledWith("user-1", { ban_duration: "876000h" });
  });

  it("reads the plan dates the app enforces from subscriptions when the legacy projection drifted", async () => {
    const selectedBillingColumns: string[] = [];
    // Production shape of demo@example.test: the projection kept an empty expiry
    // while the canonical row really runs 30/08 → 30/09.
    const { db } = serviceDb({
      from(table: string) {
        if (table === "account_subscriptions") return query(rows({ user_id: "user-1", plan: "pro", status: "active", starts_at: "2026-08-30T14:26:30.657Z", expires_at: null }));
        if (table === "subscriptions") {
          const chain = query(rows([
            { status: "EXPIRED", billing_cycle: "MONTHLY", current_period_start: "2026-06-01T00:00:00Z", current_period_end: "2026-07-01T00:00:00Z", activation_source: "PAYMENT", billing_plans: { key: "LITE" } },
            { status: "ACTIVE", billing_cycle: "MONTHLY", current_period_start: "2026-08-30T14:26:30.657Z", current_period_end: "2099-09-30T14:26:30.657Z", activation_source: "MANUAL", billing_plans: { key: "PRO" } },
          ]));
          return { ...chain, select: (columns: string) => { selectedBillingColumns.push(columns); return chain; } };
        }
        if (table === "teacher_profiles") return query(rows({ user_id: "user-1", full_name: "Nam Khánh", school: null }));
        if (table === "platform_user_roles") return query(rows([]));
        if (table === "account_deletion_requests") return query(rows(null));
        throw new Error(`Unexpected table ${table}`);
      },
    });

    await expect(getAdminAccountForActor(db, "user-1")).resolves.toMatchObject({
      plan: "pro",
      subscriptionStatus: "active",
      startsAt: "2026-08-30T14:26:30.657Z",
      expiresAt: "2099-09-30T14:26:30.657Z",
      billingCycle: "MONTHLY",
      activationSource: "MANUAL",
    });
    // Production PostgREST rejects an unqualified embed: subscriptions has two
    // foreign keys to billing_plans (plan_id, scheduled_plan_id).
    expect(selectedBillingColumns).toEqual([expect.stringContaining("billing_plans!subscriptions_plan_id_fkey(key)")]);
  });

  it("writes activation and an explicit expiry so both subscription tables agree", async () => {
    const base = serviceDb({}, []);
    const updates = base.updates;
    const db = {
      ...(base.db as object),
      from(table: string) {
        if (table === "account_subscriptions") {
          return query(rows({ user_id: "user-1", plan: "pro", status: "active", starts_at: "2026-08-01T00:00:00.000Z", expires_at: "2026-10-01T00:00:00.000Z" }), (value) => updates.push({ table, value }));
        }
        return (base.db as { from: (name: string) => unknown }).from(table);
      },
    } as never;

    await updateAdminAccount(db, "admin-1", "user-1", {
      startsAt: "2026-09-12T17:00:00.000Z",
      expiresAt: "2026-12-13T16:59:59.000Z",
    });
    expect(updates).toContainEqual({
      table: "account_subscriptions",
      value: expect.objectContaining({ plan: "pro", status: "active", starts_at: "2026-09-12T17:00:00.000Z", expires_at: "2026-12-13T16:59:59.000Z" }),
    });

    updates.length = 0;
    await updateAdminAccount(db, "admin-1", "user-1", { expiresAt: null });
    // A paid plan never stores an empty expiry: the billing trigger would
    // silently turn it into "start + 1 month" on the canonical row only.
    expect(updates).toContainEqual({
      table: "account_subscriptions",
      value: expect.objectContaining({ starts_at: "2026-08-01T00:00:00.000Z", expires_at: "2026-09-01T00:00:00.000Z" }),
    });

    await expect(updateAdminAccount(db, "admin-1", "user-1", { startsAt: "2028-01-01T00:00:00.000Z" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(() => parseAdminAccountPatch({ startsAt: null })).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(parseAdminAccountPatch({ startsAt: "2026-09-12T17:00:00.000Z" })).toEqual({ startsAt: "2026-09-12T17:00:00.000Z" });
  });

  it("updates one account without paginating every Auth user", async () => {
    const user = {
      id: "user-1",
      email: "teacher@example.test",
      created_at: "2026-08-01T00:00:00.000Z",
      last_sign_in_at: "2026-08-27T08:00:00.000Z",
      email_confirmed_at: "2026-08-01T00:00:00.000Z",
      banned_until: null,
    };
    let subscriptionPlan = "lite";
    const listUsers = vi.fn(async () => {
      throw new Error("update must not paginate all Auth users");
    });
    const getUserById = vi.fn(async () => ({ data: { user }, error: null }));
    const updates: unknown[] = [];
    const db = {
      auth: { admin: { listUsers, getUserById, updateUserById: vi.fn(async () => ({ data: { user }, error: null })) } },
      from(table: string) {
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: async () => ({ data: table === "platform_user_roles" ? [] : null, error: null }),
          maybeSingle: async () => {
            if (table === "teacher_profiles") return { data: { full_name: "Cô Mai", school: null }, error: null };
            if (table === "platform_user_roles") return { data: null, error: null };
            if (table === "account_subscriptions") return { data: { plan: subscriptionPlan, status: "active", expires_at: null, starts_at: "2026-08-01T00:00:00.000Z" }, error: null };
            if (table === "account_deletion_requests") return { data: null, error: null };
            throw new Error(`Unexpected table ${table}`);
          },
          upsert: async (value: { plan?: string }) => {
            updates.push({ table, value });
            if (table === "account_subscriptions" && value.plan) subscriptionPlan = value.plan;
            return { data: null, error: null };
          },
        };
        return chain;
      },
    };

    await expect(updateAdminAccount(db as never, "admin-1", "user-1", { plan: "pro" })).resolves.toMatchObject({ id: "user-1", plan: "pro" });
    expect(getUserById).toHaveBeenCalledWith("user-1");
    expect(listUsers).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
  });

  it("clears the rows that exist only for the account before deleting it", async () => {
    const { db, auth, deletedTables } = serviceDb();

    await expect(deleteAdminAccount(db, "admin-1", "user-1")).resolves.toBeUndefined();

    expect(deletedTables).toEqual(expect.arrayContaining(["subscriptions", "billing_orders", "promo_redemptions", "quota_events", "ai_usage_events", "generation_runs"]));
    expect(deletedTables).not.toContain("lesson_plans");
    expect(deletedTables).not.toContain("worksheets");
    expect(auth.admin.deleteUser).toHaveBeenCalledWith("user-1");
  });

  it("names the teaching content that still blocks a delete", async () => {
    const { db, auth } = serviceDb({}, undefined, {
      lesson_plans: { result: { data: [], error: null, count: 3 } },
      homeroom_classes: { result: { data: [], error: null, count: 1 } },
    });
    auth.admin.deleteUser.mockResolvedValueOnce({
      data: { user: null },
      error: { name: "AuthApiError", message: "Database error deleting user", status: 500, code: "unexpected_failure" },
    } as never);

    await expect(deleteAdminAccount(db, "admin-1", "user-1")).rejects.toMatchObject({
      code: "dependency_conflict",
      detail: "3 giáo án, 1 lớp chủ nhiệm",
    });
  });

  it("reports GoTrue's opaque delete failure as a dependency conflict", async () => {
    const { db, auth } = serviceDb();
    // Exactly what production surfaces when auth.users is still referenced:
    // supabase-js cannot parse GoTrue's 500 body, so the message is empty and
    // the SQLSTATE 23503 stays inside the auth container's own log.
    auth.admin.deleteUser.mockResolvedValueOnce({
      data: { user: null },
      error: { name: "AuthRetryableFetchError", message: "", status: 500, code: undefined, __isAuthError: true },
    } as never);

    await expect(deleteAdminAccount(db, "admin-1", "user-1")).rejects.toMatchObject({ code: "dependency_conflict" });
  });

  it("still recognises a delete failure that does carry the Postgres wording", async () => {
    const { db, auth } = serviceDb();
    auth.admin.deleteUser.mockResolvedValueOnce({
      data: { user: null },
      error: { name: "AuthApiError", message: "Database error deleting user", status: 500, code: "unexpected_failure" },
    } as never);

    await expect(deleteAdminAccount(db, "admin-1", "user-1")).rejects.toMatchObject({ code: "dependency_conflict" });
  });

  it("does not disguise an unrelated auth failure as a dependency conflict", async () => {
    const { db, auth } = serviceDb();
    auth.admin.deleteUser.mockResolvedValueOnce({
      data: { user: null },
      error: { name: "AuthApiError", message: "not authorized", status: 403, code: "not_admin" },
    } as never);

    await expect(deleteAdminAccount(db, "admin-1", "user-1")).rejects.toMatchObject({ message: "not authorized" });
  });

  it("rejects deleting the current admin account", async () => {
    const { db, auth } = serviceDb();

    await expect(deleteAdminAccount(db, "admin-1", "admin-1")).rejects.toMatchObject({ code: "self_delete" });
    expect(auth.admin.deleteUser).not.toHaveBeenCalled();
  });
});
