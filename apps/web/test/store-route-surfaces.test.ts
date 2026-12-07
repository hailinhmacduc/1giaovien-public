import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { createStoreMiniAppZip, STORE_MINI_APP_ZIP_SHA256 } from "../e2e/fixtures/store-mini-app.js";

const webRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");

describe("Store route surfaces", () => {
  it("keeps teacher Store home and detail routes inside the light storefront shell", () => {
    for (const route of ["app/(storefront)/store/page.tsx", "app/(storefront)/store/[slug]/page.tsx"]) {
      expect(existsSync(resolve(webRoot, route)), `missing ${route}`).toBe(true);
    }

    const detail = readFileSync(resolve(webRoot, "app/(storefront)/store/[slug]/page.tsx"), "utf8");
    expect(detail).toContain("createServerSupabase");
    expect(detail).toContain("getStoreItemDetail");
  });

  it("keeps the storefront shell lighter than the teacher app shell", () => {
    // Break caught: mounting the storefront back inside AppShell re-adds the
    // sidebar, workspace bootstrap and persisted query cache the design removes.
    const layout = readFileSync(resolve(webRoot, "app/(storefront)/layout.tsx"), "utf8");
    expect(layout).toContain("StorefrontAuthProvider");
    expect(layout).not.toContain("AppShell");
    expect(layout).not.toContain("ensureUserWorkspace");
    expect(layout).not.toContain("AppQueryProvider");
  });

  it("keeps service contact on the measured server redirect surface", () => {
    for (const route of ["app/store/contact/route.ts", "app/store/items/[id]/contact/route.ts"]) {
      const source = readFileSync(resolve(webRoot, route), "utf8");
      expect(source).toContain("Referrer-Policy");
      expect(source).toContain("no-referrer");
    }
  });

  it("keeps the loopback-only demo MIME adapter unavailable on non-local Storage", () => {
    const source = readFileSync(resolve(webRoot, "app/store-demo/[itemId]/[versionId]/[...assetPath]/route.ts"), "utf8");
    expect(source).toContain("storeLocalAppOrigin(request)");
    expect(source).toContain("isStoreStorageBaseUrl(baseUrl)");
    expect(source).toContain('redirect: "manual"');
    expect(source).toContain('"X-Content-Type-Options": "nosniff"');
    expect(source).toContain('"Content-Security-Policy": "sandbox allow-scripts"');
    expect(source).toContain("safeSegments(assetPath)");
  });
});

describe("deterministic Store Mini App ZIP", () => {
  it("generates the locked four-file browser fixture", async () => {
    // Break caught: fixture byte drift can hide ZIP validation or browser-demo regressions.
    const first = await createStoreMiniAppZip();
    const second = await createStoreMiniAppZip();
    const archive = await JSZip.loadAsync(first);

    expect(first.equals(second)).toBe(true);
    expect(Object.keys(archive.files).sort()).toEqual(["HUONG-DAN.txt", "app.js", "index.html", "style.css"]);
    expect(await archive.file("index.html")?.async("string")).toContain("data-store-fixture");
    expect(createHash("sha256").update(first).digest("hex")).toBe(STORE_MINI_APP_ZIP_SHA256);
  });
});
