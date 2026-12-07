import { afterEach, describe, expect, it } from "vitest";
import {
  activationCodeSecretSelfTest,
  activationCodeSecretsEnabled,
  decryptActivationCode,
  encryptActivationCode,
  resetActivationCodeSecretKeyCache,
} from "../lib/admin/activation-code-secret.js";

const HEX_KEY = "a".repeat(64);
const OTHER_KEY = "b".repeat(64);

function withKey(value: string | undefined): void {
  if (value === undefined) delete process.env.ACTIVATION_CODE_SECRET_KEY;
  else process.env.ACTIVATION_CODE_SECRET_KEY = value;
  resetActivationCodeSecretKeyCache();
}

afterEach(() => withKey(undefined));

describe("activation code secrets", () => {
  it("round-trips a code with a hex key", () => {
    withKey(HEX_KEY);
    const encrypted = encryptActivationCode("1GV-PRO-ABCDEF0900000000");
    expect(encrypted).toMatch(/^v1\./u);
    expect(decryptActivationCode(encrypted)).toBe("1GV-PRO-ABCDEF0900000000");
    expect(activationCodeSecretSelfTest()).toBe(true);
  });

  it("round-trips a code with a base64 key", () => {
    withKey(Buffer.alloc(32, 7).toString("base64"));
    expect(activationCodeSecretsEnabled()).toBe(true);
    expect(decryptActivationCode(encryptActivationCode("1GV-MAX-0123"))).toBe("1GV-MAX-0123");
  });

  it("never reuses a nonce, so two encryptions of one code differ", () => {
    withKey(HEX_KEY);
    expect(encryptActivationCode("1GV-LITE-SAME")).not.toBe(encryptActivationCode("1GV-LITE-SAME"));
  });

  it("stays hash-only when no key or an unusable key is configured", () => {
    withKey(undefined);
    expect(activationCodeSecretsEnabled()).toBe(false);
    expect(encryptActivationCode("1GV-LITE-NOKEY")).toBeNull();
    expect(activationCodeSecretSelfTest()).toBe(false);
    withKey("too-short");
    expect(activationCodeSecretsEnabled()).toBe(false);
    expect(encryptActivationCode("1GV-LITE-NOKEY")).toBeNull();
  });

  it("returns null instead of throwing for anything it cannot read back", () => {
    withKey(HEX_KEY);
    const encrypted = encryptActivationCode("1GV-PRO-TAMPER")!;
    expect(decryptActivationCode(null)).toBeNull();
    expect(decryptActivationCode("")).toBeNull();
    expect(decryptActivationCode("v2.a.b.c")).toBeNull();
    expect(decryptActivationCode("v1.a.b")).toBeNull();
    // Flip a real ciphertext byte rather than appending: Node's base64 decoder
    // ignores trailing junk, so only a changed byte exercises the auth tag.
    const [version, iv, tag, ciphertext] = encrypted.split(".");
    const bytes = Buffer.from(ciphertext!, "base64");
    bytes.writeUInt8(bytes.readUInt8(0) ^ 0xff, 0);
    expect(decryptActivationCode([version, iv, tag, bytes.toString("base64")].join("."))).toBeNull();
    withKey(OTHER_KEY);
    expect(decryptActivationCode(encrypted)).toBeNull();
  });
});
