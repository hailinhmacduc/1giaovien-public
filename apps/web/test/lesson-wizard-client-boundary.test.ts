import { afterEach, describe, expect, it, vi } from "vitest";

describe("lesson wizard client boundary", () => {
  afterEach(() => {
    vi.doUnmock("node:fs");
    vi.doUnmock("node:path");
    vi.doUnmock("node:url");
    vi.resetModules();
  });

  it("loads without Node-only filesystem and URL APIs", async () => {
    vi.doMock("node:fs", () => ({}));
    vi.doMock("node:path", () => ({}));
    vi.doMock("node:url", () => ({}));

    const wizard = await import("../components/wizard/lesson-wizard.js");

    expect(typeof wizard.LessonWizard).toBe("function");
  });
});
