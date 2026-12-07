import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  resolve: { alias: { "server-only": fileURLToPath(new URL("./test/server-only.ts", import.meta.url)) } },
  test: { include: ["packages/**/test/**/*.test.{ts,tsx}", "apps/**/test/**/*.test.{ts,tsx}", "apps/**/lib/**/*.test.{ts,tsx}"] },
});
