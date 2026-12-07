import { describe, expect, it } from "vitest";

import {
  isRailwayWorkerService,
  parseRailwayWorkerProfile,
  resolveRailwayWorkerProfile,
  shouldBootstrapTextbookOcr,
} from "../../../scripts/railway-service.mjs";

describe("Railway service dispatch", () => {
  it("dispatches the legacy worker and every dedicated *-worker service to the worker app", () => {
    expect(isRailwayWorkerService("worker")).toBe(true);
    expect(isRailwayWorkerService("fast-worker")).toBe(true);
    expect(isRailwayWorkerService("AI-AUTHORING-WORKER")).toBe(true);
    expect(isRailwayWorkerService("web")).toBe(false);
    expect(isRailwayWorkerService("worker-canary")).toBe(false);
  });

  it("bootstraps textbook OCR only for all and textbook profiles", () => {
    expect(shouldBootstrapTextbookOcr("all")).toBe(true);
    expect(shouldBootstrapTextbookOcr("textbook")).toBe(true);
    expect(shouldBootstrapTextbookOcr("fast")).toBe(false);
    expect(shouldBootstrapTextbookOcr("authoring")).toBe(false);
    expect(shouldBootstrapTextbookOcr("media")).toBe(false);
    expect(shouldBootstrapTextbookOcr("render")).toBe(false);
  });

  it("fails a worker build on an invalid profile and defaults an unset profile to all", () => {
    expect(parseRailwayWorkerProfile(undefined)).toBe("all");
    expect(parseRailwayWorkerProfile("")).toBe("all");
    expect(() => parseRailwayWorkerProfile("unknown")).toThrow("invalid WORKER_PROFILE 'unknown'");
  });

  it("requires an explicit profile on dedicated services while preserving the legacy worker default", () => {
    expect(resolveRailwayWorkerProfile("worker", undefined)).toBe("all");
    expect(resolveRailwayWorkerProfile("fast-worker", "fast")).toBe("fast");
    expect(() => resolveRailwayWorkerProfile("fast-worker", undefined))
      .toThrow("WORKER_PROFILE is required for dedicated worker service 'fast-worker'");
  });
});
