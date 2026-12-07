import { describe, expect, it } from "vitest";
import { respondToMaterialDownload, type MaterialDownloadResult } from "../lib/materials/material-download.js";

describe("respondToMaterialDownload", () => {
  it("redirects ready downloads to the signed URL", () => {
    const response = respondToMaterialDownload({ status: "ready", url: "https://storage.test/material.pdf" }, true);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://storage.test/material.pdf");
  });

  it("returns conflict instead of a Storage URL while a requested download is processing", async () => {
    const result: MaterialDownloadResult = { status: "processing" };
    const response = respondToMaterialDownload(result, true);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "not_ready" });
    expect(response.headers.get("location")).toBeNull();
  });

  it("returns stable failures without exposing a Storage URL", async () => {
    const response = respondToMaterialDownload({ status: "failed", errorCode: "no_text_extracted" }, true);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "failed", errorCode: "no_text_extracted" });
    expect(response.headers.get("location")).toBeNull();
  });

  it("keeps the polling response as JSON when download is not requested", async () => {
    const result: MaterialDownloadResult = { status: "processing" };
    const response = respondToMaterialDownload(result, false);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
  });
});
