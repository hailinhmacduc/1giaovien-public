/**
 * Fast corpus fingerprint reader for the re-OCR loop's fp-chaining. Returns only
 * the certification corpus fingerprint (a single query) instead of the full
 * `textbook:certify audit` report, cutting per-edition latency from minutes to
 * seconds. Connects via the pinned supavisor cert (FP_CERT_FILE). stdout: JSON.
 */
import { readFileSync } from "node:fs";
import pg from "pg";
import { readSystemCertificationCorpusFingerprint } from "@soanday/db";

async function main(): Promise<void> {
  const raw = process.env.DATABASE_URL;
  const certFile = process.env.FP_CERT_FILE;
  if (!raw || !certFile) throw new Error("fp_fast_env_missing");
  const url = new URL(raw);
  // Drop sslmode from the connection string: verify-full would force libpq-style
  // hostname verification and override the ssl object's checkServerIdentity. TLS
  // is still enforced by the ssl object below (CA-pinned, hostname skipped).
  url.searchParams.delete("sslmode");
  const ca = readFileSync(certFile);
  const client = new pg.Client({
    connectionString: url.toString(),
    // The pinned supavisor cert is self-signed (CN=supabase-pooler) and does not
    // match the public host; validate the chain against the pinned CA but skip
    // hostname identity (the CA pin is the trust anchor).
    ssl: { ca, rejectUnauthorized: true, checkServerIdentity: () => undefined },
  });
  await client.connect();
  try {
    const fingerprint = await readSystemCertificationCorpusFingerprint(client);
    process.stdout.write(`${JSON.stringify({ auditFingerprint: fingerprint })}\n`);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  process.stderr.write(`fp_fast_failed:${error instanceof Error ? error.message : "unknown"}\n`);
  process.exit(1);
});
