import { describe, expect, it } from "vitest";

import { runPrepareTextbookAi } from "../src/jobs/prepare-textbook-ai.js";

describe("runPrepareTextbookAi connection authority", () => {
  it("rejects ambiguous connection configuration before opening a database session", async () => {
    await expect(runPrepareTextbookAi({
      preparationRunId: "00000000-0000-4000-8000-000000000001",
      preparationVersion: "sgk-ai-prep-v1",
    }, {
      connectionString: "postgresql://operator:secret@db.example.com/postgres",
      connectionConfig: { host: "127.0.0.1", database: "postgres", user: "operator" },
    })).rejects.toThrow("database_configuration_ambiguous");
  });
});
