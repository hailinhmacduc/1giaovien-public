import { execFile as execFileCallback } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect as tlsConnect, createServer as createTlsServer } from "node:tls";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

import {
  parseOperatorTargetArgs,
  resolveAndPinRemotePostgresEndpoint,
  type RemoteOperatorTarget,
} from "../src/textbooks/operator-target.js";

const execFile = promisify(execFileCallback);
const roots: string[] = [];

async function certificateFixture(label: string): Promise<{
  root: string; certPath: string; keyPath: string; pem: Buffer; derSha256: string; spkiSha256: string;
  certificate: X509Certificate;
}> {
  const root = await mkdtemp(join(tmpdir(), `sgk-db-cert-${label}-`));
  roots.push(root);
  await chmod(root, 0o700);
  const certPath = join(root, "server.crt");
  const keyPath = join(root, "server.key");
  await execFile("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650",
    "-subj", "/CN=supabase-pooler", "-keyout", keyPath, "-out", certPath]);
  await chmod(certPath, 0o600);
  const pem = await readFile(certPath);
  const certificate = new X509Certificate(pem);
  return { root, certPath, keyPath, pem, certificate,
    derSha256: sha256(certificate.raw),
    spkiSha256: sha256(certificate.publicKey.export({ format: "der", type: "spki" })) };
}

function sha256(value: NodeJS.ArrayBufferView): string {
  return createHash("sha256").update(value).digest("hex");
}

function pinTarget(fixture: Awaited<ReturnType<typeof certificateFixture>>, overrides: string[] = []): RemoteOperatorTarget {
  const flags = [
    "--operator-target=remote", "--operator-authorization=read",
    "--expected-db-host=db.example.com", "--expected-db-port=5432",
    "--expected-db-name=app", "--expected-db-user=app_role",
    "--expected-db-backend-host=10.0.2.5", "--expected-db-backend-port=5432",
    "--expected-db-backend-name=app", "--expected-db-backend-user=postgres",
    "--db-tls-mode=authoritative-cert-pin", `--db-cert-file=${fixture.certPath}`,
    `--expected-db-cert-der-sha256=${fixture.derSha256}`,
    `--expected-db-cert-spki-sha256=${fixture.spkiSha256}`,
  ];
  const replaced = new Set(overrides.map((flag) => flag.slice(2, flag.indexOf("="))));
  const target = parseOperatorTargetArgs([
    ...flags.filter((flag) => !replaced.has(flag.slice(2, flag.indexOf("=")))), ...overrides,
  ]);
  if (target.target !== "remote") throw new Error("test_remote_target_required");
  return target;
}

describe("authoritative Supavisor certificate pin", () => {
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it("uses the controlled self-signed certificate as CA and exact live DER/SPKI verifier with public SNI", async () => {
    const fixture = await certificateFixture("accepted");
    const resolved = await resolveAndPinRemotePostgresEndpoint(
      "postgresql://app_role:secret@db.example.com:5432/app?sslmode=verify-full",
      pinTarget(fixture),
      { lookup: async () => [{ address: "8.8.8.8", family: 4 }] },
    );
    const ssl = resolved.connectionConfig.ssl;
    expect(ssl).toMatchObject({ rejectUnauthorized: true, servername: "db.example.com" });
    expect(ssl.ca).toBe(fixture.pem.toString("utf8"));
    expect(ssl.checkServerIdentity?.("db.example.com", { raw: fixture.certificate.raw } as never)).toBeUndefined();
    expect(JSON.stringify(ssl)).not.toContain("rejectUnauthorized\":false");
  });

  it("requires explicit TLS mode and all-or-none pin authority flags", async () => {
    const fixture = await certificateFixture("flags");
    const base = [
      "--operator-target=remote", "--operator-authorization=read",
      "--expected-db-host=db.example.com", "--expected-db-port=5432",
      "--expected-db-name=app", "--expected-db-user=app_role",
      "--expected-db-backend-host=10.0.2.5", "--expected-db-backend-port=5432",
      "--expected-db-backend-name=app", "--expected-db-backend-user=postgres",
    ];
    expect(() => parseOperatorTargetArgs(base)).toThrow("operator_remote_tls_authority_required");
    expect(() => parseOperatorTargetArgs([...base, "--db-tls-mode=authoritative-cert-pin",
      `--db-cert-file=${fixture.certPath}`, `--expected-db-cert-der-sha256=${fixture.derSha256}`]))
      .toThrow("operator_remote_tls_authority_invalid");
    expect(() => parseOperatorTargetArgs([...base, "--db-tls-mode=verify-full",
      `--db-cert-file=${fixture.certPath}`, `--expected-db-cert-der-sha256=${fixture.derSha256}`,
      `--expected-db-cert-spki-sha256=${fixture.spkiSha256}`]))
      .toThrow("operator_remote_tls_authority_invalid");
    expect(() => parseOperatorTargetArgs([...base.filter((flag) => !flag.startsWith("--expected-db-host=")),
      "--expected-db-host=8.8.8.8", "--db-tls-mode=authoritative-cert-pin",
      `--db-cert-file=${fixture.certPath}`, `--expected-db-cert-der-sha256=${fixture.derSha256}`,
      `--expected-db-cert-spki-sha256=${fixture.spkiSha256}`]))
      .toThrow("operator_remote_tls_authority_invalid");
  });


  it("rejects explicit DER or SPKI mismatch before DNS", async () => {
    const fixture = await certificateFixture("hashes");
    for (const override of [
      `--expected-db-cert-der-sha256=${"a".repeat(64)}`,
      `--expected-db-cert-spki-sha256=${"b".repeat(64)}`,
    ]) {
      let lookups = 0;
      await expect(resolveAndPinRemotePostgresEndpoint(
        "postgresql://app_role:secret@db.example.com:5432/app?sslmode=verify-full",
        pinTarget(fixture, [override]),
        { lookup: async () => { lookups += 1; return [{ address: "8.8.8.8", family: 4 }]; } },
      )).rejects.toThrow(override.includes("der-")
        ? "operator_remote_db_cert_der_mismatch" : "operator_remote_db_cert_spki_mismatch");
      expect(lookups).toBe(0);
    }
  });

  it("rejects unsafe mode, symlink, owner, multi-cert, and expired authority before DNS", async () => {
    const fixture = await certificateFixture("file-safety");
    const symlinkPath = join(fixture.root, "linked.crt");
    await symlink(fixture.certPath, symlinkPath);
    const multiPath = join(fixture.root, "multi.crt");
    await writeFile(multiPath, Buffer.concat([fixture.pem, fixture.pem]), { mode: 0o600 });
    const modePath = join(fixture.root, "world-readable.crt");
    await writeFile(modePath, fixture.pem, { mode: 0o644 });
    const cases: Array<{ target: RemoteOperatorTarget; dependencies?: Record<string, unknown>; reason: string }> = [];
    cases.push({ target: pinTarget(fixture, [`--db-cert-file=${modePath}`]),
      reason: "operator_remote_db_cert_file_permissions_invalid" });
    cases.push({ target: pinTarget(fixture, [`--db-cert-file=${symlinkPath}`]), reason: "operator_remote_db_cert_file_invalid" });
    cases.push({ target: pinTarget(fixture, [`--db-cert-file=${multiPath}`]), reason: "operator_remote_db_cert_count_invalid" });
    cases.push({ target: pinTarget(fixture), dependencies: { currentUid: () => 999_999 },
      reason: "operator_remote_db_cert_file_owner_invalid" });
    cases.push({ target: pinTarget(fixture), dependencies: { now: () => new Date("2200-01-01T00:00:00Z") },
      reason: "operator_remote_db_cert_expired" });
    for (const entry of cases) {
      let lookups = 0;
      await expect(resolveAndPinRemotePostgresEndpoint(
        "postgresql://app_role:secret@db.example.com:5432/app?sslmode=verify-full",
        entry.target,
        { ...entry.dependencies, lookup: async () => { lookups += 1; return [{ address: "8.8.8.8", family: 4 }]; } } as never,
      )).rejects.toThrow(entry.reason);
      expect(lookups).toBe(0);
    }
  });

  it("rejects a different live leaf even when it is another well-formed certificate", async () => {
    const fixture = await certificateFixture("peer-authority");
    const other = await certificateFixture("peer-other");
    const resolved = await resolveAndPinRemotePostgresEndpoint(
      "postgresql://app_role:secret@db.example.com:5432/app?sslmode=verify-full",
      pinTarget(fixture),
      { lookup: async () => [{ address: "8.8.8.8", family: 4 }] },
    );
    expect(resolved.connectionConfig.ssl.checkServerIdentity?.(
      "db.example.com", { raw: other.certificate.raw } as never,
    )).toMatchObject({ message: "operator_remote_db_peer_cert_der_mismatch" });
  });

  it("accepts the exact leaf and rejects a wrong TLS server as socket errors without disabling chain validation", async () => {
    const fixture = await certificateFixture("tls-authority");
    const other = await certificateFixture("tls-other");
    const resolved = await resolveAndPinRemotePostgresEndpoint(
      "postgresql://app_role:secret@db.example.com:5432/app?sslmode=verify-full",
      pinTarget(fixture),
      { lookup: async () => [{ address: "8.8.8.8", family: 4 }] },
    );
    const exactServer = createTlsServer({ cert: fixture.pem, key: await readFile(fixture.keyPath) });
    await new Promise<void>((resolve) => exactServer.listen(0, "127.0.0.1", resolve));
    try {
      const address = exactServer.address();
      if (!address || typeof address === "string") throw new Error("test_tls_address_missing");
      const socket = await connectTls(address.port, resolved.connectionConfig.ssl);
      expect(socket.authorized).toBe(true);
      socket.destroy();
    } finally {
      await new Promise<void>((resolve, reject) => exactServer.close((error) => error ? reject(error) : resolve()));
    }

    const wrongServer = createTlsServer({ cert: other.pem, key: await readFile(other.keyPath) });
    await new Promise<void>((resolve) => wrongServer.listen(0, "127.0.0.1", resolve));
    try {
      const address = wrongServer.address();
      if (!address || typeof address === "string") throw new Error("test_tls_address_missing");
      await expect(connectTls(address.port, resolved.connectionConfig.ssl)).rejects.toBeInstanceOf(Error);
      expect(resolved.connectionConfig.ssl.rejectUnauthorized).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) => wrongServer.close((error) => error ? reject(error) : resolve()));
    }
  });
});

async function connectTls(port: number, ssl: Awaited<ReturnType<typeof resolveAndPinRemotePostgresEndpoint>>["connectionConfig"]["ssl"]): Promise<import("node:tls").TLSSocket> {
  return await new Promise((resolve, reject) => {
    const socket = tlsConnect({ host: "127.0.0.1", port, ...ssl });
    socket.once("secureConnect", () => resolve(socket));
    socket.once("error", reject);
  });
}
