import { describe, expect, it } from "vitest";
import { respondToDerivativeDownload } from "../lib/derivatives/derivative-download.js";

describe("derivative download response", () => {
  it("returns polling JSON while queued", async () => {
    const response = respondToDerivativeDownload({ status: "queued" }, false);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "queued" });
  });

  it("redirects only on explicit download", () => {
    const response = respondToDerivativeDownload({ status: "ready", kind: "slide", content: {}, answerKey: null, url: "https://storage.test/signed" }, true);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://storage.test/signed");
  });

  it("does not expose a file boundary before all ready metadata exists", async () => {
    const response = respondToDerivativeDownload({ status: "not_ready", errorCode: "ready_metadata_incomplete" }, true);
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "file_not_ready", errorCode: "ready_metadata_incomplete" });
  });
});
