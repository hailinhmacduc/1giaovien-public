import { describe, expect, it } from "vitest";
import { respondToArtifactDownload } from "../lib/artifacts/download-response.js";

describe("respondToArtifactDownload", () => {
  it("redirects a download request to the freshly signed URL", async () => {
    const response = respondToArtifactDownload({ status: "ready", url: "https://storage.test/fresh.docx" }, true);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://storage.test/fresh.docx");
  });

  it("keeps polling requests as JSON", async () => {
    const response = respondToArtifactDownload({ status: "pending" }, false);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "pending" });
  });
});
