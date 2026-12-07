// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { StoreItemDetailDto } from "../lib/store/types.js";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { StoreActions } from "../components/store/store-actions.js";
import { StoreDescription } from "../components/store/store-description.js";
import { StoreDetailPage } from "../components/store/store-detail-page.js";

const miniAppFixture: StoreItemDetailDto = {
  id: "item-1",
  slug: "vong-quay-goi-ten",
  itemType: "MINI_APP",
  accessType: "FREE",
  title: "Vòng quay gọi tên",
  summary: "Chọn ngẫu nhiên học sinh trong lớp.",
  badgeLabel: "Mới",
  tags: ["Tiểu học"],
  previewUrl: "https://public.example.test/vong-quay.webp",
  galleryUrls: [],
  downloadCount: 24,
  descriptionMarkdown: "**Tương tác trong lớp**",
  currentVersion: {
    id: "version-1",
    label: "1.0.0",
    fileFormat: "zip",
    offlineSupported: true,
    requiresInternet: false,
    recommendedBrowser: "Chrome",
    compatibility: { allowedConnectOrigins: [] },
  },
  contact: null,
  relatedItems: [],
  capabilities: { canPreview: false, canDemo: true, canDownload: true, canOpenExternal: false, requiresUpgrade: false, canContact: false },
};

const proLockedFixture: StoreItemDetailDto = {
  ...miniAppFixture,
  id: "item-2",
  slug: "mini-app-pro",
  accessType: "PRO_INCLUDED",
  title: "Mini App Pro",
  capabilities: { canPreview: false, canDemo: true, canDownload: false, canOpenExternal: false, requiresUpgrade: true, canContact: false },
};

const resourceFixture: StoreItemDetailDto = {
  ...miniAppFixture,
  id: "resource-1",
  slug: "ke-hoach-bai-day",
  itemType: "RESOURCE",
  title: "Kế hoạch bài dạy",
  capabilities: { canPreview: true, canDemo: false, canDownload: true, canOpenExternal: false, requiresUpgrade: false, canContact: false },
};

const serviceFixture: StoreItemDetailDto = {
  ...miniAppFixture,
  id: "service-1",
  slug: "thiet-ke-slide",
  itemType: "SERVICE",
  accessType: "CONTACT",
  title: "Thiết kế slide",
  capabilities: { canPreview: false, canDemo: false, canDownload: false, canOpenExternal: false, requiresUpgrade: false, canContact: true },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Store detail", () => {
  it("prioritizes the above-the-fold detail preview image", () => {
    // Break caught: a non-priority hero preview triggers a Next.js LCP warning
    // in a fresh browser session and fails the rendered console gate.
    render(<StoreDetailPage item={miniAppFixture} relatedItems={[]} />);

    const preview = document.querySelector('img[src*="vong-quay.webp"]');
    expect(preview?.getAttribute("loading")).toBeNull();
  });

  it("does not render a demo action or embedded frame in product details", () => {
    // Break caught: retaining the known-broken demo embed keeps a second, unreliable way into a product.
    render(<StoreDetailPage item={miniAppFixture} relatedItems={[]} />);

    expect(screen.queryByRole("button", { name: "Xem demo" })).toBeNull();
    expect(screen.queryByTitle("Demo Vòng quay gọi tên")).toBeNull();
  });

  it("renders an upgrade link instead of a download action for a locked Pro item", () => {
    // Break caught: exposing a download affordance for a locked item would imply access the server will deny.
    render(<StoreActions item={proLockedFixture} />);

    expect(screen.getByRole("link", { name: "Nâng cấp Pro" }).getAttribute("href")).toContain("/pricing?source=store");
    expect(screen.queryByRole("button", { name: "Tải về" })).toBeNull();
  });

  it("lets a buyer look through every picture without leaving the top of the page", () => {
    // Break caught: extra product pictures were only reachable in a card far below the fold, so a buyer
    // deciding at the top of the page never saw them.
    render(<StoreDetailPage item={{
      ...miniAppFixture,
      previewUrl: "https://public.example.test/anh-bia.webp",
      galleryUrls: ["https://public.example.test/anh-2.webp", "https://public.example.test/anh-3.webp"],
    }} relatedItems={[]} />);

    const thumbnails = screen.getAllByRole("button", { name: /^Ảnh \d+$/u });
    expect(thumbnails).toHaveLength(3);
    expect(screen.getByTestId("store-detail-main-image").getAttribute("src")).toContain("anh-bia.webp");

    fireEvent.click(thumbnails[2]!);
    expect(screen.getByTestId("store-detail-main-image").getAttribute("src")).toContain("anh-3.webp");
  });

  it("shows no thumbnail row for a product with a single picture", () => {
    render(<StoreDetailPage item={{ ...miniAppFixture, previewUrl: "https://public.example.test/anh-bia.webp", galleryUrls: [] }} relatedItems={[]} />);

    expect(screen.queryByRole("button", { name: /^Ảnh \d+$/u })).toBeNull();
  });

  it("does not expose software-release version or ZIP-use instructions in product detail", () => {
    render(<StoreDetailPage item={miniAppFixture} relatedItems={[]} />);

    expect(screen.queryByText("Hướng dẫn tải mini app HTML")).toBeNull();
    expect(screen.queryByText("Phiên bản hiện tại")).toBeNull();
  });

  it("renders Markdown as sanitized content without enabling embedded HTML", () => {
    // Break caught: enabling raw HTML in Store copy would let catalog content execute script in the teacher app.
    render(<StoreDescription markdown={"<script>alert(1)</script>\n\n**An toàn**"} />);

    expect(document.querySelector("script")).toBeNull();
    expect(screen.getByText("An toàn")).toBeTruthy();
  });

  it("renders only approved product website, phone, and YouTube metadata", () => {
    // Break caught: a detail surface that renders DTO strings directly can become an unsafe external-link or iframe sink.
    render(<StoreDetailPage item={{
      ...miniAppFixture,
      priceAmount: 125_000,
      websiteUrl: "https://example.edu.vn/product",
      phone: "+84900000000",
      demoVideoUrl: "https://youtu.be/product-demo",
      contact: {
        destinationUrl: null,
        buttonLabel: null,
        phone: "+84900000000",
        websiteUrl: "https://example.edu.vn/product",
        priceLabel: null,
        turnaroundLabel: null,
        supportHours: null,
      },
    }} relatedItems={[]} />);

    // The price now appears twice on purpose: once in the item header, once in the purchase card.
    expect(screen.getAllByText("125.000 ₫").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Trang web sản phẩm" }).getAttribute("href")).toBe("https://example.edu.vn/product");
    expect(screen.getAllByRole("link", { name: "Gọi +84900000000" })[0]?.getAttribute("href")).toBe("tel:+84900000000");
    expect(screen.getByTitle("Video giới thiệu Vòng quay gọi tên").getAttribute("src")).toBe("https://www.youtube-nocookie.com/embed/product-demo");
  });

  it("states the price the way a shop does: amount, free, or quoted on request", () => {
    // Break caught: a service with price_amount 0 was labelled "Miễn phí", promising free work that
    // is actually quoted per job.
    const { rerender } = render(<StoreDetailPage item={{ ...miniAppFixture, priceAmount: 50_000 }} relatedItems={[]} />);
    expect(screen.getAllByText("50.000 ₫").length).toBeGreaterThan(0);

    rerender(<StoreDetailPage item={{ ...miniAppFixture, priceAmount: 0 }} relatedItems={[]} />);
    expect(screen.getByText("Miễn phí")).toBeTruthy();

    rerender(<StoreDetailPage item={{ ...serviceFixture, priceAmount: 0 }} relatedItems={[]} />);
    expect(screen.getByText("Liên hệ để báo giá")).toBeTruthy();
    expect(screen.queryByText("Miễn phí")).toBeNull();
  });

  it("sells a priced Mini Game through contact instead of offering a free download", () => {
    // Break caught: a 50.000 đ product whose access mode is FREE was handing the file over for nothing.
    render(<StoreActions item={{
      ...miniAppFixture,
      priceAmount: 50_000,
      capabilities: { ...miniAppFixture.capabilities, canDownload: false, canContact: true },
      contact: { destinationUrl: "https://zalo.me/84901234567", buttonLabel: null, phone: "+84900000000", websiteUrl: null, priceLabel: null, turnaroundLabel: null, supportHours: null },
    }} />);

    expect(screen.queryByRole("button", { name: "Tải về" })).toBeNull();
    expect(screen.getByRole("link", { name: "Liên hệ để mua" }).getAttribute("href")).toBe("/store/items/vong-quay-goi-ten/contact");
    expect(screen.getByText("Mua tiện ích")).toBeTruthy();
  });

  it("offers a link-delivered product through \"Truy cập ngay\" instead of a download", () => {
    // Break caught: a product that lives at a URL had no CTA at all, so the detail page looked broken next to its own description.
    render(<StoreActions item={{
      ...miniAppFixture,
      externalAccessUrl: "https://docs.google.com/spreadsheets/d/abc123/edit#gid=0",
      capabilities: { ...miniAppFixture.capabilities, canDownload: false, canOpenExternal: true },
    }} />);

    const cta = screen.getByRole("link", { name: "Truy cập ngay" });
    expect(cta.getAttribute("href")).toBe("https://docs.google.com/spreadsheets/d/abc123/edit#gid=0");
    expect(cta.getAttribute("target")).toBe("_blank");
    expect(cta.getAttribute("rel")).toContain("noreferrer");
    expect(screen.queryByRole("button", { name: "Tải về" })).toBeNull();
  });

  it("shows both ways in when a product ships a file and a link", () => {
    render(<StoreActions item={{
      ...miniAppFixture,
      externalAccessUrl: "https://example.test/tro-choi",
      capabilities: { ...miniAppFixture.capabilities, canDownload: true, canOpenExternal: true },
    }} />);

    expect(screen.getByRole("button", { name: "Tải về" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Truy cập ngay" })).toBeTruthy();
  });

  it("keeps the access CTA out of a priced item that the server has already gated", () => {
    // Break caught: the client must never rebuild the button from a URL the server withheld.
    render(<StoreActions item={{
      ...miniAppFixture,
      priceAmount: 200_000,
      externalAccessUrl: null,
      capabilities: { ...miniAppFixture.capabilities, canDownload: false, canOpenExternal: false, canContact: true },
      contact: { destinationUrl: "https://zalo.me/84901234567", buttonLabel: null, phone: null, websiteUrl: null, priceLabel: null, turnaroundLabel: null, supportHours: null },
    }} />);

    expect(screen.queryByRole("link", { name: "Truy cập ngay" })).toBeNull();
    expect(screen.getByRole("link", { name: "Liên hệ để mua" })).toBeTruthy();
  });

  it("tells a buyer what to do when a priced item has no contact channel at all", () => {
    // Break caught: hiding the download without offering a way to buy leaves a dead purchase card.
    render(<StoreActions item={{
      ...miniAppFixture,
      priceAmount: 50_000,
      capabilities: { ...miniAppFixture.capabilities, canDownload: false, canContact: false },
      contact: null,
    }} />);

    expect(screen.queryByRole("button", { name: "Tải về" })).toBeNull();
    expect(screen.getByText(/chưa cung cấp kênh liên hệ/u)).toBeTruthy();
  });

  it("groups the published product's Zalo, phone, website, and support details together", () => {
    // Break caught: product-level contact fields can save in Admin but remain invisible to teachers on the detail page.
    render(<StoreDetailPage item={{
      ...miniAppFixture,
      contact: {
        destinationUrl: "https://zalo.me/0900000000",
        buttonLabel: "Nhắn Zalo với cô Lan",
        phone: "+84900000000",
        websiteUrl: "https://example.edu.vn/product",
        priceLabel: "Liên hệ để nhận báo giá",
        turnaroundLabel: "Phản hồi trong 1 ngày",
        supportHours: "08:00 – 20:00",
      },
    }} relatedItems={[]} />);

    expect(screen.getByRole("heading", { name: "Thông tin liên hệ" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nhắn Zalo với cô Lan" }).getAttribute("href")).toBe("https://zalo.me/0900000000");
    expect(screen.getAllByRole("link", { name: "Gọi +84900000000" })[0]?.getAttribute("href")).toBe("tel:+84900000000");
    expect(screen.getByRole("link", { name: "Trang web sản phẩm" }).getAttribute("href")).toBe("https://example.edu.vn/product");
    expect(screen.getByText("Liên hệ để nhận báo giá")).toBeTruthy();
    expect(screen.getByText("Phản hồi trong 1 ngày")).toBeTruthy();
    expect(screen.getByText("08:00 – 20:00")).toBeTruthy();
  });

  it("renders an approved direct video as a new-tab link rather than an executable media sink", () => {
    // Break caught: direct video URLs need the same HTTPS allowlist without granting an embedded document extra privileges.
    render(<StoreDescription markdown="" demoVideoUrl="https://cdn.example.test/videos/product.webm" />);

    const video = screen.getByRole("link", { name: "Xem video giới thiệu" });
    expect(video.getAttribute("href")).toBe("https://cdn.example.test/videos/product.webm");
    expect(video.getAttribute("target")).toBe("_blank");
    expect(video.getAttribute("rel")).toBe("noreferrer");
  });

  it("omits absent or unsafe product metadata without changing the measured Zalo CTA", () => {
    // Break caught: legacy unsafe values must not reach an anchor or iframe, and metadata rendering must not bypass the controlled contact route.
    const { rerender } = render(<StoreDetailPage item={{ ...serviceFixture, priceAmount: 0 }} relatedItems={[]} />);

    // A contact-only service carries no listed amount; it is quoted, not free.
    expect(screen.getByText("Liên hệ để báo giá")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Trang web sản phẩm" })).toBeNull();
    expect(screen.queryByTitle("Video giới thiệu Thiết kế slide")).toBeNull();

    rerender(<StoreDetailPage item={{
      ...serviceFixture,
      priceAmount: 0,
      websiteUrl: "https://project.supabase.co/object/sign/store-private-downloads/guide.pdf?token=secret",
      phone: "not a phone",
      demoVideoUrl: "https://bucket.s3.amazonaws.com/demo.mp4?X-Amz-Credential=key&X-Amz-Signature=secret",
    }} relatedItems={[]} />);

    expect(screen.queryByRole("link", { name: "Trang web sản phẩm" })).toBeNull();
    expect(screen.queryByRole("link", { name: "not a phone" })).toBeNull();
    expect(screen.queryByTitle("Video giới thiệu Thiết kế slide")).toBeNull();
    expect(screen.queryByRole("link", { name: "Xem video giới thiệu" })).toBeNull();
    expect(screen.getByRole("link", { name: "Liên hệ qua Zalo" }).getAttribute("href")).toBe("/store/items/thiet-ke-slide/contact");
  });

  it("omits double-encoded private routes and Signature V2 metadata at render time", () => {
    // Break caught: a poisoned legacy DTO must still be sanitized by the final customer-facing render boundary.
    render(<StoreDetailPage item={{
      ...serviceFixture,
      websiteUrl: "https://project.supabase.co/storage/v1/object/%2573ign/store-private-downloads/guide.pdf?token=secret",
      demoVideoUrl: "https://bucket.s3.amazonaws.com/demo.mp4?AWSAccessKeyId=public-key&Expires=1999999999&Signature=secret",
    }} relatedItems={[]} />);

    expect(screen.queryByRole("link", { name: "Trang web sản phẩm" })).toBeNull();
    expect(screen.queryByTitle("Video giới thiệu Thiết kế slide")).toBeNull();
    expect(screen.queryByRole("link", { name: "Xem video giới thiệu" })).toBeNull();
  });

  it("omits the Zalo action for a contactless service detail while keeping the item viewable", () => {
    // Break caught: capability false must suppress the route link without hiding the published Service detail.
    render(<StoreDetailPage item={{ ...serviceFixture, capabilities: { ...serviceFixture.capabilities, canContact: false } }} relatedItems={[]} />);

    expect(screen.getByRole("heading", { name: "Thiết kế slide" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Liên hệ qua Zalo" })).toBeNull();
  });

  it("retries an ambiguous download network failure once with the same idempotency key", async () => {
    // Break caught: regenerating the action key after a dropped response can double-count a teacher download.
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("network interrupted"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: "https://download.example.test/item.zip" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", { randomUUID: vi.fn(() => "11111111-1111-4111-8111-111111111111") });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<StoreActions item={miniAppFixture} />);

    fireEvent.click(screen.getByRole("button", { name: "Tải về" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls.map((call) => new Headers(call[1]?.headers).get("Idempotency-Key"))).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "11111111-1111-4111-8111-111111111111",
    ]);
  });

  it("does not retry a definite HTTP download rejection", async () => {
    // Break caught: retrying a server rejection can duplicate a denied or failed fulfillment attempt.
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", { randomUUID: vi.fn(() => "11111111-1111-4111-8111-111111111111") });
    render(<StoreActions item={miniAppFixture} />);

    fireEvent.click(screen.getByRole("button", { name: "Tải về" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Không thể chuẩn bị tệp tải về"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops after two ambiguous download failures with one idempotency key", async () => {
    // Break caught: more than one retry may create unnecessary duplicate download requests after an outage.
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("network interrupted"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", { randomUUID: vi.fn(() => "11111111-1111-4111-8111-111111111111") });
    render(<StoreActions item={miniAppFixture} />);

    fireEvent.click(screen.getByRole("button", { name: "Tải về" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Không thể chuẩn bị tệp tải về"));
    expect(fetchMock.mock.calls.map((call) => new Headers(call[1]?.headers).get("Idempotency-Key"))).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "11111111-1111-4111-8111-111111111111",
    ]);
  });

  it("rejects an invalid download URL without navigating", async () => {
    // Break caught: navigating to a malformed or non-HTTPS fulfillment URL leaks control outside the approved download target.
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ url: "javascript:alert(1)" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", { randomUUID: vi.fn(() => "11111111-1111-4111-8111-111111111111") });
    const navigationError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<StoreActions item={miniAppFixture} />);

    fireEvent.click(screen.getByRole("button", { name: "Tải về" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Không thể chuẩn bị tệp tải về"));
    expect(navigationError).not.toHaveBeenCalled();
  });

  it.each([
    ["a cross-origin URL", "https://evil.example.test/pricing?source=store"],
    ["a near-match path", "/pricing-plus?source=store"],
  ])("rejects upgrade navigation to %s", async (_label, href) => {
    // Break caught: accepting a non-canonical pricing destination turns the recorded upgrade CTA into an open redirect.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ href }), { status: 200 })));
    const navigationError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<StoreActions item={proLockedFixture} />);

    fireEvent.click(screen.getByRole("link", { name: "Nâng cấp Pro" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Không thể mở trang nâng cấp"));
    expect(navigationError).not.toHaveBeenCalled();
  });

  it("shows a preview target only after the preview action returns an HTTPS URL", async () => {
    // Break caught: rendering a resource preview before its measured request resolves bypasses the preview event path.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ url: "https://preview.example.test/resource.pdf" }), { status: 200 })));
    render(<StoreDetailPage item={resourceFixture} relatedItems={[]} />);

    fireEvent.click(screen.getByRole("button", { name: "Xem trước" }));

    expect((await screen.findByRole("link", { name: "Mở bản xem trước" })).getAttribute("href")).toBe("https://preview.example.test/resource.pdf");
  });

  it("renders service contact as a native controlled-route anchor", () => {
    // Break caught: changing the service CTA to a client redirect would skip the measured server contact route.
    render(<StoreActions item={serviceFixture} />);

    const contact = screen.getByRole("link", { name: "Liên hệ qua Zalo" });
    expect(contact.tagName).toBe("A");
    expect(contact.getAttribute("href")).toBe("/store/items/thiet-ke-slide/contact");
  });

  it("uses the product phone as a direct call action when no Zalo URL is configured", () => {
    // Break caught: a phone-only seller must not be forced through a missing Zalo contact route.
    render(<StoreActions item={{
      ...serviceFixture,
      capabilities: { ...serviceFixture.capabilities, canContact: false },
      contact: {
        destinationUrl: null,
        buttonLabel: null,
        phone: "+84900000000",
        websiteUrl: null,
        priceLabel: null,
        turnaroundLabel: null,
        supportHours: null,
      },
    }} />);

    expect(screen.getByRole("link", { name: "Gọi +84900000000" }).getAttribute("href")).toBe("tel:+84900000000");
    expect(screen.queryByRole("link", { name: "Liên hệ qua Zalo" })).toBeNull();
  });

  it("does not offer a preview endpoint to a Mini App even if a malformed DTO advertises it", () => {
    // Break caught: a client action derived only from a malformed capability flag can call the preview endpoint for a Mini App.
    render(<StoreActions item={{ ...miniAppFixture, capabilities: { ...miniAppFixture.capabilities, canPreview: true } }} />);

    expect(screen.queryByRole("button", { name: "Xem trước" })).toBeNull();
  });

  it("allows a Service DTO to expose its native contact CTA and an optional attachment download", () => {
    // Break caught: services may sell a downloadable deliverable; only demo, preview, and unrelated upgrades stay unavailable.
    render(<StoreActions item={{ ...serviceFixture, capabilities: { canPreview: true, canDemo: true, canDownload: true, canOpenExternal: false, requiresUpgrade: true, canContact: true } }} />);

    expect(screen.getByRole("link", { name: "Liên hệ qua Zalo" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Xem demo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Xem trước" })).toBeNull();
    expect(screen.getByRole("button", { name: "Tải về" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Nâng cấp Pro" })).toBeNull();
  });

  it("renders download rather than upgrade for an unlocked Pro capability", () => {
    // Break caught: retaining the upgrade CTA after the server grants Pro hides an entitled download.
    render(<StoreActions item={{ ...proLockedFixture, capabilities: { ...proLockedFixture.capabilities, canDownload: true, requiresUpgrade: false } }} />);

    expect(screen.getByRole("button", { name: "Tải về" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Nâng cấp Pro" })).toBeNull();
  });
  it("does not promise licence or support terms on the seller's behalf", () => {
    // Break caught: the purchase card hardcoded "sử dụng vĩnh viễn", "hỗ trợ 24/7"
    // and "đã kiểm duyệt" for every item — shown next to a recurring "Nâng cấp Pro"
    // button, and contradicting the seller's own "Giờ hỗ trợ" row on the same page.
    render(<StoreActions item={{ ...proLockedFixture, priceAmount: 50_000 }} />);

    const card = screen.getByRole("region", { name: "Thao tác tiện ích" });
    expect(card.textContent).not.toMatch(/vĩnh viễn/iu);
    expect(card.textContent).not.toMatch(/24\/7/u);
    expect(card.textContent).not.toMatch(/kiểm duyệt/iu);
  });

  it("states only the assurances the server's capabilities actually support", () => {
    const { rerender } = render(<StoreActions item={miniAppFixture} />);
    expect(screen.getByText("Tải trực tiếp trên 1GIAOVIEN")).toBeTruthy();
    expect(screen.queryByText("Đã bao gồm trong gói Pro")).toBeNull();

    rerender(<StoreActions item={proLockedFixture} />);
    expect(screen.getByText("Đã bao gồm trong gói Pro")).toBeTruthy();
    expect(screen.queryByText("Tải trực tiếp trên 1GIAOVIEN")).toBeNull();
  });

  it("prints the paid price once and says how the file reaches the buyer", () => {
    // Break caught: the card showed the amount as a headline and then repeated it
    // in bold one line below, reading like two different numbers.
    render(<StoreActions item={{
      ...miniAppFixture,
      priceAmount: 50_000,
      capabilities: { ...miniAppFixture.capabilities, canDownload: false, canContact: true },
    }} />);

    expect(screen.getAllByText("50.000 ₫")).toHaveLength(1);
    expect(screen.getByText("Người bán gửi tệp sau khi xác nhận thanh toán")).toBeTruthy();
  });

  it("admits a missing description instead of inventing benefits for it", () => {
    // Break caught: an empty description card was filled with four generic selling
    // points plus a second copy of the summary already shown in the header.
    render(<StoreDetailPage item={{ ...miniAppFixture, descriptionMarkdown: "   " }} relatedItems={[]} />);

    expect(screen.getByText(/chưa thêm mô tả chi tiết/iu)).toBeTruthy();
    expect(screen.queryByText(/Tiết kiệm thời gian chuẩn bị giáo án/iu)).toBeNull();
    expect(screen.getAllByText(miniAppFixture.summary)).toHaveLength(1);
  });

  it("uses only colour utilities Tailwind can actually emit", () => {
    // Break caught: brand/ink/canvas/gold/jade/cream are var() colours, so an alpha
    // modifier (bg-ink-900/80) or an out-of-scale shade (text-ink-400, text-gold-950)
    // compiles to NO CSS at all. The build stays green and the pixel just vanishes,
    // then the element quietly inherits the body's near-black text colour — that is
    // how the hero's chim Lạc turned dark on navy and the free-price chip lost its
    // background. Covers every Store component, not only the detail page.
    const shades: Record<string, number[]> = {
      brand: [50, 100, 200, 300, 400, 500, 600, 700, 800, 900],
      ink: [50, 100, 300, 500, 700, 900],
      canvas: [50, 100, 200, 300],
      gold: [100, 200, 300, 400, 500, 600, 700, 800, 900],
      jade: [600, 700, 800],
      cream: [50, 100, 200],
    };
    const utility = /(?<![\w-])(?:bg|text|border|ring|from|via|to|fill|stroke|divide|outline|accent|placeholder|decoration|shadow)-(brand|ink|canvas|gold|jade|cream)-(\d+)(\/\d+)?(?![\w-])/gu;
    const offenders: string[] = [];

    // Vitest chạy được từ repo root lẫn apps/web, nên dò ngược lên tìm thư mục thật.
    let dir = process.cwd();
    for (let depth = 0; depth < 6 && !existsSync(join(dir, "components/store")); depth += 1) {
      dir = existsSync(join(dir, "apps/web/components/store")) ? join(dir, "apps/web") : resolve(dir, "..");
    }
    const componentDir = join(dir, "components/store");
    expect(existsSync(componentDir)).toBe(true);

    const files = readdirSync(componentDir).filter((file) => file.endsWith(".tsx") || file.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(8);

    for (const file of files) {
      const source = readFileSync(join(componentDir, file), "utf8");
      for (const match of source.matchAll(utility)) {
        const scale = shades[match[1]!]!;
        if (match[3] || !scale.includes(Number(match[2]))) offenders.push(`${file}: ${match[0]}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
