import { createHash, X509Certificate } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { constants as fsConstants } from "node:fs";
import { open } from "node:fs/promises";
import { Agent } from "node:https";
import { BlockList, isIP } from "node:net";
import { isAbsolute, resolve } from "node:path";
import type { PeerCertificate } from "node:tls";

import nodeFetch, { type RequestInit as NodeFetchRequestInit } from "node-fetch";
import pg from "pg";

const SHA256 = /^[a-f0-9]{64}$/u;

export type RemoteAddressRecord = { address: string; family: 4 | 6 };
type RemoteAddressLookup = (hostname: string) => Promise<RemoteAddressRecord[]>;
type PinnedTransport = (
  input: string | URL | Request,
  init?: RequestInit & { agent?: unknown },
) => Promise<Response>;
type PinnedLookupCallback = (
  error: Error | null,
  address?: string | RemoteAddressRecord[],
  family?: number,
) => void;
type PostgresTlsConfig = {
  rejectUnauthorized: true;
  servername?: string;
  ca?: string;
  checkServerIdentity?: (hostname: string, certificate: PeerCertificate) => Error | undefined;
};

const NON_PUBLIC_IPV4 = new BlockList();
const NON_PUBLIC_IPV6 = new BlockList();
const PUBLIC_IPV6_UNICAST = new BlockList();
PUBLIC_IPV6_UNICAST.addSubnet("2000::", 3, "ipv6");
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) NON_PUBLIC_IPV4.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::", 96], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64],
  ["2001::", 23], ["2001:2::", 48], ["2001:10::", 28], ["2001:20::", 28],
  ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
  ["5f00::", 16], ["fc00::", 7], ["fec0::", 10], ["fe80::", 10], ["ff00::", 8],
] as const) NON_PUBLIC_IPV6.addSubnet(network, prefix, "ipv6");
NON_PUBLIC_IPV6.addAddress("::1", "ipv6");

export type LocalOperatorTarget = { target: "local" };
export type RemoteOperatorTarget = {
  target: "remote";
  authorization: "read" | "apply";
  expectedDbHost: string;
  expectedDbPort: number;
  expectedDbName: string;
  expectedDbUser: string;
  expectedDbBackendHost: string;
  expectedDbBackendPort: number;
  expectedDbBackendName: string;
  expectedDbBackendUser: string;
  dbTlsMode: "verify-full" | "authoritative-cert-pin";
  dbCertFile?: string;
  expectedDbCertDerSha256?: string;
  expectedDbCertSpkiSha256?: string;
  expectedSupabaseOrigin?: string;
};
export type OperatorTarget = LocalOperatorTarget | RemoteOperatorTarget;

export type RemotePostgresClient = {
  connect(): Promise<void>;
  end(): Promise<void>;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  query<T = unknown>(statement: string, values?: unknown[]): Promise<{ rows: T[] }>;
};
export type RemotePostgresPoolClient = Pick<RemotePostgresClient, "query"> & {
  release(destroy?: boolean): void;
};
export type RemotePostgresPool = {
  connect(): Promise<RemotePostgresPoolClient>;
  end(): Promise<void>;
};

const OPERATOR_FLAGS = new Set([
  "operator-target", "operator-authorization", "expected-db-host", "expected-db-port",
  "expected-db-name", "expected-db-user", "expected-db-backend-host",
  "expected-db-backend-port", "expected-db-backend-name", "expected-db-backend-user",
  "db-tls-mode", "db-cert-file", "expected-db-cert-der-sha256", "expected-db-cert-spki-sha256",
  "expected-supabase-origin",
]);

export function splitOperatorTargetArgs(argv: string[], options: { requireSupabase?: boolean } = {}): {
  target: OperatorTarget; remaining: string[];
} {
  const targetFlags: string[] = [];
  const remaining: string[] = [];
  for (const flag of argv) {
    const name = /^--([a-z0-9-]+)=/u.exec(flag)?.[1];
    (name && OPERATOR_FLAGS.has(name) ? targetFlags : remaining).push(flag);
  }
  return { target: parseOperatorTargetArgs(targetFlags, options), remaining };
}

export function parseOperatorTargetArgs(flags: string[], options: { requireSupabase?: boolean } = {}): OperatorTarget {
  const values = new Map<string, string>();
  for (const flag of flags) {
    const match = /^--([a-z0-9-]+)=(.+)$/u.exec(flag);
    if (!match || !OPERATOR_FLAGS.has(match[1]!) || values.has(match[1]!)) throw new Error("operator_target_arguments_invalid");
    values.set(match[1]!, match[2]!);
  }
  const kind = values.get("operator-target") ?? "local";
  if (kind === "local") {
    if (values.size > (values.has("operator-target") ? 1 : 0)) throw new Error("operator_local_target_rejects_remote_authorization");
    return { target: "local" };
  }
  if (kind !== "remote") throw new Error("operator_target_invalid");
  const authorization = values.get("operator-authorization");
  const expectedDbHost = values.get("expected-db-host");
  const expectedDbPort = parsePort(values.get("expected-db-port"));
  const expectedDbName = values.get("expected-db-name");
  const expectedDbUser = values.get("expected-db-user");
  const expectedDbBackendHost = values.get("expected-db-backend-host");
  const expectedDbBackendPort = parsePort(values.get("expected-db-backend-port"));
  const expectedDbBackendName = values.get("expected-db-backend-name");
  const expectedDbBackendUser = values.get("expected-db-backend-user");
  const dbTlsMode = values.get("db-tls-mode");
  const dbCertFile = values.get("db-cert-file");
  const expectedDbCertDerSha256 = values.get("expected-db-cert-der-sha256");
  const expectedDbCertSpkiSha256 = values.get("expected-db-cert-spki-sha256");
  if ((authorization !== "read" && authorization !== "apply") || !expectedDbHost || expectedDbPort === null
    || !safeIdentity(expectedDbName) || !safeIdentity(expectedDbUser)
    || !safeIdentity(expectedDbBackendHost) || expectedDbBackendPort === null
    || !safeIdentity(expectedDbBackendName) || !safeIdentity(expectedDbBackendUser)) {
    throw new Error("operator_remote_identity_and_authorization_required");
  }
  if (dbTlsMode !== "verify-full" && dbTlsMode !== "authoritative-cert-pin") {
    throw new Error("operator_remote_tls_authority_required");
  }
  const hasAnyPinAuthority = [dbCertFile, expectedDbCertDerSha256, expectedDbCertSpkiSha256]
    .some((value) => value !== undefined);
  if (dbTlsMode === "verify-full" && hasAnyPinAuthority) throw new Error("operator_remote_tls_authority_invalid");
  if (dbTlsMode === "authoritative-cert-pin"
    && (isIP(expectedDbHost) !== 0 || !dbCertFile || !isAbsolute(dbCertFile) || resolve(dbCertFile) !== dbCertFile
      || !SHA256.test(expectedDbCertDerSha256 ?? "") || !SHA256.test(expectedDbCertSpkiSha256 ?? ""))) {
    throw new Error("operator_remote_tls_authority_invalid");
  }
  assertNonLocalHost(expectedDbHost);
  const expectedSupabaseOrigin = values.get("expected-supabase-origin");
  if (options.requireSupabase && !validRemoteHttpsOrigin(expectedSupabaseOrigin)) throw new Error("operator_remote_supabase_origin_required");
  if (!options.requireSupabase && expectedSupabaseOrigin !== undefined) throw new Error("operator_target_arguments_invalid");
  return { target: "remote", authorization, expectedDbHost, expectedDbPort, expectedDbName, expectedDbUser,
    expectedDbBackendHost, expectedDbBackendPort, expectedDbBackendName, expectedDbBackendUser,
    dbTlsMode,
    ...(dbTlsMode === "authoritative-cert-pin"
      ? { dbCertFile, expectedDbCertDerSha256, expectedDbCertSpkiSha256 } : {}),
    ...(expectedSupabaseOrigin ? { expectedSupabaseOrigin } : {}) };
}

export function assertRemoteConnectionEndpoint(databaseUrl: string, target: RemoteOperatorTarget): void {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch (error) {
    throw new Error("operator_database_url_invalid");
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error("operator_database_url_invalid");
  }
  assertNonLocalHost(parsed.hostname);
  const port = parsed.port === "" ? 5432 : Number(parsed.port);
  let database: string;
  let user: string;
  try {
    database = decodeURIComponent(parsed.pathname.slice(1));
    user = decodeURIComponent(parsed.username);
  } catch {
    throw new Error("operator_database_url_invalid");
  }
  if (parsed.hostname !== target.expectedDbHost) throw new Error("operator_remote_db_host_mismatch");
  if (port !== target.expectedDbPort) throw new Error("operator_remote_db_port_mismatch");
  if (database !== target.expectedDbName) throw new Error("operator_remote_db_name_mismatch");
  if (user !== target.expectedDbUser) throw new Error("operator_remote_db_user_mismatch");
  if (!parsed.password) throw new Error("operator_database_url_invalid");
  if (parsed.searchParams.get("sslmode") !== "verify-full") {
    throw new Error("operator_remote_db_tls_verification_required");
  }
  if ([...parsed.searchParams.keys()].some((key) => key !== "sslmode")) {
    throw new Error("operator_remote_db_connection_options_unsupported");
  }
}

export async function resolveAndPinRemotePostgresEndpoint(
  databaseUrl: string,
  target: RemoteOperatorTarget,
  dependencies: { lookup?: RemoteAddressLookup; currentUid?: () => number; now?: () => Date } = {},
): Promise<{
  addresses: RemoteAddressRecord[];
  connectionConfig: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    ssl: PostgresTlsConfig;
  };
}> {
  assertRemoteConnectionEndpoint(databaseUrl, target);
  const parsed = new URL(databaseUrl);
  const pinnedCertificate = target.dbTlsMode === "authoritative-cert-pin"
    ? await loadAuthoritativeDatabaseCertificate(target, dependencies)
    : undefined;
  const family = isIP(parsed.hostname);
  let resolved: RemoteAddressRecord[];
  try {
    resolved = family === 4 || family === 6
      ? [{ address: parsed.hostname, family }]
      : await (dependencies.lookup ?? (async (hostname) => (
        await dnsLookup(hostname, { all: true, verbatim: true }) as RemoteAddressRecord[]
      )))(parsed.hostname);
  } catch {
    throw new Error("operator_remote_dns_resolution_failed");
  }
  if (resolved.length === 0 || resolved.some((record) => !isPublicRemoteAddress(record))) {
    throw new Error("operator_remote_dns_address_forbidden");
  }
  const addresses = [...new Map(resolved.map((record) => [`${record.family}:${record.address}`, record])).values()];
  const selected = addresses[0]!;
  const ssl = Object.freeze<PostgresTlsConfig>({
    rejectUnauthorized: true,
    ...(isIP(target.expectedDbHost) === 0 ? { servername: target.expectedDbHost } : {}),
    ...(pinnedCertificate ? {
      ca: pinnedCertificate.pem,
      checkServerIdentity: (hostname: string, peer: PeerCertificate) => {
        if (hostname !== target.expectedDbHost) return new Error("operator_remote_db_peer_sni_mismatch");
        if (!Buffer.isBuffer(peer.raw)) return new Error("operator_remote_db_peer_cert_invalid");
        let live: X509Certificate;
        try {
          live = new X509Certificate(peer.raw);
        } catch {
          return new Error("operator_remote_db_peer_cert_invalid");
        }
        if (sha256(live.raw) !== target.expectedDbCertDerSha256) {
          return new Error("operator_remote_db_peer_cert_der_mismatch");
        }
        if (sha256(live.publicKey.export({ format: "der", type: "spki" })) !== target.expectedDbCertSpkiSha256) {
          return new Error("operator_remote_db_peer_cert_spki_mismatch");
        }
        return undefined;
      },
    } : {}),
  });
  return {
    addresses,
    connectionConfig: Object.freeze({
      host: selected.address,
      port: target.expectedDbPort,
      database: target.expectedDbName,
      user: target.expectedDbUser,
      password: decodeURIComponent(parsed.password),
      ssl,
    }),
  };
}

export async function verifyRemotePostgresSession(
  client: Pick<RemotePostgresClient, "query">,
  target: RemoteOperatorTarget,
): Promise<void> {
  assertRemoteTargetIdentity(target, await readRemoteTargetIdentity(client));
}

/** Connects and checks backend identity before returning a session to an operator. */
export async function connectVerifiedRemotePostgresClient(
  connectionConfig: pg.ClientConfig,
  target: RemoteOperatorTarget,
  dependencies: { createClient?: (config: pg.ClientConfig) => RemotePostgresClient } = {},
): Promise<pg.Client> {
  const client = (dependencies.createClient ?? ((config) => new pg.Client(config) as unknown as RemotePostgresClient))(
    connectionConfig,
  );
  client.on("error", () => undefined);
  await client.connect();
  try {
    await verifyRemotePostgresSession(client, target);
    return client as unknown as pg.Client;
  } catch (error) {
    await client.end().catch(() => undefined);
    throw error;
  }
}

/** Every acquired pooled session is checked before it can issue an operator query. */
export function createVerifiedRemotePostgresPool(
  connectionConfig: pg.PoolConfig,
  target: RemoteOperatorTarget,
  dependencies: { createPool?: (config: pg.PoolConfig) => RemotePostgresPool } = {},
): Pick<pg.Pool, "connect" | "end"> {
  const pool = (dependencies.createPool ?? ((config) => new pg.Pool(config) as unknown as RemotePostgresPool))(
    connectionConfig,
  );
  return {
    connect: async () => {
      const client = await pool.connect();
      try {
        await verifyRemotePostgresSession(client, target);
        return client;
      } catch (error) {
        client.release(true);
        throw error;
      }
    },
    end: async () => { await pool.end(); },
  } as Pick<pg.Pool, "connect" | "end">;
}

async function loadAuthoritativeDatabaseCertificate(
  target: RemoteOperatorTarget,
  dependencies: { currentUid?: () => number; now?: () => Date },
): Promise<{ pem: string }> {
  const path = target.dbCertFile;
  if (!path || !isAbsolute(path) || resolve(path) !== path) throw new Error("operator_remote_db_cert_file_invalid");
  let handle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  } catch {
    throw new Error("operator_remote_db_cert_file_invalid");
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > 65_536) throw new Error("operator_remote_db_cert_file_invalid");
    if ((stat.mode & 0o777) !== 0o600) throw new Error("operator_remote_db_cert_file_permissions_invalid");
    const currentUid = dependencies.currentUid ?? (() => {
      if (typeof process.getuid !== "function") throw new Error("operator_remote_db_cert_file_owner_invalid");
      return process.getuid();
    });
    if (stat.uid !== currentUid()) throw new Error("operator_remote_db_cert_file_owner_invalid");
    const contents = await handle.readFile();
    const pem = contents.toString("utf8").trim();
    const certificates = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/gu) ?? [];
    if (certificates.length !== 1 || certificates[0]!.trim() !== pem) {
      throw new Error("operator_remote_db_cert_count_invalid");
    }
    let certificate: X509Certificate;
    try {
      certificate = new X509Certificate(pem);
    } catch {
      throw new Error("operator_remote_db_cert_file_invalid");
    }
    if (certificate.subjectAltName !== undefined) throw new Error("operator_remote_db_cert_san_forbidden");
    if (!certificate.checkIssued(certificate) || !certificate.verify(certificate.publicKey)) {
      throw new Error("operator_remote_db_cert_ca_invalid");
    }
    const now = (dependencies.now ?? (() => new Date()))().getTime();
    const validFrom = Date.parse(certificate.validFrom);
    const validTo = Date.parse(certificate.validTo);
    if (!Number.isFinite(now) || !Number.isFinite(validFrom) || !Number.isFinite(validTo)
      || now < validFrom || now >= validTo) throw new Error("operator_remote_db_cert_expired");
    if (sha256(certificate.raw) !== target.expectedDbCertDerSha256) {
      throw new Error("operator_remote_db_cert_der_mismatch");
    }
    if (sha256(certificate.publicKey.export({ format: "der", type: "spki" })) !== target.expectedDbCertSpkiSha256) {
      throw new Error("operator_remote_db_cert_spki_mismatch");
    }
    return { pem: `${pem}\n` };
  } finally {
    await handle.close();
  }
}

export function assertRemoteSupabaseEndpoint(supabaseUrl: string, target: RemoteOperatorTarget): void {
  try {
    const parsed = new URL(supabaseUrl);
    if (parsed.protocol !== "https:") throw new Error("invalid");
    assertNonLocalHost(parsed.hostname);
    if (parsed.origin !== target.expectedSupabaseOrigin) throw new Error("operator_remote_supabase_origin_mismatch");
  } catch (error) {
    if (error instanceof Error && error.message === "operator_remote_supabase_origin_mismatch") throw error;
    throw new Error("operator_remote_supabase_endpoint_forbidden");
  }
}

/**
 * Resolve once, reject the complete answer set if any address is non-public,
 * then force every HTTPS connection to use only that immutable set. The URL
 * hostname is retained, so TLS SNI and the HTTP Host header remain intact.
 */
export async function resolveAndPinRemoteHttpsOrigin(
  origin: string,
  dependencies: { lookup?: RemoteAddressLookup; fetch?: PinnedTransport } = {},
): Promise<{
  addresses: RemoteAddressRecord[];
  fetch: typeof globalThis.fetch;
  lookup: (hostname: string, options: unknown, callback: PinnedLookupCallback) => void;
}> {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new Error("operator_remote_supabase_endpoint_forbidden");
  }
  if (parsed.protocol !== "https:" || parsed.origin !== origin) {
    throw new Error("operator_remote_supabase_endpoint_forbidden");
  }
  assertNonLocalHost(parsed.hostname);
  const resolver = dependencies.lookup ?? (async (hostname) => (
    await dnsLookup(hostname, { all: true, verbatim: true }) as RemoteAddressRecord[]
  ));
  let resolved: RemoteAddressRecord[];
  try {
    resolved = await resolver(parsed.hostname);
  } catch {
    throw new Error("operator_remote_dns_resolution_failed");
  }
  if (resolved.length === 0 || resolved.some((record) => !isPublicRemoteAddress(record))) {
    throw new Error("operator_remote_dns_address_forbidden");
  }
  const addresses = [...new Map(resolved.map((record) => [`${record.family}:${record.address}`, record])).values()];
  let nextAddress = 0;
  const pinnedLookup = (hostname: string, options: unknown, callback: PinnedLookupCallback): void => {
    if (normalizeHostname(hostname) !== normalizeHostname(parsed.hostname)) {
      callback(new Error("operator_remote_dns_hostname_mismatch"));
      return;
    }
    const requestedFamily = typeof options === "number"
      ? options
      : typeof options === "object" && options !== null && "family" in options
        ? Number((options as { family?: unknown }).family ?? 0)
        : 0;
    const eligible = requestedFamily === 4 || requestedFamily === 6
      ? addresses.filter((record) => record.family === requestedFamily)
      : addresses;
    if (eligible.length === 0) {
      callback(new Error("operator_remote_dns_family_unavailable"));
      return;
    }
    const wantsAll = typeof options === "object" && options !== null
      && "all" in options && (options as { all?: unknown }).all === true;
    if (wantsAll) {
      callback(null, eligible.map((record) => ({ ...record })));
      return;
    }
    const selected = eligible[nextAddress % eligible.length]!;
    nextAddress += 1;
    callback(null, selected.address, selected.family);
  };
  const agent = new Agent({ keepAlive: true, lookup: pinnedLookup as never });
  const transport = dependencies.fetch ?? defaultPinnedTransport;
  const pinnedFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const requestUrl = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (requestUrl.origin !== parsed.origin) throw new Error("operator_remote_supabase_origin_mismatch");
    try {
      const response = await transport(input, { ...init, agent, redirect: "error" });
      if (response.status >= 300 && response.status < 400) {
        throw new Error("operator_remote_redirect_forbidden");
      }
      return response;
    } catch (error) {
      if (isRedirectTransportError(error)) throw new Error("operator_remote_redirect_forbidden");
      throw error;
    }
  };
  return { addresses, fetch: pinnedFetch as typeof globalThis.fetch, lookup: pinnedLookup };
}

export function assertRemoteTargetIdentity(target: RemoteOperatorTarget, identity: {
  host: string; port: number; database: string; user: string;
}): void {
  if (identity.host !== target.expectedDbBackendHost) throw new Error("operator_remote_db_backend_host_mismatch");
  if (identity.port !== target.expectedDbBackendPort) throw new Error("operator_remote_db_backend_port_mismatch");
  if (identity.database !== target.expectedDbBackendName) throw new Error("operator_remote_db_backend_name_mismatch");
  if (identity.user !== target.expectedDbBackendUser) throw new Error("operator_remote_db_backend_user_mismatch");
}

export function assertOperatorAuthorization(target: OperatorTarget, operation: {
  mutates: boolean; sourceScoped?: boolean; expectedAuditFingerprint?: string; expectedSourceFingerprint?: string;
}): void {
  if (target.target === "local") return;
  if (operation.mutates && target.authorization !== "apply") throw new Error("operator_remote_apply_authorization_required");
  if (operation.mutates && !SHA256.test(operation.expectedAuditFingerprint ?? "")) throw new Error("operator_remote_expected_audit_fingerprint_required");
  if (operation.mutates && operation.sourceScoped && !SHA256.test(operation.expectedSourceFingerprint ?? "")) {
    throw new Error("operator_remote_expected_source_fingerprint_required");
  }
}

export async function readRemoteTargetIdentity(client: { query<T>(statement: string): Promise<{ rows: T[] }> }): Promise<{
  host: string; port: number; database: string; user: string;
}> {
  const result = await client.query<{ host: string; port: number; database: string; user: string }>(
    "select host(inet_server_addr()) as host, inet_server_port()::int as port, current_database() as database, current_user as user",
  );
  const identity = result.rows[0];
  if (!identity || typeof identity.host !== "string" || !Number.isSafeInteger(identity.port)
    || typeof identity.database !== "string" || typeof identity.user !== "string") throw new Error("operator_remote_identity_readback_invalid");
  return identity;
}

/** Never print driver/source text; only stable machine-readable operator codes. */
export function contentFreeOperatorError(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : "";
  return /^[a-z][a-z0-9_]*(?::[0-9]+)?$/u.test(message) ? message : fallback;
}

function parsePort(value: string | undefined): number | null {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 65_535 ? parsed : null;
}
function sha256(value: NodeJS.ArrayBufferView): string {
  return createHash("sha256").update(value).digest("hex");
}
function safeIdentity(value: string | undefined): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_.-]{1,128}$/u.test(value);
}
function validRemoteHttpsOrigin(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.origin !== value) return false;
    assertNonLocalHost(url.hostname);
    return true;
  } catch { return false; }
}
function isPublicRemoteAddress(record: RemoteAddressRecord): boolean {
  const family = isIP(record.address);
  if (family !== record.family) return false;
  if (family === 4) return !NON_PUBLIC_IPV4.check(record.address, "ipv4");
  return PUBLIC_IPV6_UNICAST.check(record.address, "ipv6")
    && !NON_PUBLIC_IPV6.check(record.address, "ipv6");
}
function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/gu, "").replace(/\.$/u, "");
}
function isRedirectTransportError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "type" in error
    && (error as { type?: unknown }).type === "no-redirect";
}
async function defaultPinnedTransport(
  input: string | URL | Request,
  init?: RequestInit & { agent?: unknown },
): Promise<Response> {
  return await nodeFetch(input as never, init as NodeFetchRequestInit) as unknown as Response;
}
function assertNonLocalHost(host: string): void {
  const normalized = normalizeHostname(host);
  if (normalized === "localhost" || normalized === "::1" || normalized.endsWith(".localhost")
    || normalized === "host.docker.internal" || normalized.includes("tunnel")
    || /^127(?:\.\d{1,3}){3}$/u.test(normalized) || /^0(?:\.\d{1,3}){3}$/u.test(normalized)) {
    throw new Error("operator_remote_host_forbidden");
  }
}
