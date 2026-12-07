import fs from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  fixtureMetadataPath: `/tmp/soanday-e2e-fixture-${process.pid}.json`,
  storageStatePath: `/tmp/soanday-e2e-storage-${process.pid}.json`,
}));

vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("../e2e/constants.js", () => ({
  FIXTURE_METADATA_PATH: mocks.fixtureMetadataPath,
  STORAGE_STATE_PATH: mocks.storageStatePath,
}));

import { cleanupLocalFixture, writeFixtureMetadata } from "../e2e/local-fixture.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_A = "22222222-2222-4222-8222-222222222222";
const ORG_B = "33333333-3333-4333-8333-333333333333";
const SUB_A = "44444444-4444-4444-8444-444444444444";
const SUB_B = "55555555-5555-4555-8555-555555555555";
const ORDER_A = "66666666-6666-4666-8666-666666666666";
const PERIOD_A = "77777777-7777-4777-8777-777777777777";
const BUCKET_A = "88888888-8888-4888-8888-888888888888";
const EVENT_A = "99999999-9999-4999-8999-999999999999";

type Operation = { action: "delete" | "select"; table: string; filters: Array<[string, string]> };

class LocalBillingDatabase {
  readonly organizations = new Set<string>();
  readonly subscriptions = new Map<string, string>();
  readonly billingOrders = new Map<string, string>();
  readonly subscriptionPeriods = new Map<string, string>();
  readonly quotaBuckets = new Map<string, string>();
  readonly quotaEvents = new Map<string, string>();
  readonly referralRewards = new Set<string>();
  readonly promoRedemptions = new Set<string>();
  readonly failingSubscriptions = new Set<string>();
  readonly retainedOrganizations = new Set<string>();
  readonly operations: Operation[] = [];
  userExists = true;

  readonly client: {
    from: (table: string) => { select: (columns: string) => LocalQuery; delete: () => LocalQuery };
    auth: { admin: { deleteUser: (id: string) => Promise<unknown>; getUserById: (id: string) => Promise<unknown> } };
  };

  constructor() {
    this.client = {
      from: (table: string) => ({
        select: (_columns: string) => new LocalQuery(this, table, "select"),
        delete: () => new LocalQuery(this, table, "delete"),
      }),
      auth: {
        admin: {
          deleteUser: async (id: string) => {
            if (id !== USER_ID) return { data: null, error: { message: "wrong user" } };
            if (this.organizations.size > 0 || this.subscriptions.size > 0 || this.billingOrders.size > 0) {
              return { data: null, error: { message: "user is still referenced" } };
            }
            this.userExists = false;
            return { data: {}, error: null };
          },
          getUserById: async (id: string) => (
            id === USER_ID && this.userExists
              ? { data: { user: { id } }, error: null }
              : { data: { user: null }, error: { message: "not found", status: 404 } }
          ),
        },
      },
    };
  }

  rows(table: string, filters: Array<[string, string]>): Array<{ id: string }> {
    const value = (column: string) => filters.find(([name]) => name === column)?.[1];
    if (table === "organizations") {
      const id = value("id");
      return id && this.organizations.has(id) ? [{ id }] : [];
    }
    if (table === "subscriptions") {
      return [...this.subscriptions]
        .filter(([id, organizationId]) => (!value("id") || value("id") === id) && (!value("team_id") || value("team_id") === organizationId))
        .map(([id]) => ({ id }));
    }
    if (table === "billing_orders") {
      return [...this.billingOrders]
        .filter(([id, organizationId]) => (!value("id") || value("id") === id) && (!value("team_id") || value("team_id") === organizationId))
        .map(([id]) => ({ id }));
    }
    if (table === "subscription_periods") {
      return [...this.subscriptionPeriods]
        .filter(([id, subscriptionId]) => (!value("id") || value("id") === id) && (!value("subscription_id") || value("subscription_id") === subscriptionId))
        .map(([id]) => ({ id }));
    }
    if (table === "quota_buckets") {
      return [...this.quotaBuckets]
        .filter(([id, periodId]) => (!value("id") || value("id") === id) && (!value("subscription_period_id") || value("subscription_period_id") === periodId))
        .map(([id]) => ({ id }));
    }
    if (table === "quota_events") {
      return [...this.quotaEvents]
        .filter(([id, subscriptionId]) => (!value("id") || value("id") === id) && (!value("subscription_id") || value("subscription_id") === subscriptionId))
        .map(([id]) => ({ id }));
    }
    return [];
  }

  delete(table: string, filters: Array<[string, string]>): { data: null; error: { message: string } | null } {
    const value = (column: string) => filters.find(([name]) => name === column)?.[1];
    const id = value("id");
    if (table === "subscriptions" && id) {
      if (this.failingSubscriptions.has(id)) return { data: null, error: { message: "forced subscription delete failure" } };
      if (this.subscriptions.get(id) === value("team_id")) {
        this.subscriptions.delete(id);
        const periodIds = [...this.subscriptionPeriods].filter(([, subscriptionId]) => subscriptionId === id).map(([periodId]) => periodId);
        for (const periodId of periodIds) {
          this.subscriptionPeriods.delete(periodId);
          for (const [bucketId, bucketPeriodId] of this.quotaBuckets) if (bucketPeriodId === periodId) this.quotaBuckets.delete(bucketId);
        }
        for (const [eventId, subscriptionId] of this.quotaEvents) if (subscriptionId === id) this.quotaEvents.delete(eventId);
      }
      return { data: null, error: null };
    }
    if (table === "billing_referral_rewards") {
      const orderId = value("billing_order_id");
      if (orderId) this.referralRewards.delete(orderId);
      return { data: null, error: null };
    }
    if (table === "promo_redemptions") {
      const orderId = value("billing_order_id");
      if (orderId) this.promoRedemptions.delete(orderId);
      return { data: null, error: null };
    }
    if (table === "billing_orders" && id) {
      if (this.referralRewards.has(id) || this.promoRedemptions.has(id)) {
        return { data: null, error: { message: "billing order is still referenced" } };
      }
      if (this.billingOrders.get(id) === value("team_id")) this.billingOrders.delete(id);
      return { data: null, error: null };
    }
    if (table === "organizations" && id) {
      if ([...this.subscriptions.values()].includes(id) || [...this.billingOrders.values()].includes(id)) {
        return { data: null, error: { message: "organization is still referenced" } };
      }
      if (!this.retainedOrganizations.has(id)) this.organizations.delete(id);
      return { data: null, error: null };
    }
    return { data: null, error: null };
  }
}

class LocalQuery implements PromiseLike<{ data: Array<{ id: string }> | null; error: { message: string } | null }> {
  private readonly filters: Array<[string, string]> = [];

  constructor(
    private readonly db: LocalBillingDatabase,
    private readonly table: string,
    private readonly action: "delete" | "select",
  ) {}

  eq(column: string, value: string): this {
    this.filters.push([column, value]);
    return this;
  }

  async maybeSingle(): Promise<{ data: { id: string } | null; error: null }> {
    const rows = this.db.rows(this.table, this.filters);
    this.db.operations.push({ action: "select", table: this.table, filters: [...this.filters] });
    return { data: rows[0] ?? null, error: null };
  }

  then<TResult1 = { data: Array<{ id: string }> | null; error: { message: string } | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: Array<{ id: string }> | null; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    this.db.operations.push({ action: this.action, table: this.table, filters: [...this.filters] });
    const result = this.action === "select"
      ? { data: this.db.rows(this.table, this.filters), error: null }
      : this.db.delete(this.table, this.filters);
    return Promise.resolve(result).then(onfulfilled, onrejected);
  }
}

function seedMetadata(organizationIds: string[]): void {
  writeFixtureMetadata({ userId: USER_ID, organizationIds });
  fs.writeFileSync(mocks.storageStatePath, "{}\n", { mode: 0o600 });
}

afterEach(() => {
  mocks.createClient.mockReset();
  fs.rmSync(mocks.fixtureMetadataPath, { force: true });
  fs.rmSync(mocks.storageStatePath, { force: true });
});

describe("local authenticated E2E fixture cleanup", () => {
  it("removes exact subscription and RESTRICT billing rows before the organization and user", async () => {
    const db = new LocalBillingDatabase();
    db.organizations.add(ORG_A);
    db.subscriptions.set(SUB_A, ORG_A);
    db.subscriptionPeriods.set(PERIOD_A, SUB_A);
    db.quotaBuckets.set(BUCKET_A, PERIOD_A);
    db.quotaEvents.set(EVENT_A, SUB_A);
    db.billingOrders.set(ORDER_A, ORG_A);
    db.referralRewards.add(ORDER_A);
    db.promoRedemptions.add(ORDER_A);
    mocks.createClient.mockReturnValue(db.client);
    seedMetadata([ORG_A]);

    await cleanupLocalFixture({
      supabaseUrl: "http://127.0.0.1:54321",
      serviceRoleKey: "local-only-test-key",
    });

    expect([...db.subscriptions]).toEqual([]);
    expect([...db.subscriptionPeriods]).toEqual([]);
    expect([...db.quotaBuckets]).toEqual([]);
    expect([...db.quotaEvents]).toEqual([]);
    expect([...db.billingOrders]).toEqual([]);
    expect([...db.organizations]).toEqual([]);
    expect(db.userExists).toBe(false);
    expect(fs.existsSync(mocks.fixtureMetadataPath)).toBe(false);
    expect(fs.existsSync(mocks.storageStatePath)).toBe(false);
    const deletionOrder = db.operations.filter(({ action }) => action === "delete").map(({ table }) => table);
    expect(deletionOrder).toEqual([
      "subscriptions",
      "billing_referral_rewards",
      "promo_redemptions",
      "billing_orders",
      "organizations",
    ]);
  });

  it("aggregates an exact subscription failure, cleans later organizations, and retains recovery metadata", async () => {
    const db = new LocalBillingDatabase();
    db.organizations.add(ORG_A);
    db.organizations.add(ORG_B);
    db.subscriptions.set(SUB_A, ORG_A);
    db.subscriptions.set(SUB_B, ORG_B);
    db.failingSubscriptions.add(SUB_A);
    mocks.createClient.mockReturnValue(db.client);
    seedMetadata([ORG_A, ORG_B]);

    await expect(cleanupLocalFixture({
      supabaseUrl: "http://127.0.0.1:54321",
      serviceRoleKey: "local-only-test-key",
    })).rejects.toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining(`failed to delete subscription ${SUB_A}`) }),
      ]),
    });

    expect(db.subscriptions.get(SUB_A)).toBe(ORG_A);
    expect(db.organizations.has(ORG_A)).toBe(true);
    expect(db.subscriptions.has(SUB_B)).toBe(false);
    expect(db.organizations.has(ORG_B)).toBe(false);
    expect(db.userExists).toBe(true);
    expect(fs.existsSync(mocks.fixtureMetadataPath)).toBe(true);
    expect(fs.existsSync(mocks.storageStatePath)).toBe(true);
  });

  it("fails verification and retains metadata when an organization delete reports success without removing the row", async () => {
    const db = new LocalBillingDatabase();
    db.organizations.add(ORG_A);
    db.retainedOrganizations.add(ORG_A);
    mocks.createClient.mockReturnValue(db.client);
    seedMetadata([ORG_A]);

    await expect(cleanupLocalFixture({
      supabaseUrl: "http://127.0.0.1:54321",
      serviceRoleKey: "local-only-test-key",
    })).rejects.toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining(`organization ${ORG_A} still exists`) }),
      ]),
    });

    expect(db.organizations.has(ORG_A)).toBe(true);
    expect(db.userExists).toBe(true);
    expect(fs.existsSync(mocks.fixtureMetadataPath)).toBe(true);
    expect(fs.existsSync(mocks.storageStatePath)).toBe(true);
  });
});
