import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appHref, storeHref, storeLoginHref } from "./urls.js";

describe("store URL helpers", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://1giaovien.example");
    vi.stubEnv("NEXT_PUBLIC_STORE_ORIGIN", "https://store.1giaovien.example");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("storeHref returns the Store origin path when configured", () => {
    expect(storeHref("/")).toBe("https://store.1giaovien.example/");
    expect(storeHref("/some-slug")).toBe("https://store.1giaovien.example/some-slug");
  });

  it("storeHref falls back to /store when the Store origin is unset", () => {
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://1giaovien.example");
    expect(storeHref("/")).toBe("/store");
    expect(storeHref("/some-slug")).toBe("/store/some-slug");
  });

  it("appHref returns the main app origin when the Store is configured", () => {
    expect(appHref("/dashboard")).toBe("https://1giaovien.example/dashboard");
    expect(appHref("settings")).toBe("https://1giaovien.example/settings");
  });

  it("appHref returns the path unchanged when the Store is not configured", () => {
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://1giaovien.example");
    expect(appHref("/dashboard")).toBe("/dashboard");
  });

  it("storeLoginHref redirects through the app login and back to the Store", () => {
    expect(storeLoginHref("/some-slug")).toBe(
      "https://1giaovien.example/login?next=https%3A%2F%2Fstore.1giaovien.example%2Fsome-slug",
    );
  });

  it("storeLoginHref stays relative when the Store is not configured", () => {
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://1giaovien.example");
    expect(storeLoginHref("/some-slug")).toBe("/login?next=%2Fsome-slug");
  });
});
