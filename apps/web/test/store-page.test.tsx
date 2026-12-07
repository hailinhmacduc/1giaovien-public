// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { StoreCardDto, StoreHomeDto, StoreListDto, StoreQuery } from "../lib/store/types.js";

const { router, serverSupabase, getStoreHome, listStoreItems, getBillingMe } = vi.hoisted(() => ({
  router: { replace: vi.fn(), refresh: vi.fn() },
  serverSupabase: { auth: { getUser: vi.fn() } },
  getStoreHome: vi.fn(),
  listStoreItems: vi.fn(),
  getBillingMe: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("next/image", () => ({
  default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => React.createElement("img", props),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: vi.fn(async () => serverSupabase) }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: vi.fn(() => ({})) }));
vi.mock("../lib/store/catalog-service.js", () => ({ getStoreHome, listStoreItems }));
vi.mock("../lib/billing/service.js", () => ({ getBillingMe }));

import { StorePage } from "../components/store/store-page.js";
import { StoreCard } from "../components/store/store-card.js";
import { StorefrontHeader } from "../components/store/storefront-chrome.js";
import { StorefrontAuthProvider } from "../components/store/storefront-context.js";
import StoreRoute from "../app/(storefront)/store/page.js";

const miniGame = {
  id: "game-1",
  slug: "mini-game",
  itemType: "MINI_APP" as const,
  accessType: "FREE" as const,
  title: "Mini Game",
  summary: "Trò chơi tương tác dành cho lớp học.",
  badgeLabel: "Nổi bật",
  tags: ["Tiểu học", "THCS"],
  previewUrl: null,
  downloadCount: 12400,
  capabilities: { canPreview: false, canDemo: true, canDownload: true, canOpenExternal: false, requiresUpgrade: false, canContact: false },
};

const templateCard: StoreCardDto = { ...miniGame, id: "resource-1", slug: "template", itemType: "TEMPLATE", title: "Template video 20/11", capabilities: { ...miniGame.capabilities, canDemo: false } };
const serviceCard: StoreCardDto = { ...miniGame, id: "service-1", slug: "design", itemType: "SERVICE", accessType: "CONTACT", title: "Thiết kế slide theo yêu cầu", capabilities: { ...miniGame.capabilities, canDemo: false, canDownload: false, canContact: true } };

const homeFixture: StoreHomeDto = {
  banner: null,
  weekly: [miniGame],
  freeForPro: [],
  popularServices: [],
  globalSupportAvailable: true,
};

const emptyQuery: StoreQuery = { q: "", types: [], category: null, accessType: null, page: 1, pageSize: 9 };

const catalogFixture: StoreListDto = { query: emptyQuery, items: [miniGame, templateCard, serviceCard], total: 3, pageCount: 1 };
const emptyCatalog: StoreListDto = { query: emptyQuery, items: [], total: 0, pageCount: 0 };

/** Nine cards, then a second page — the storefront pages like an ordinary shop. */
function pagedCatalog(page: number): StoreListDto {
  const items = Array.from({ length: page === 1 ? 9 : 3 }, (_, index) => ({ ...miniGame, id: `p${page}-${index}`, slug: `p${page}-${index}`, title: `Sản phẩm ${page}-${index + 1}` }));
  return { query: { ...emptyQuery, page }, items, total: 12, pageCount: 2 };
}

function filterGroup() {
  return within(screen.getByRole("group", { name: "Bộ lọc tiện ích" }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  router.replace.mockReset();
  router.refresh.mockReset();
  getStoreHome.mockReset();
  getBillingMe.mockReset();
  serverSupabase.auth.getUser.mockReset();
  window.history.replaceState(null, "", "/store");
});

describe("StorePage", () => {
  it("renders the mockup hierarchy: hero, real category filters, rails, grid and honest commitments", () => {
    render(<StorePage initialHome={{ ...homeFixture, freeForPro: [miniGame], popularServices: [serviceCard] }} initialCatalog={catalogFixture} initialQuery={emptyQuery} />);

    expect(screen.getByLabelText("Giới thiệu Kho tiện ích")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Nổi bật tuần này" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Miễn phí cho tài khoản Pro" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Dịch vụ" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Tất cả sản phẩm" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Bộ lọc tiện ích" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Xem chi tiết" }).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Thông tin kho tiện ích")).toBeTruthy();
  });

  it("never invents commerce the catalogue cannot back: no countdown, cart, seller program or ratings", () => {
    render(<StorePage initialHome={homeFixture} initialCatalog={catalogFixture} initialQuery={emptyQuery} />);

    expect(screen.queryByText(/Giờ vàng/iu)).toBeNull();
    expect(screen.queryByText(/Bán sản phẩm của bạn/iu)).toBeNull();
    expect(screen.queryByText(/Giỏ hàng/iu)).toBeNull();
    expect(screen.queryByText(/đã bán/iu)).toBeNull();
    expect(document.body.textContent).not.toMatch(/★/u);
  });

  it("marks the selected type filter and replaces only q, type, and access URL state", () => {
    render(<StorePage initialHome={homeFixture} initialCatalog={catalogFixture} initialQuery={emptyQuery} />);

    const filters = filterGroup();
    expect(filters.getByRole("button", { name: "Tất cả" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(filters.getByRole("button", { name: "Mini Game" }));
    expect(router.replace).toHaveBeenCalledWith("/store?type=MINI_APP", { scroll: false });
    expect(filters.getByRole("button", { name: "Mini Game" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("serializes the combined resource filter as one canonical RESOURCE query and renders both result types", async () => {
    // Break caught: serializing the expanded internal pair as duplicate type parameters makes the strict API parser reject the filter.
    const template = { ...miniGame, id: "template-result", slug: "template-result", itemType: "TEMPLATE" as const, title: "Mẫu giáo án" };
    const resource = { ...miniGame, id: "resource-result", slug: "resource-result", itemType: "RESOURCE" as const, title: "Bộ học liệu" };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      query: { ...emptyQuery, types: ["TEMPLATE", "RESOURCE"] },
      items: [template, resource],
      total: 2,
      pageCount: 1,
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StorePage initialHome={homeFixture} initialCatalog={catalogFixture} initialQuery={emptyQuery} />);

    fireEvent.click(filterGroup().getByRole("button", { name: "Tài nguyên" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/store/items?type=RESOURCE", expect.objectContaining({ cache: "no-store" })));
    expect(router.replace).toHaveBeenCalledWith("/store?type=RESOURCE", { scroll: false });
    expect(await screen.findByRole("link", { name: "Mẫu giáo án" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Bộ học liệu" })).toBeTruthy();
  });

  it("keeps honest empty geometry when StoreHomeDto has no catalog cards", () => {
    render(<StorePage initialHome={{ ...homeFixture, weekly: [], freeForPro: [], popularServices: [] }} initialCatalog={emptyCatalog} initialQuery={emptyQuery} />);

    expect(screen.getByText("Chưa có tiện ích phù hợp")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Nổi bật tuần này" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Tất cả sản phẩm" })).toBeTruthy();
  });

  it("shows a retry state when the filtered catalog request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 500 })));
    render(<StorePage initialHome={homeFixture} initialCatalog={catalogFixture} initialQuery={emptyQuery} />);

    fireEvent.click(filterGroup().getByRole("button", { name: "Mini Game" }));
    expect(await screen.findByRole("button", { name: "Thử lại" })).toBeTruthy();
  });

  it("pages the catalogue nine products at a time", async () => {
    // Break caught: a capped section hid every product past the first page, so a newly published item never reached the storefront.
    vi.stubGlobal("scrollTo", vi.fn());
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(pagedCatalog(2)), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StorePage initialHome={homeFixture} initialCatalog={pagedCatalog(1)} initialQuery={emptyQuery} />);

    expect(screen.getAllByRole("link", { name: /^Sản phẩm 1-/u })).toHaveLength(9);
    expect(screen.getByText("Trang 1 / 2 · 12 sản phẩm")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Trang 2" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/store/items?page=2", expect.objectContaining({ cache: "no-store" })));
    expect(router.replace).toHaveBeenCalledWith("/store?page=2", { scroll: false });
    expect(await screen.findByRole("link", { name: "Sản phẩm 2-1" })).toBeTruthy();
  });

  it("keeps the grid on one page when the catalogue fits", () => {
    render(<StorePage initialHome={homeFixture} initialCatalog={catalogFixture} initialQuery={emptyQuery} />);

    expect(screen.queryByRole("navigation", { name: "Phân trang kho tiện ích" })).toBeNull();
  });

  it("keeps an initial home outage distinct from an honestly empty catalog and restores it through retry", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => new Response(JSON.stringify(String(url).startsWith("/api/store/home") ? homeFixture : catalogFixture), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StorePage initialHome={{ ...homeFixture, weekly: [], freeForPro: [], popularServices: [] }} initialCatalog={emptyCatalog} initialError initialQuery={emptyQuery} />);

    expect(screen.getByRole("alert").textContent).toContain("Không thể tải Kho tiện ích & dịch vụ");
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect((await screen.findAllByRole("link", { name: "Mini Game" })).length).toBeGreaterThan(0);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/store/home");
  });

  it("keeps a safe outage state when home retry fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 500 })));
    render(<StorePage initialHome={{ ...homeFixture, weekly: [], freeForPro: [], popularServices: [] }} initialCatalog={emptyCatalog} initialError initialQuery={emptyQuery} />);

    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect((await screen.findAllByRole("alert")).at(-1)?.textContent).toContain("Chưa thể tải lại dữ liệu");
  });

  it("passes an initial Store home outage to the client instead of rendering an honest empty state", async () => {
    serverSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: "teacher-1" } } });
    getBillingMe.mockResolvedValue({ entitlements: {} });
    getStoreHome.mockRejectedValue(new Error("Store home unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    render(await StoreRoute({ searchParams: Promise.resolve({}) }));

    expect(screen.getByRole("alert").textContent).toContain("Không thể tải Kho tiện ích & dịch vụ");
    expect(screen.queryByText("Chưa có tiện ích phù hợp")).toBeNull();
  });

  it("renders the storefront for a signed-out guest instead of returning null", async () => {
    // Break caught: `if (!user) return null` made the public storefront blank for visitors.
    serverSupabase.auth.getUser.mockResolvedValue({ data: { user: null } });
    getStoreHome.mockResolvedValue(homeFixture);
    listStoreItems.mockResolvedValue(catalogFixture);

    const element = await StoreRoute({ searchParams: Promise.resolve({}) });
    expect(element).toBeTruthy();
    expect(getBillingMe).not.toHaveBeenCalled();
  });
});

describe("storefront guest actions", () => {
  it("shows a login CTA on cards instead of a download button for a visitor", () => {
    render(<StorePage signedIn={false} initialHome={homeFixture} initialCatalog={catalogFixture} initialQuery={emptyQuery} />);

    const login = screen.getAllByRole("link", { name: "Đăng nhập để tải" })[0]!;
    expect(login.getAttribute("href")).toContain("/login?next=");
    expect(screen.queryByRole("button", { name: "Tải về" })).toBeNull();
  });

  it("keeps the header search real and links guests to login while members go home", () => {
    const { rerender } = render(<StorefrontAuthProvider signedIn><StorefrontHeader /></StorefrontAuthProvider>);
    expect((screen.getByRole("searchbox", { name: "Tìm sản phẩm trong Kho tiện ích" }).closest("form") as HTMLFormElement).getAttribute("action")).toBe("/store");
    expect(screen.getByRole("link", { name: "Về 1giaovien" }).getAttribute("href")).toBe("/dashboard");
    expect(screen.getByRole("link", { name: "Tài khoản" })).toBeTruthy();

    rerender(<StorefrontAuthProvider signedIn={false}><StorefrontHeader /></StorefrontAuthProvider>);
    const login = screen.getByRole("link", { name: "Đăng nhập" });
    expect(login.getAttribute("href")).toContain("/login?next=");
  });
});

describe("StoreCard", () => {
  it("formats free and priced catalog cards as presentation-only VND metadata", () => {
    // Break caught: treating zero as a numeric price obscures a free product, while locale-dependent formatting makes paid cards inconsistent.
    const { rerender } = render(<StoreCard item={{ ...miniGame, priceAmount: 0 }} />);
    expect(screen.getByText("Miễn phí")).toBeTruthy();

    rerender(<StoreCard item={{ ...miniGame, priceAmount: 125_000 }} />);
    expect(screen.getByText("125.000 ₫")).toBeTruthy();
  });

  it("labels a quoted service instead of promising free work", () => {
    render(<StoreCard item={serviceCard} />);

    expect(screen.getByText("Liên hệ để báo giá")).toBeTruthy();
    expect(screen.queryByText("Miễn phí")).toBeNull();
  });

  it("badges a Pro item and labels its price as Pro-included", () => {
    render(<StoreCard item={{ ...miniGame, accessType: "PRO_INCLUDED", capabilities: { ...miniGame.capabilities, canDownload: false, requiresUpgrade: true } }} />);

    expect(screen.getByText("PRO")).toBeTruthy();
    expect(screen.getByText("Miễn phí cho Pro")).toBeTruthy();
  });

  it("counts downloads in K/M rather than Vietnamese compact units", () => {
    render(<StoreCard item={miniGame} />);

    expect(screen.getByText(/12,4K lượt tải/u)).toBeTruthy();
  });

  it("uses a colour block with the type icon when there is no real preview image", () => {
    render(<StoreCard item={miniGame} />);

    const media = screen.getByRole("link", { name: "Xem chi tiết Mini Game" });
    expect(media.querySelector("img")).toBeNull();
    expect(media.querySelector("svg")).toBeTruthy();
  });

  it("downloads straight from the catalogue card through the signed-URL endpoint", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "https://app.test" });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ url: "https://storage.test/signed" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StoreCard item={miniGame} />);

    fireEvent.click(screen.getByRole("button", { name: "Tải về" }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://storage.test/signed"));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/store/items/mini-game/download");
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe("POST");
  });

  it("sends a priced card to the purchase contact instead of a download button", () => {
    render(<StoreCard item={{ ...miniGame, priceAmount: 50_000, capabilities: { ...miniGame.capabilities, canDownload: false, canContact: true } }} />);

    expect(screen.queryByRole("button", { name: "Tải về" })).toBeNull();
    expect(screen.getByRole("link", { name: "Liên hệ để mua" }).getAttribute("href")).toBe("/store/items/mini-game/contact");
  });

  it("opens a link-delivered card with “Truy cập ngay”", () => {
    render(<StoreCard item={{
      ...miniGame,
      externalAccessUrl: "https://docs.google.com/spreadsheets/d/abc123/edit",
      capabilities: { ...miniGame.capabilities, canDownload: false, canOpenExternal: true },
    }} />);

    const cta = screen.getByRole("link", { name: "Truy cập ngay" });
    expect(cta.getAttribute("href")).toBe("https://docs.google.com/spreadsheets/d/abc123/edit");
    expect(cta.getAttribute("target")).toBe("_blank");
    expect(screen.queryByRole("button", { name: "Tải về" })).toBeNull();
  });

  it("names the resource download after the thing being downloaded", () => {
    render(<StoreCard item={{ ...miniGame, itemType: "TEMPLATE" }} />);

    expect(screen.getByRole("button", { name: "Tải mẫu" })).toBeTruthy();
  });
});

describe("StorePage banner", () => {
  it("yields the banner slot to a real configured banner", () => {
    const homeWithBanner: StoreHomeDto = { ...homeFixture, banner: { id: "banner-1", headline: "Bộ mini game", subheadline: "Tương tác trong lớp", body: null, ctaLabel: "Khám phá", ctaHref: "/store", desktopImageUrl: "https://example.test/banner.webp", mobileImageUrl: null, theme: "BLUE_GOLD" } };
    render(<StorePage initialHome={homeWithBanner} initialCatalog={catalogFixture} initialQuery={emptyQuery} />);

    expect(screen.queryByLabelText("Giới thiệu Kho tiện ích")).toBeNull();
    expect(screen.getByRole("heading", { name: "Bộ mini game" })).toBeTruthy();
  });

  it("serves an Admin's phone banner image on phone widths instead of cropping the desktop one", () => {
    const homeWithBanner: StoreHomeDto = { ...homeFixture, banner: { id: "banner-1", headline: "Bộ mini game", subheadline: "Tương tác trong lớp", body: null, ctaLabel: "Khám phá", ctaHref: "/store", desktopImageUrl: "https://example.test/desktop.webp", mobileImageUrl: "https://example.test/mobile.webp", theme: "BLUE_GOLD" } };
    render(<StorePage initialHome={homeWithBanner} initialCatalog={catalogFixture} initialQuery={emptyQuery} />);

    const source = document.querySelector("picture source");
    expect(source?.getAttribute("srcset")).toBe("https://example.test/mobile.webp");
    expect(source?.getAttribute("media")).toBe("(max-width: 639px)");
  });

  it("offers a default banner that explores real Mini Game items", () => {
    render(<StorePage initialHome={homeFixture} initialCatalog={catalogFixture} initialQuery={emptyQuery} />);

    const banner = screen.getByLabelText("Giới thiệu Kho tiện ích");
    expect(banner.querySelector("img")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Khám phá Mini Game/u }));
    expect(filterGroup().getByRole("button", { name: "Mini Game", pressed: true })).toBeTruthy();
  });
});
