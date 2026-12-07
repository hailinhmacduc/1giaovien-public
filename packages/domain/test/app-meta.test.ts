import { describe, it, expect } from "vitest";
import { APP_NAME } from "../src/app-meta.js";

describe("domain smoke", () => {
  it("exposes the product name", () => {
    expect(APP_NAME).toBe("1giaovien");
  });
});
