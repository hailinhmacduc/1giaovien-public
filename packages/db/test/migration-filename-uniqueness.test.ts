import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const migrationsDirectory = join(fileURLToPath(new URL("..", import.meta.url)), "migrations");

describe("lesson template migration ordering", () => {
  it("places the library migration after the production 0071 chain", async () => {
    const filenames = (await readdir(migrationsDirectory))
      .filter((filename) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(filename))
      .sort();
    const libraryMigrations = filenames.filter((filename) => filename.endsWith("_lesson_template_library.sql"));
    expect(libraryMigrations).toEqual(["0072_lesson_template_library.sql"]);
    expect(filenames.indexOf("0072_lesson_template_library.sql")).toBeGreaterThan(
      filenames.indexOf("0071_sgk_system_verifier_execution_boundary.sql"),
    );
  });
});
