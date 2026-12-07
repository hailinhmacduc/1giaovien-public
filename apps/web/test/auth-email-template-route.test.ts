import { describe, expect, it } from "vitest";

import { GET } from "../app/api/auth/email-template/confirmation/route.js";

describe("GET /api/auth/email-template/confirmation", () => {
  it("returns a Vietnamese, Resend-compatible confirmation template", async () => {
    const response = await GET();
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(html).toContain("Xác minh email của bạn");
    expect(html).toContain("{{ .ConfirmationURL }}");
    expect(html).not.toContain("{{ .Token }}");
    expect(html).not.toContain("Mã xác minh");
    expect(html).toContain("https://1giaovien.example/logo-1giaovien.png");
    expect(html).toContain("background:#ffffff;border-bottom:1px solid #edf0f7;padding:28px 32px;text-align:center;");
    expect(html).not.toContain("background:linear-gradient(135deg,#155eef,#3830b8)");
  });
});
