import { createServer } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import * as operatorTarget from "../src/textbooks/operator-target.js";
import { createServiceSupabase } from "../src/supabase.js";
import {
  assertOperatorAuthorization,
  assertRemoteConnectionEndpoint,
  assertRemoteSupabaseEndpoint,
  assertRemoteTargetIdentity,
  connectVerifiedRemotePostgresClient,
  contentFreeOperatorError,
  createVerifiedRemotePostgresPool,
  parseOperatorTargetArgs,
  readRemoteTargetIdentity,
  resolveAndPinRemotePostgresEndpoint,
} from "../src/textbooks/operator-target.js";

const SHA = "a".repeat(64);
const REMOTE_IDENTITY_FLAGS = [
  "--expected-db-host=db.example.com",
  "--expected-db-port=5432",
  "--expected-db-name=app",
  "--expected-db-user=sgk_operator",
  "--expected-db-backend-host=10.0.2.5",
  "--expected-db-backend-port=5432",
  "--expected-db-backend-name=app",
  "--expected-db-backend-user=postgres",
  "--db-tls-mode=verify-full",
] as const;

type LookupRecord = { address: string; family: 4 | 6 };
type ResolveAndPin = (
  origin: string,
  dependencies: {
    lookup: (hostname: string) => Promise<LookupRecord[]>;
    fetch: (input: string | URL | Request, init?: RequestInit & { agent?: unknown }) => Promise<Response>;
  },
) => Promise<{
  addresses: LookupRecord[];
  fetch: typeof globalThis.fetch;
  lookup: (hostname: string, options: unknown, callback: (error: Error | null, address?: string, family?: number) => void) => void;
}>;

function resolveAndPin(): ResolveAndPin {
  const candidate = Reflect.get(operatorTarget, "resolveAndPinRemoteHttpsOrigin");
  expect(candidate, "remote HTTPS DNS validation/pinning boundary must exist").toBeTypeOf("function");
  return candidate as ResolveAndPin;
}

async function expectPinnedLookup(
  lookup: Awaited<ReturnType<ResolveAndPin>>["lookup"],
  hostname: string,
): Promise<{ address?: string; family?: number }> {
  return await new Promise((resolve, reject) => lookup(hostname, {}, (error, address, family) => (
    error ? reject(error) : resolve({ address, family })
  )));
}

describe("SGK operator target boundary", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps local as the default and rejects remote authorization flags locally", () => {
    expect(parseOperatorTargetArgs([])).toEqual({ target: "local" });
    expect(() => parseOperatorTargetArgs(["--operator-authorization=read"]))
      .toThrow("operator_local_target_rejects_remote_authorization");
  });

  it("denies a remote target unless every endpoint and backend identity gate is present", () => {
    const complete = ["--operator-target=remote", "--operator-authorization=read", ...REMOTE_IDENTITY_FLAGS];
    for (let length = 1; length < complete.length; length += 1) {
      expect(() => parseOperatorTargetArgs(complete.slice(0, length))).toThrow();
    }
  });

  it("binds an exact public proxy endpoint separately from authorized private backend metadata", async () => {
    const target = parseOperatorTargetArgs([
      "--operator-target=remote",
      "--operator-authorization=read",
      ...REMOTE_IDENTITY_FLAGS,
    ]);
    if (target.target !== "remote") throw new Error("expected remote target");
    expect(target).toMatchObject({
      target: "remote", authorization: "read", expectedDbHost: "db.example.com",
      expectedDbPort: 5432, expectedDbName: "app", expectedDbUser: "sgk_operator",
      expectedDbBackendHost: "10.0.2.5", expectedDbBackendPort: 5432,
      expectedDbBackendName: "app", expectedDbBackendUser: "postgres",
    });
    expect(assertRemoteConnectionEndpoint(
      "postgresql://sgk_operator:secret@db.example.com:5432/app?sslmode=verify-full",
      target,
    )).toBeUndefined();
    expect(() => assertRemoteTargetIdentity(target, {
      host: "10.0.0.5", port: 5432, database: "app", user: "postgres",
    })).toThrow("operator_remote_db_backend_host_mismatch");
    expect(() => assertRemoteTargetIdentity(target, {
      host: "10.0.2.5", port: 5432, database: "app", user: "wrong",
    })).toThrow("operator_remote_db_backend_user_mismatch");
    expect(assertRemoteTargetIdentity(target, {
      host: "10.0.2.5", port: 5432, database: "app", user: "postgres",
    })).toBeUndefined();

    const pinned = await resolveAndPinRemotePostgresEndpoint(
      "postgresql://sgk_operator:secret@db.example.com:5432/app?sslmode=verify-full",
      target,
      { lookup: async () => [{ address: "8.8.8.8", family: 4 }] },
    );
    expect(pinned.addresses).toEqual([{ address: "8.8.8.8", family: 4 }]);
    expect(pinned.connectionConfig).toMatchObject({
      host: "8.8.8.8", port: 5432, database: "app", user: "sgk_operator",
      ssl: { rejectUnauthorized: true, servername: "db.example.com" },
    });
    expect(pinned.connectionConfig).not.toHaveProperty("connectionString");
  });

  it.each([
    ["public host", "postgresql://sgk_operator:secret@other.example.com:5432/app?sslmode=verify-full",
      "operator_remote_db_host_mismatch"],
    ["database", "postgresql://sgk_operator:secret@db.example.com:5432/other?sslmode=verify-full",
      "operator_remote_db_name_mismatch"],
    ["requested role", "postgresql://wrong:secret@db.example.com:5432/app?sslmode=verify-full",
      "operator_remote_db_user_mismatch"],
    ["TLS downgrade", "postgresql://sgk_operator:secret@db.example.com:5432/app?sslmode=no-verify",
      "operator_remote_db_tls_verification_required"],
  ])("rejects %s spoofing before DNS or database connection", (_label, databaseUrl, reason) => {
    const target = parseOperatorTargetArgs([
      "--operator-target=remote", "--operator-authorization=read", ...REMOTE_IDENTITY_FLAGS,
    ]);
    if (target.target !== "remote") throw new Error("expected remote target");
    expect(() => assertRemoteConnectionEndpoint(databaseUrl, target)).toThrow(reason);
  });

  it("retains an exact direct public endpoint/backend mode without proxy assumptions", async () => {
    const directFlags = [
      "--expected-db-host=8.8.8.8", "--expected-db-port=5432",
      "--expected-db-name=app", "--expected-db-user=sgk_operator",
      "--expected-db-backend-host=8.8.8.8", "--expected-db-backend-port=5432",
      "--expected-db-backend-name=app", "--expected-db-backend-user=sgk_operator",
      "--db-tls-mode=verify-full",
    ];
    const target = parseOperatorTargetArgs([
      "--operator-target=remote", "--operator-authorization=read", ...directFlags,
    ]);
    if (target.target !== "remote") throw new Error("expected remote target");
    const pinned = await resolveAndPinRemotePostgresEndpoint(
      "postgresql://sgk_operator:secret@8.8.8.8:5432/app?sslmode=verify-full",
      target,
      { lookup: async () => [{ address: "8.8.8.8", family: 4 }] },
    );
    expect(pinned.connectionConfig).toMatchObject({ host: "8.8.8.8",
      ssl: { rejectUnauthorized: true } });
    expect(pinned.connectionConfig.ssl).not.toHaveProperty("servername");
    expect(assertRemoteTargetIdentity(target, {
      host: "8.8.8.8", port: 5432, database: "app", user: "sgk_operator",
    })).toBeUndefined();
  });

  it("rejects a PostgreSQL endpoint whose pinned DNS set includes a private answer", async () => {
    const target = parseOperatorTargetArgs([
      "--operator-target=remote", "--operator-authorization=read", ...REMOTE_IDENTITY_FLAGS,
    ]);
    if (target.target !== "remote") throw new Error("expected remote target");
    await expect(resolveAndPinRemotePostgresEndpoint(
      "postgresql://sgk_operator:secret@db.example.com:5432/app?sslmode=verify-full",
      target,
      { lookup: async () => [
        { address: "8.8.8.8", family: 4 },
        { address: "10.0.2.5", family: 4 },
      ] },
    )).rejects.toThrow("operator_remote_dns_address_forbidden");
  });

  it("reads the database host without PostgreSQL inet CIDR notation", async () => {
    let statement = "";
    const identity = await readRemoteTargetIdentity({
      query: async <T>(sql: string) => {
        statement = sql;
        return {
          rows: [{ host: "10.0.2.5", port: 5432, database: "postgres", user: "supabase_admin" } as T],
        };
      },
    });

    expect(statement).toContain("host(inet_server_addr()) as host");
    expect(statement).not.toContain("inet_server_addr()::text");
    expect(identity).toEqual({
      host: "10.0.2.5",
      port: 5432,
      database: "postgres",
      user: "supabase_admin",
    });
  });

  it("rejects a later routed client before any non-identity query", async () => {
    const target = parseOperatorTargetArgs([
      "--operator-target=remote", "--operator-authorization=apply", ...REMOTE_IDENTITY_FLAGS,
    ]);
    if (target.target !== "remote") throw new Error("expected remote target");
    const nonIdentityQueries: string[] = [];
    const makeSession = (host: string) => ({
      connect: async () => undefined,
      end: async () => undefined,
      release: () => undefined,
      on: () => undefined,
      query: async <T>(statement: string) => {
        if (!statement.includes("inet_server_addr")) nonIdentityQueries.push(statement);
        return { rows: [{ host, port: 5432, database: "app", user: "postgres" } as T] };
      },
    });
    const sessions = [makeSession("10.0.2.5"), makeSession("10.0.9.9")];
    const pool = createVerifiedRemotePostgresPool({ host: "8.8.8.8" }, target, {
      createPool: () => ({
        connect: async () => sessions.shift()!,
        end: async () => undefined,
      }),
    });

    const first = await pool.connect();
    first.release();
    await expect(pool.connect()).rejects.toThrow("operator_remote_db_backend_host_mismatch");
    expect(nonIdentityQueries).toEqual([]);
  });

  it("closes a mismatched standalone session before exposing it", async () => {
    const target = parseOperatorTargetArgs([
      "--operator-target=remote", "--operator-authorization=read", ...REMOTE_IDENTITY_FLAGS,
    ]);
    if (target.target !== "remote") throw new Error("expected remote target");
    let ended = false;
    let nonIdentityQueries = 0;
    await expect(connectVerifiedRemotePostgresClient({ host: "8.8.8.8" }, target, {
      createClient: () => ({
        connect: async () => undefined,
        end: async () => { ended = true; },
        on: () => undefined,
        query: async <T>(statement: string) => {
          if (!statement.includes("inet_server_addr")) nonIdentityQueries += 1;
          return { rows: [{ host: "10.0.9.9", port: 5432, database: "app", user: "postgres" } as T] };
        },
      }),
    })).rejects.toThrow("operator_remote_db_backend_host_mismatch");
    expect(ended).toBe(true);
    expect(nonIdentityQueries).toBe(0);
  });

  it("requires apply authorization plus exact audit and source fingerprints for remote writes", () => {
    const readTarget = parseOperatorTargetArgs([
      "--operator-target=remote", "--operator-authorization=read",
      ...REMOTE_IDENTITY_FLAGS,
    ]);
    expect(() => assertOperatorAuthorization(readTarget, { mutates: true, expectedAuditFingerprint: SHA, expectedSourceFingerprint: SHA }))
      .toThrow("operator_remote_apply_authorization_required");

    const applyTarget = { ...readTarget, authorization: "apply" as const };
    expect(() => assertOperatorAuthorization(applyTarget, { mutates: true }))
      .toThrow("operator_remote_expected_audit_fingerprint_required");
    expect(() => assertOperatorAuthorization(applyTarget, { mutates: true, expectedAuditFingerprint: SHA, sourceScoped: true }))
      .toThrow("operator_remote_expected_source_fingerprint_required");
    expect(assertOperatorAuthorization(applyTarget, {
      mutates: true, sourceScoped: true, expectedAuditFingerprint: SHA, expectedSourceFingerprint: SHA,
    })).toBeUndefined();
  });

  it("rejects localhost, loopback, and tunnel-like remote identities", () => {
    for (const host of ["localhost", "127.0.0.1", "::1", "host.docker.internal", "tunnel.example.com"]) {
      expect(() => parseOperatorTargetArgs([
        "--operator-target=remote", "--operator-authorization=read", `--expected-db-host=${host}`,
        ...REMOTE_IDENTITY_FLAGS.slice(1),
      ])).toThrow("operator_remote_host_forbidden");
    }
  });

  it("requires and exactly matches the approved remote Supabase origin for OCR/visual operators", () => {
    const base = ["--operator-target=remote", "--operator-authorization=read", ...REMOTE_IDENTITY_FLAGS];
    expect(() => parseOperatorTargetArgs(base, { requireSupabase: true }))
      .toThrow("operator_remote_supabase_origin_required");
    const target = parseOperatorTargetArgs([...base, "--expected-supabase-origin=https://api.example.com"], { requireSupabase: true });
    if (target.target !== "remote") throw new Error("expected remote target");
    expect(() => assertRemoteSupabaseEndpoint("https://other.example.com", target))
      .toThrow("operator_remote_supabase_origin_mismatch");
    expect(assertRemoteSupabaseEndpoint("https://api.example.com", target)).toBeUndefined();
  });

  it("rejects localtest.me when DNS resolves to loopback", async () => {
    await expect(resolveAndPin()("https://localtest.me", {
      lookup: async (hostname) => {
        expect(hostname).toBe("localtest.me");
        return [{ address: "::1", family: 6 }, { address: "127.0.0.1", family: 4 }];
      },
      fetch: async () => new Response(null, { status: 204 }),
    })).rejects.toThrow("operator_remote_dns_address_forbidden");
  });

  it.each([
    "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::1", "100::1", "2001::1",
    "2001:db8::1", "2002::1", "3fff::1", "4000::1", "5f00::1", "fc00::1", "fe80::1", "ff02::1",
  ])("rejects non-public IPv6 DNS result %s", async (address) => {
    await expect(resolveAndPin()("https://api.example.com", {
      lookup: async () => [{ address, family: 6 }],
      fetch: async () => new Response(null, { status: 204 }),
    })).rejects.toThrow("operator_remote_dns_address_forbidden");
  });

  it.each([
    "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.1.1", "172.16.0.1",
    "192.0.2.1", "192.168.1.1", "198.18.0.1", "198.51.100.1", "203.0.113.1",
    "224.0.0.1", "240.0.0.1",
  ])("rejects non-public IPv4 DNS result %s", async (address) => {
    await expect(resolveAndPin()("https://api.example.com", {
      lookup: async () => [{ address, family: 4 }],
      fetch: async () => new Response(null, { status: 204 }),
    })).rejects.toThrow("operator_remote_dns_address_forbidden");
  });

  it("rejects a mixed public/private answer set instead of selecting only the public address", async () => {
    await expect(resolveAndPin()("https://api.example.com", {
      lookup: async () => [
        { address: "8.8.8.8", family: 4 },
        { address: "10.20.30.40", family: 4 },
      ],
      fetch: async () => new Response(null, { status: 204 }),
    })).rejects.toThrow("operator_remote_dns_address_forbidden");
  });

  it("pins the Supabase client transport to the one validated answer set across a DNS rebinding attempt", async () => {
    let resolverCalls = 0;
    const transportAddresses: string[] = [];
    const transportRedirectModes: Array<RequestRedirect | undefined> = [];
    const pinned = await resolveAndPin()("https://api.example.com", {
      lookup: async () => {
        resolverCalls += 1;
        return resolverCalls === 1
          ? [{ address: "8.8.8.8", family: 4 }]
          : [{ address: "127.0.0.1", family: 4 }];
      },
      fetch: async (_input, init) => {
        transportRedirectModes.push(init?.redirect);
        const agent = init?.agent as { options?: { lookup?: typeof pinned.lookup } } | undefined;
        if (!agent?.options?.lookup) throw new Error("test_transport_missing_pinned_lookup");
        const resolved = await expectPinnedLookup(agent.options.lookup, "api.example.com");
        transportAddresses.push(resolved.address ?? "");
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      },
    });

    expect(pinned.addresses).toEqual([{ address: "8.8.8.8", family: 4 }]);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://api.example.com");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only-service-role-placeholder");
    const service = createServiceSupabase({ fetch: pinned.fetch });
    const firstDownload = await service.storage.from("textbooks").download("example.pdf");
    const secondDownload = await service.storage.from("textbooks").download("example-2.pdf");
    expect(firstDownload.error).toBeNull();
    expect(secondDownload.error).toBeNull();
    expect(transportAddresses).toEqual(["8.8.8.8", "8.8.8.8"]);
    expect(transportRedirectModes).toEqual(["error", "error"]);
    expect(resolverCalls).toBe(1);
    await expect(pinned.fetch("https://127.0.0.1/storage/v1/object/textbooks/example"))
      .rejects.toThrow("operator_remote_supabase_origin_mismatch");
    await expect(expectPinnedLookup(pinned.lookup, "other.example.com"))
      .rejects.toThrow("operator_remote_dns_hostname_mismatch");
  });

  it.each([
    ["loopback literal", (port: number) => `https://127.0.0.1:${port}/secret`],
    ["same hostname on another port", (port: number) => `https://api.example.com:${port}/secret`],
    ["cross origin", () => "https://other.example.com/secret"],
  ] as const)("rejects %s redirects before a second lookup or target connection", async (_label, locationForPort) => {
    let targetRequests = 0;
    let secondLookups = 0;
    const target = createServer((_request, response) => {
      targetRequests += 1;
      response.writeHead(204).end();
    });
    await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
    try {
      const address = target.address();
      if (!address || typeof address === "string") throw new Error("controlled_redirect_server_address_missing");
      const location = locationForPort(address.port);
      const pinned = await resolveAndPin()("https://api.example.com", {
        lookup: async () => [{ address: "8.8.8.8", family: 4 }],
        fetch: async (_input, init) => {
          if (init?.redirect === "error") {
            throw Object.assign(new Error(`raw redirect location: ${location}`), { type: "no-redirect" });
          }
          secondLookups += 1;
          await globalThis.fetch(`http://127.0.0.1:${address.port}/would-have-followed`);
          return new Response(null, { status: 204 });
        },
      });

      await expect(pinned.fetch("https://api.example.com/storage/v1/object/textbooks/source", {
        redirect: "follow",
      })).rejects.toThrow("operator_remote_redirect_forbidden");
      expect(secondLookups).toBe(0);
      expect(targetRequests).toBe(0);
    } finally {
      await new Promise<void>((resolve, reject) => target.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("rejects a returned 3xx even when an injected transport does not honor redirect error", async () => {
    const pinned = await resolveAndPin()("https://api.example.com", {
      lookup: async () => [{ address: "8.8.8.8", family: 4 }],
      fetch: async () => new Response(null, {
        status: 302,
        headers: { location: "https://127.0.0.1/secret" },
      }),
    });
    await expect(pinned.fetch("https://api.example.com/storage/v1/object/textbooks/source"))
      .rejects.toThrow("operator_remote_redirect_forbidden");
  });

  it("retains stable operator codes but redacts arbitrary database/source error text", () => {
    expect(contentFreeOperatorError(new Error("operator_remote_db_user_mismatch"), "operator_failed"))
      .toBe("operator_remote_db_user_mismatch");
    expect(contentFreeOperatorError(new Error("row contains raw SGK source text"), "operator_failed"))
      .toBe("operator_failed");
  });
});
