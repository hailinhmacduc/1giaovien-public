import { describe, expect, it } from "vitest";
import type { StoreCardDto, StoreCurrentVersionDto } from "../lib/store/types.js";
import { parseStoreFinalizeUploadInput, parseStoreItemInput, parseStoreQuery, parseStoreUploadInput } from "../lib/store/input.js";
import { parseStoreAdminItemInput } from "../lib/store/admin-service.js";
import { StoreError, storeErrorResponse } from "../lib/store/errors.js";
import { isAllowedZaloUrl, storeLocalDemoAdapterUrl, storePublicObjectUrl } from "../lib/store/urls.js";

describe("Store query contracts", () => {
  it("normalizes the resource catalog filter into template and resource types", () => {
    expect(parseStoreQuery(new URL("https://app.test/api/store/items?q=vong%20quay&type=RESOURCE&page=2"))).toEqual({
      q: "vong quay",
      types: ["TEMPLATE", "RESOURCE"],
      category: null,
      accessType: null,
      page: 2,
      pageSize: 9,
    });
  });

  it("rejects an overlong search instead of widening the query", () => {
    expect(() => parseStoreQuery(new URL(`https://app.test/api/store/items?q=${"a".repeat(101)}`))).toThrow("STORE_INVALID_QUERY");
  });

  it("rejects unknown access values rather than ignoring them", () => {
    expect(() => parseStoreQuery(new URL("https://app.test/api/store/items?access=PAID_FUTURE"))).toThrow("STORE_INVALID_QUERY");
  });

  it("bounds pagination and rejects duplicate scalar filters", () => {
    expect(parseStoreQuery(new URL("https://app.test/api/store/items?page=1001&pageSize=99"))).toMatchObject({ page: 1000, pageSize: 24 });
    expect(() => parseStoreQuery(new URL("https://app.test/api/store/items?type=MINI_APP&type=SERVICE"))).toThrow("STORE_INVALID_QUERY");
  });
});

describe("Store Admin input contracts", () => {
  const item = {
    categoryId: "11111111-1111-1111-1111-111111111111",
    slug: "vong-quay-goi-ten",
    itemType: "MINI_APP",
    accessType: "FREE",
    title: "Vòng quay gọi tên",
    summary: "Chọn học sinh ngẫu nhiên trong lớp.",
    descriptionMarkdown: "# Vòng quay",
    badgeLabel: "Mới",
    tags: [" Toán ", "Toán", "Trò chơi"],
    educationLevels: ["PRIMARY"],
    subjects: ["Toán", "Toán"],
    gradeLevels: ["1", "2", "2"],
    primaryPreviewAssetId: null,
    sortOrder: 3,
  };

  it("accepts a strict item DTO and normalizes unique arrays", () => {
    expect(parseStoreItemInput(item)).toEqual({
      ...item,
      tags: ["Toán", "Trò chơi"],
      educationLevels: ["PRIMARY"],
      subjects: ["Toán"],
      gradeLevels: ["1", "2"],
      priceAmount: 0,
      demoVideoUrl: null,
      websiteUrl: null,
      externalAccessUrl: null,
    });
  });

  it("rejects non-URL-safe slugs and unknown access modes", () => {
    expect(() => parseStoreItemInput({ ...item, slug: "Vòng quay" })).toThrow("STORE_INVALID_INPUT");
    expect(() => parseStoreItemInput({ ...item, accessType: "OTHER" })).toThrow("STORE_INVALID_INPUT");
  });

  it("preserves PAID_FUTURE as an Admin-only draft mode for the publish guard", () => {
    expect(parseStoreItemInput({ ...item, accessType: "PAID_FUTURE" }).accessType).toBe("PAID_FUTURE");
  });

  it("rejects unknown item fields instead of accepting privileged input", () => {
    expect(() => parseStoreItemInput({ ...item, lifecycleState: "PUBLISHED" })).toThrow("STORE_INVALID_INPUT");
  });

  it("normalizes bounded product metadata and defaults omitted optional values", () => {
    // Break caught: a permissive or incomplete schema could accept unsafe metadata, or make old drafts lose their free/null defaults.
    const productMetadata = {
      ...item,
      priceAmount: 250_000,
      demoVideoUrl: " https://www.youtube.com/watch?v=lesson-demo ",
      websiteUrl: " https://example.test/san-pham ",
    };
    expect(parseStoreItemInput(productMetadata)).toMatchObject({
      priceAmount: 250_000,
      demoVideoUrl: "https://www.youtube.com/watch?v=lesson-demo",
      websiteUrl: "https://example.test/san-pham",
    });
    expect(parseStoreAdminItemInput(productMetadata)).toMatchObject({
      priceAmount: 250_000,
      demoVideoUrl: "https://www.youtube.com/watch?v=lesson-demo",
      websiteUrl: "https://example.test/san-pham",
    });
    expect(parseStoreItemInput(item)).toMatchObject({
      priceAmount: 0,
      demoVideoUrl: null,
      websiteUrl: null,
    });
  });

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER, 1_000_000_001])("rejects invalid VND price %p", (priceAmount) => {
    // Break caught: negative, fractional, unsafe, or unbounded metadata could later be misrepresented as a payable price.
    expect(() => parseStoreItemInput({ ...item, priceAmount })).toThrow("STORE_INVALID_INPUT");
  });

  it.each([
    "https://youtube.com/watch?v=lesson-demo",
    "https://www.youtube.com/embed/lesson-demo",
    "https://youtube-nocookie.com/embed/lesson-demo",
    "https://www.youtube-nocookie.com/embed/lesson-demo",
    "https://youtu.be/lesson-demo",
    "https://cdn.example.test/demos/lesson.webm",
    "https://cdn.example.test/demos/lesson.mp4?download=1",
  ])("accepts an allowlisted HTTPS demo video %s", (demoVideoUrl) => {
    // Break caught: changing the external-video allowlist could either prevent approved videos or introduce an arbitrary embed destination.
    expect(parseStoreItemInput({ ...item, demoVideoUrl })).toMatchObject({ demoVideoUrl });
  });

  it.each([
    "http://youtu.be/lesson-demo",
    "https://youtube.com.evil.test/watch?v=lesson-demo",
    "https://youtube.com/",
    "https://evil.test/?next=https://youtu.be/lesson-demo",
    "https://cdn.example.test/demos/lesson.mp4.exe",
    "https://cdn.example.test/demos/lesson.webm/preview",
    "https://project.supabase.co/storage/v1/object/sign/store-private-downloads/lesson.webm?token=secret",
    "https://project.supabase.co/storage/v1/object/%73ign/store-private-downloads/lesson.webm?token=secret",
    "https://project.supabase.co/storage/v1/object/%2573ign/store-private-downloads/lesson.webm?token=secret",
    "https://bucket.s3.amazonaws.com/lesson.webm?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=secret",
    "https://bucket.s3.amazonaws.com/lesson.webm?AWSAccessKeyId=public-key&Expires=1999999999&Signature=secret",
  ])("rejects an unsafe or misleading demo video %s", (demoVideoUrl) => {
    // Break caught: substring URL matching would allow untrusted iframe/link targets.
    expect(() => parseStoreItemInput({ ...item, demoVideoUrl })).toThrow("STORE_INVALID_INPUT");
  });

  it("accepts HTTPS websites and rejects non-HTTPS website URLs", () => {
    // Break caught: website links must remain regular HTTPS destinations, never arbitrary protocols.
    expect(parseStoreItemInput({ ...item, websiteUrl: "https://example.test/gioi-thieu" })).toMatchObject({
      websiteUrl: "https://example.test/gioi-thieu",
    });
    expect(() => parseStoreItemInput({ ...item, websiteUrl: "http://example.test/gioi-thieu" })).toThrow("STORE_INVALID_INPUT");
    expect(() => parseStoreItemInput({ ...item, websiteUrl: "javascript:alert(1)" })).toThrow("STORE_INVALID_INPUT");
    expect(() => parseStoreItemInput({ ...item, websiteUrl: "https://project.supabase.co/storage/v1/object/sign/store-private-downloads/guide.pdf?token=secret" })).toThrow("STORE_INVALID_INPUT");
    expect(() => parseStoreItemInput({ ...item, websiteUrl: "https://project.supabase.co/storage/v1/object/%73ign/store-private-downloads/guide.pdf?token=secret" })).toThrow("STORE_INVALID_INPUT");
    expect(() => parseStoreItemInput({ ...item, websiteUrl: "https://project.supabase.co/storage/v1/object/%2573ign/store-private-downloads/guide.pdf?token=secret" })).toThrow("STORE_INVALID_INPUT");
    expect(() => parseStoreItemInput({ ...item, websiteUrl: "https://bucket.s3.amazonaws.com/guide.pdf?X-Amz-Credential=key&X-Amz-Signature=secret" })).toThrow("STORE_INVALID_INPUT");
    expect(() => parseStoreItemInput({ ...item, websiteUrl: "https://bucket.s3.amazonaws.com/guide.pdf?AWSAccessKeyId=public-key&Expires=1999999999&Signature=secret" })).toThrow("STORE_INVALID_INPUT");
  });

  it("keeps the fragment of an access link, which many shared documents need", () => {
    // Break caught: reusing the website normalizer would drop "#gid=0" and send teachers to the wrong sheet tab.
    expect(parseStoreItemInput({ ...item, externalAccessUrl: " https://docs.google.com/spreadsheets/d/abc123/edit#gid=0 " })).toMatchObject({
      externalAccessUrl: "https://docs.google.com/spreadsheets/d/abc123/edit#gid=0",
    });
    expect(parseStoreAdminItemInput({ ...item, externalAccessUrl: "https://example.test/tro-choi?ban=1" })).toMatchObject({
      externalAccessUrl: "https://example.test/tro-choi?ban=1",
    });
  });

  it.each([
    "http://example.test/tro-choi",
    "javascript:alert(1)",
    "https://project.supabase.co/storage/v1/object/sign/store-private-downloads/guide.pdf?token=secret",
    "https://project.supabase.co/storage/v1/object/%2573ign/store-private-downloads/guide.pdf?token=secret",
    "https://bucket.s3.amazonaws.com/guide.pdf?AWSAccessKeyId=public-key&Expires=1999999999&Signature=secret",
  ])("rejects an unsafe access link %s", (externalAccessUrl) => {
    // Break caught: the CTA navigates teachers straight to this value, so a signed private object must never be storable here.
    expect(() => parseStoreItemInput({ ...item, externalAccessUrl })).toThrow("STORE_INVALID_INPUT");
  });

  it.each([
    ["0900 000 000", "+84900000000"],
    ["84 900 000 000", "+84900000000"],
    ["+1 (202) 555-0123", "+12025550123"],
  ])("normalizes an optional contact phone %s", (phone, expectedPhone) => {
    // Break caught: contact phone must be canonical while the contact object itself remains optional for services.
    const serviceItem = { ...item, itemType: "SERVICE" as const, accessType: "CONTACT" as const };
    expect(parseStoreAdminItemInput({
      ...serviceItem,
      contact: {
        destinationUrl: "https://zalo.me/84901234567",
        buttonLabel: "Liên hệ",
        priceLabel: null,
        turnaroundLabel: null,
        supportHours: null,
        useGlobalFallback: false,
        phone,
      },
    })).toMatchObject({ contact: { phone: expectedPhone } });
    expect(parseStoreAdminItemInput(serviceItem)).not.toHaveProperty("contact");
    expect(parseStoreAdminItemInput({
      ...serviceItem,
      contact: {
        destinationUrl: "https://zalo.me/84901234567",
        buttonLabel: "Liên hệ",
        priceLabel: null,
        turnaroundLabel: null,
        supportHours: null,
        useGlobalFallback: false,
      },
    })).toMatchObject({ contact: { phone: null } });
  });

  it.each(["012345678", "++84900000000", "phone-0900000000", `+${"1".repeat(16)}`])("rejects invalid or overlong contact phone", (phone) => {
    // Break caught: malformed contact data must not reach persistence or error logging as a raw phone value.
    const serviceItem = { ...item, itemType: "SERVICE" as const, accessType: "CONTACT" as const };
    expect(() => parseStoreAdminItemInput({
      ...serviceItem,
      contact: {
        destinationUrl: "https://zalo.me/84901234567",
        buttonLabel: "Liên hệ",
        priceLabel: null,
        turnaroundLabel: null,
        supportHours: null,
        useGlobalFallback: false,
        phone,
      },
    })).toThrow("STORE_INVALID_INPUT");
  });

  it("accepts a bounded upload request and rejects an unsafe filename", () => {
    expect(parseStoreUploadInput({
      itemId: item.categoryId,
      assetKind: "DOWNLOAD",
      filename: "vong-quay.zip",
      mimeType: "application/zip",
      byteSize: 50 * 1024 * 1024,
    })).toEqual({
      itemId: item.categoryId,
      assetKind: "DOWNLOAD",
      filename: "vong-quay.zip",
      mimeType: "application/zip",
      byteSize: 50 * 1024 * 1024,
    });
    expect(() => parseStoreUploadInput({
      itemId: item.categoryId,
      assetKind: "DOWNLOAD",
      filename: "../escape.zip",
      mimeType: "application/zip",
      byteSize: 1,
    })).toThrow("STORE_INVALID_INPUT");
  });
});

describe("Store URL and error safety", () => {
  it("allows only an exact HTTPS Zalo destination with a non-root path", () => {
    expect(isAllowedZaloUrl("https://zalo.me/84901234567")).toBe(true);
    expect(isAllowedZaloUrl("https://evil.test/?next=https://zalo.me/1")).toBe(false);
    expect(isAllowedZaloUrl("http://zalo.me/84901234567")).toBe(false);
    expect(isAllowedZaloUrl("https://zalo.me.evil.test/84901234567")).toBe(false);
    expect(isAllowedZaloUrl("https://zalo.me:444/84901234567")).toBe(false);
    expect(isAllowedZaloUrl("https://user:secret@example.test/84901234567")).toBe(false);
    expect(isAllowedZaloUrl("https://zalo.me/84901234567#redirect")).toBe(false);
    expect(isAllowedZaloUrl("https://zalo.me/")).toBe(false);
  });

  it("constructs a public URL from an allowlisted bucket and encoded path segments", () => {
    expect(storePublicObjectUrl("https://supabase.test", "store-demo-bundles", "item/version/index.html")).toBe(
      "https://supabase.test/storage/v1/object/public/store-demo-bundles/item/version/index.html",
    );
    expect(storePublicObjectUrl("https://supabase.test/", "store-public-previews", "item one/ảnh bìa.webp")).toBe(
      "https://supabase.test/storage/v1/object/public/store-public-previews/item%20one/%E1%BA%A3nh%20b%C3%ACa.webp",
    );
    expect(storePublicObjectUrl("http://127.0.0.1:54321", "store-public-previews", "item/cover.webp")).toBe(
      "http://127.0.0.1:54321/storage/v1/object/public/store-public-previews/item/cover.webp",
    );
    expect(storePublicObjectUrl("http://[::1]:54321", "store-public-previews", "item/cover.webp")).toBe(
      "http://[::1]:54321/storage/v1/object/public/store-public-previews/item/cover.webp",
    );
    expect(() => storePublicObjectUrl("http://localhost:54321", "store-public-previews", "item/cover.webp")).toThrow("STORE_INVALID_PUBLIC_OBJECT");
    expect(() => storePublicObjectUrl("http://127.0.0.1.example.test:54321", "store-public-previews", "item/cover.webp")).toThrow("STORE_INVALID_PUBLIC_OBJECT");
    expect(() => storePublicObjectUrl("http://user:secret@127.0.0.1:54321", "store-public-previews", "item/cover.webp")).toThrow("STORE_INVALID_PUBLIC_OBJECT");
    expect(() => storePublicObjectUrl("http://127.0.0.1:8000", "store-public-previews", "item/cover.webp")).toThrow("STORE_INVALID_PUBLIC_OBJECT");
    expect(() => storePublicObjectUrl("http://supabase.test", "store-public-previews", "item/cover.webp")).toThrow("STORE_INVALID_PUBLIC_OBJECT");
    expect(() => storePublicObjectUrl("https://supabase.test", "store-private-downloads" as never, "private/file.zip")).toThrow("STORE_INVALID_PUBLIC_OBJECT");
    expect(() => storePublicObjectUrl("https://supabase.test", "store-demo-bundles", "item/../index.html")).toThrow("STORE_INVALID_PUBLIC_OBJECT");
  });

  it("builds the local MIME adapter only from an exact literal-loopback request Host and pinned Storage URL", () => {
    const request = new Request("http://localhost:3100/api/store/items/item/demo-open", {
      headers: { host: "127.0.0.1:3100", origin: "http://127.0.0.1:3100" },
    });
    expect(storeLocalDemoAdapterUrl(
      request,
      "http://127.0.0.1:54321/storage/v1/object/public/store-demo-bundles/item/version/index.html",
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    )).toBe("http://127.0.0.1:3100/store-demo/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/index.html");

    for (const host of ["localhost:3100", "127.0.0.1.example.test:3100", "user:secret@127.0.0.1:3100", "127.0.0.1:3000", "127.0.0.1:3100?next=evil.test", "127.0.0.1:3100#@evil.test"]) {
      expect(storeLocalDemoAdapterUrl(new Request("http://localhost:3100/api", { headers: { host } }), "http://127.0.0.1:54321/object", "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222")).toBeNull();
    }
  });

  it("returns stable client-safe Store errors", () => {
    expect(storeErrorResponse(new StoreError("STORE_PRO_REQUIRED", "Nâng cấp Pro."))).toEqual({
      error: { code: "STORE_PRO_REQUIRED", message: "Nâng cấp Pro." },
    });
  });

  it("uses a fixed generic response for unknown failures and never serializes details", () => {
    expect(storeErrorResponse(new Error("postgres failed for store-private-downloads/item/file.zip"))).toEqual({
      error: { code: "STORE_INTERNAL_ERROR", message: "Đã xảy ra lỗi. Vui lòng thử lại sau." },
    });
    expect(storeErrorResponse(new StoreError("STORE_INVALID_INPUT", "Dữ liệu không hợp lệ.", {
      objectPath: "store-private-downloads/item/file.zip",
      token: "secret-token",
    }))).toEqual({
      error: { code: "STORE_INVALID_INPUT", message: "Dữ liệu không hợp lệ." },
    });
  });
});

describe("teacher Store DTO privacy", () => {
  it("excludes PAID_FUTURE from public card access and only permits compatibility origins", () => {
    const access: StoreCardDto["accessType"] = "FREE";
    expect(access).toBe("FREE");

    // @ts-expect-error PAID_FUTURE is a draft-only access mode and cannot enter a teacher card.
    const paidFutureAccess: StoreCardDto["accessType"] = "PAID_FUTURE";
    void paidFutureAccess;

    const compatibility: StoreCurrentVersionDto["compatibility"] = {
      allowedConnectOrigins: ["https://api.example.test"],
    };
    expect(compatibility).toEqual({ allowedConnectOrigins: ["https://api.example.test"] });

    const forbiddenCompatibility: StoreCurrentVersionDto["compatibility"] = {
      allowedConnectOrigins: [],
      // @ts-expect-error Private paths cannot enter a teacher-facing compatibility DTO.
      objectPath: "store-private-downloads/item/version/source.zip",
    };
    void forbiddenCompatibility;
  });
});

describe("Store finalize input", () => {
  it("normalizes a strict server-allocated version descriptor", () => {
    // Break caught: allowing a client version id/number/status/path would let callers alias published metadata.
    expect(parseStoreFinalizeUploadInput({
      version: {
        versionLabel: " 1.2.0 ",
        releaseNotes: "  Bản ổn định  ",
        offlineSupported: true,
        requiresInternet: true,
        recommendedBrowser: " Chrome 120+ ",
        allowedConnectOrigins: ["https://api.example.test", "https://cdn.example.test:8443"],
      },
    })).toEqual({
      version: {
        versionLabel: "1.2.0",
        releaseNotes: "Bản ổn định",
        offlineSupported: true,
        requiresInternet: true,
        recommendedBrowser: "Chrome 120+",
        allowedConnectOrigins: ["https://api.example.test", "https://cdn.example.test:8443"],
      },
    });
  });

  it("accepts version null for preview/banner finalization", () => {
    // Break caught: forcing a version for a non-download asset creates orphan release rows.
    expect(parseStoreFinalizeUploadInput({ version: null })).toEqual({ version: null });
  });

  it.each([
    { version: null, versionId: "22222222-2222-4222-8222-222222222222" },
    { version: { versionLabel: "1", releaseNotes: null, offlineSupported: null, requiresInternet: false, recommendedBrowser: null, allowedConnectOrigins: [], status: "PUBLISHED" } },
    { version: { versionLabel: "1", releaseNotes: null, offlineSupported: null, requiresInternet: false, recommendedBrowser: null, allowedConnectOrigins: ["http://api.example.test"] } },
    { version: { versionLabel: "1", releaseNotes: null, offlineSupported: null, requiresInternet: false, recommendedBrowser: null, allowedConnectOrigins: ["https://api.example.test/path"] } },
  ])("rejects client authority or invalid compatibility from %#", (input) => {
    // Break caught: permissive parsing would let a client control immutable/version or CSP authority.
    expect(() => parseStoreFinalizeUploadInput(input)).toThrowError(expect.objectContaining({ code: "STORE_INVALID_INPUT" }));
  });
});
