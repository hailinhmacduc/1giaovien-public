import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PRESCHOOL_ILLUSTRATION_KEYS } from "@soanday/ai-contracts/src/preschool-illustrations.js";

const dir = fileURLToPath(new URL("../public/preschool/illustrations/", import.meta.url));

describe("preschool illustration assets", () => {
  it.each([...PRESCHOOL_ILLUSTRATION_KEYS])("ships a compact WebP for %s", (key) => {
    const file = `${dir}${key}.webp`;
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).size).toBeLessThan(150_000);
  });
});
