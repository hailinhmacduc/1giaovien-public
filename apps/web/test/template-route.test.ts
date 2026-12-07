import { describe, expect, it } from "vitest";
import { templatePatchErrorResponse } from "../lib/templates/template-route-response.js";
import { TemplateAuthorizationError } from "../lib/templates/template-service.js";

describe("PATCH /api/templates/[id] response mapping", () => {
  it("maps an RLS update permission denial to stable not_found instead of internal_error", async () => {
    const response = templatePatchErrorResponse(new TemplateAuthorizationError());

    expect(response?.status).toBe(404);
    await expect(response?.json()).resolves.toEqual({ error: "not_found" });
  });
});
