import { describe, expect, it } from "vitest";
import { safeAuthRedirect } from "./safe-redirect.js";

const APP_ORIGIN = "https://1giaovien.example";
const STORE_ORIGIN = "https://store.1giaovien.example";

describe("safeAuthRedirect", () => {
  it("returns the default path for missing or invalid values", () => {
    expect(safeAuthRedirect(null, APP_ORIGIN, STORE_ORIGIN)).toBe("/dashboard");
    expect(safeAuthRedirect("", APP_ORIGIN, STORE_ORIGIN)).toBe("/dashboard");
    expect(safeAuthRedirect("javascript:alert(1)", APP_ORIGIN, STORE_ORIGIN)).toBe("/dashboard");
    expect(safeAuthRedirect("//evil.com", APP_ORIGIN, STORE_ORIGIN)).toBe("/dashboard");
  });

  it("allows relative paths on the app origin", () => {
    expect(safeAuthRedirect("/dashboard", APP_ORIGIN, STORE_ORIGIN)).toBe("/dashboard");
    expect(safeAuthRedirect("/lessons/new?foo=1", APP_ORIGIN, STORE_ORIGIN)).toBe("/lessons/new?foo=1");
  });

  it("allows absolute URLs on the app origin and normalizes them to relative", () => {
    expect(safeAuthRedirect("https://1giaovien.example/dashboard", APP_ORIGIN, STORE_ORIGIN)).toBe("/dashboard");
  });

  it("allows absolute URLs on the configured Store origin", () => {
    expect(safeAuthRedirect("https://store.1giaovien.example/some-slug", APP_ORIGIN, STORE_ORIGIN)).toBe(
      "https://store.1giaovien.example/some-slug",
    );
  });

  it("rejects external origins", () => {
    expect(safeAuthRedirect("https://evil.com/", APP_ORIGIN, STORE_ORIGIN)).toBe("/dashboard");
    expect(safeAuthRedirect("https://store.1giaovien.example.evil.com/", APP_ORIGIN, STORE_ORIGIN)).toBe("/dashboard");
  });

  it("rejects control characters and backslashes", () => {
    expect(safeAuthRedirect("/\\evil.com", APP_ORIGIN, STORE_ORIGIN)).toBe("/dashboard");
    expect(safeAuthRedirect("/\u0000dashboard", APP_ORIGIN, STORE_ORIGIN)).toBe("/dashboard");
  });

  it("falls back to a custom default path", () => {
    expect(safeAuthRedirect("https://evil.com/", APP_ORIGIN, STORE_ORIGIN, "/")).toBe("/");
  });
});
