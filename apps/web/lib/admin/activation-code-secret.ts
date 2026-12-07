import "server-only";

import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Activation codes are stored as a one-way hash so redemption never needs the
 * plaintext. The Admin Console does need it though: a campaign's codes have to
 * stay copyable long after the browser session that created them. This module
 * keeps a second, reversible copy encrypted with a server-held key, so reading
 * the database is not enough to recover a usable code.
 */

const KEY_ENV = "ACTIVATION_CODE_SECRET_KEY";
const PREFIX = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

let cachedKey: Buffer | null | undefined;

function parseKey(raw: string): Buffer | null {
  const value = raw.trim();
  if (!value) return null;
  // Accept both hex and base64 so an operator can paste whatever their key
  // generator produced without a silent, hard-to-debug length mismatch.
  const candidates = [/^[0-9a-fA-F]{64}$/u.test(value) ? Buffer.from(value, "hex") : null, Buffer.from(value, "base64")];
  return candidates.find((candidate) => candidate?.length === KEY_BYTES) ?? null;
}

function secretKey(): Buffer | null {
  if (cachedKey !== undefined) return cachedKey;
  const raw = process.env[KEY_ENV];
  const key = typeof raw === "string" ? parseKey(raw) : null;
  if (raw && !key) console.warn(`${KEY_ENV} is set but is not a 32-byte hex or base64 value; activation codes will stay hash-only`);
  cachedKey = key;
  return key;
}

/** Test seam: the key is cached per process, so overriding it needs a reset. */
export function resetActivationCodeSecretKeyCache(): void {
  cachedKey = undefined;
}

/** True when the server can store and read back copyable activation codes. */
export function activationCodeSecretsEnabled(): boolean {
  return secretKey() !== null;
}

/**
 * Returns the ciphertext for a plaintext code, or null when no key is
 * configured. A null result is not an error: campaign creation still succeeds
 * and simply behaves the way it did before, with codes copyable only from the
 * creating session.
 */
export function encryptActivationCode(code: string): string | null {
  const key = secretKey();
  if (!key || !code) return null;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  return [PREFIX, iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(".");
}

/**
 * Returns the plaintext code, or null for anything that cannot be read back:
 * no key, a code issued before this column existed, a rotated key, or a
 * tampered ciphertext. Callers treat null as "not copyable" rather than as a
 * failure, so one unreadable row never breaks the campaign detail view.
 */
export function decryptActivationCode(secret: unknown): string | null {
  const key = secretKey();
  if (!key || typeof secret !== "string") return null;
  const [prefix, ivPart, tagPart, ciphertextPart] = secret.split(".");
  if (prefix !== PREFIX || ivPart === undefined || tagPart === undefined || ciphertextPart === undefined) return null;
  try {
    const iv = Buffer.from(ivPart, "base64");
    const tag = Buffer.from(tagPart, "base64");
    if (iv.length !== IV_BYTES || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(Buffer.from(ciphertextPart, "base64")), decipher.final()]);
    return plaintext.toString("utf8") || null;
  } catch {
    return null;
  }
}

/** Round-trip check used by tests and by the health surface. */
export function activationCodeSecretSelfTest(): boolean {
  const sample = `1GV-SELFTEST-${randomBytes(4).toString("hex").toUpperCase()}`;
  const encrypted = encryptActivationCode(sample);
  if (!encrypted) return false;
  const decrypted = decryptActivationCode(encrypted);
  if (decrypted === null || decrypted.length !== sample.length) return false;
  return timingSafeEqual(Buffer.from(decrypted), Buffer.from(sample));
}
