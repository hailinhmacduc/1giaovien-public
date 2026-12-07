import { describe, expect, it } from "vitest";
import { respondToMaterialPreview, type MaterialPreviewResult } from "../lib/materials/material-preview.js";

describe("respondToMaterialPreview", () => {
  it("returns the stored bytes inline even when extraction is still processing", async () => {
    const response = respondToMaterialPreview({
      status: "ready",
      body: new Blob(["hello"], { type: "text/plain" }),
      filename: "ghi chú.txt",
      mimeType: "text/plain",
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(response.headers.get("content-disposition")).toContain("inline");
    expect(response.headers.get("content-disposition")).toContain("ghi%20ch%C3%BA.txt");
    await expect(response.text()).resolves.toBe("hello");
  });

  it("does not expose a file when the session cannot see the material", async () => {
    const result: MaterialPreviewResult = { status: "not_found" };
    const response = respondToMaterialPreview(result);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "not_found" });
  });
});
