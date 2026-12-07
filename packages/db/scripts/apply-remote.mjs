// Applies only pending, checksummed migrations under an advisory lock. Existing
// pre-ledger installations require an explicit verified legacy baseline.
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { applyPendingMigrations } from "./migration-runner.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL required"); process.exit(1); }
const migrationsDir = join(__dirname, "..", "migrations");
const baselineArgument = process.argv.find((argument) => argument.startsWith("--baseline-through="));
const baselineThrough = baselineArgument?.slice("--baseline-through=".length);
const result = await applyPendingMigrations({
  connectionString: url,
  migrationsDirectory: migrationsDir,
  baselineThrough,
  includeSeed: process.argv.includes("--include-seed"),
  seedPath: join(__dirname, "..", "seed.sql"),
});
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
