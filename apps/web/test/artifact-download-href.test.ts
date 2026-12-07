import { describe, expect, it } from "vitest";
import { buildArtifactDownloadHref } from "../lib/artifacts/download-href.js";

describe("buildArtifactDownloadHref", () => {
  it("returns a stable first-party download endpoint instead of a short-lived storage URL", () => {
    expect(buildArtifactDownloadHref("artifact-123")).toBe("/api/artifacts/artifact-123/download?download=1");
  });
});
