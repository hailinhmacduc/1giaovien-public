// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React, { useState } from "react";
import { AdminStoreItemForm } from "../components/admin/store/admin-store-item-form.js";
import { createAdminStoreFormValue, type AdminStorePendingMedia } from "../components/admin/store/admin-store-form-model.js";
import { buildAdminStoreFixture } from "./fixtures/admin-store-fixture.js";

afterEach(cleanup);

function FormHarness() {
  const fixture = buildAdminStoreFixture();
  const [value, setValue] = useState(() => createAdminStoreFormValue(fixture.items[0]!, fixture.categories));
  const [media, setMedia] = useState<AdminStorePendingMedia>({
    galleryImages: [],
    downloadFile: null,
  });

  return <AdminStoreItemForm mode="edit" value={value} categories={fixture.categories} item={fixture.items[0]!} media={media} fieldError={null} disabled={false} onChange={setValue} onMediaChange={setMedia} />;
}

describe("Admin Store item form", () => {
  it("renders the desktop main/right cards with persistent operational labels", () => {
    const { container } = render(<FormHarness />);

    const main = screen.getByTestId("admin-store-form-main");
    const side = screen.getByTestId("admin-store-form-sidebar");
    expect(main.compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("0 = Miễn phí")).toBeTruthy();
    expect(screen.getByLabelText("Video giới thiệu (tuỳ chọn)")).toBeTruthy();
    expect(screen.getByLabelText("Website (tuỳ chọn)")).toBeTruthy();
    expect(screen.getByLabelText("Ảnh sản phẩm").getAttribute("multiple")).not.toBeNull();
    expect(screen.getByLabelText("Tệp đính kèm").getAttribute("type")).toBe("file");
    expect(screen.getByLabelText("Tệp đính kèm").getAttribute("accept")).toBeNull();
    expect(screen.queryByLabelText("Nhãn phiên bản")).toBeNull();
    expect(screen.queryByText("Loại tệp")).toBeNull();
    expect(screen.getByText("Thẻ").parentElement?.textContent).toContain("(tuỳ chọn)");
    expect(container.querySelector("[class*='w-[']")).toBeNull();
  });

  it("shows every saved picture in one grid and marks which one represents the product", () => {
    // Break caught: a product page can show several pictures, but Admin only ever offered one file input,
    // so the extra pictures had no way in and the cover could not be changed without re-uploading it.
    const fixture = buildAdminStoreFixture();
    const cover = fixture.items[0]!.assets[0]!;
    const second = { ...cover, id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", assetKind: "GALLERY" as const, publicUrl: "https://storage.example.test/object/public/store-public-previews/items/second.webp" };
    const item = { ...fixture.items[0]!, assets: [cover, second] };
    const chosen: string[] = [];
    const removed: string[] = [];

    render(<AdminStoreItemForm
      mode="edit"
      value={createAdminStoreFormValue(item, fixture.categories)}
      categories={fixture.categories}
      item={item}
      media={{ galleryImages: [], downloadFile: null }}
      fieldError={null}
      disabled={false}
      onChange={() => undefined}
      onMediaChange={() => undefined}
      onSetCover={(assetId) => chosen.push(assetId)}
      onDeleteImage={(assetId) => removed.push(assetId)}
    />);

    const sidebar = screen.getByTestId("admin-store-form-sidebar");
    expect(sidebar.querySelectorAll("img")).toHaveLength(2);
    expect(screen.getByText("Ảnh đại diện")).toBeTruthy();
    expect(screen.getByText("2/8")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Đặt làm đại diện/u }));
    expect(chosen).toEqual([second.id]);

    fireEvent.click(screen.getAllByRole("button", { name: "Xoá ảnh" })[0]!);
    expect(removed).toHaveLength(1);
  });

  it("takes pictures dropped onto the grid and ignores what is not a picture", () => {
    // Break caught: a label wrapping a hidden file input looks droppable but silently swallows the drop,
    // so dragging screenshots in appeared to do nothing.
    const fixture = buildAdminStoreFixture();
    let media: AdminStorePendingMedia = { galleryImages: [], downloadFile: null };

    render(<AdminStoreItemForm
      mode="edit"
      value={createAdminStoreFormValue(fixture.items[0]!, fixture.categories)}
      categories={fixture.categories}
      item={fixture.items[0]!}
      media={media}
      fieldError={null}
      disabled={false}
      onChange={() => undefined}
      onMediaChange={(next) => { media = next; }}
    />);

    const picture = new File(["image"], "anh-1.png", { type: "image/png" });
    const notAPicture = new File(["zip"], "goi.zip", { type: "application/zip" });
    fireEvent.drop(screen.getByTestId("admin-store-image-dropzone"), { dataTransfer: { files: [picture, notAPicture], types: ["Files"] } });

    expect(media.galleryImages.map((file) => file.name)).toEqual(["anh-1.png"]);
    expect(media.downloadFile).toBeNull();
  });

  it("says which way the display order runs so a pin does not sink the product", () => {
    // Break caught: sort_order is read ascending and every untouched product sits at 0,
    // so typing 1 on the product an admin wants first used to push it behind the rest.
    render(<FormHarness />);

    const field = screen.getByLabelText("Thứ tự hiển thị");
    expect(field.getAttribute("type")).toBe("number");
    expect(screen.getByText("1, 2, 3… ghim lên đầu kho tiện ích · 0 = tự động (mới nhất trước)")).toBeTruthy();

    fireEvent.change(field, { target: { value: "2" } });
    expect((screen.getByLabelText("Thứ tự hiển thị") as HTMLInputElement).value).toBe("2");
  });

  it("keeps the same optional attachment controls for services", () => {
    render(<FormHarness />);

    fireEvent.change(screen.getByLabelText("Loại sản phẩm"), { target: { value: "SERVICE" } });

    expect((screen.getByLabelText("Quyền truy cập") as HTMLSelectElement).value).toBe("CONTACT");
    expect(screen.getByLabelText("Tệp đính kèm")).toBeTruthy();
    expect(screen.queryByText("Tùy chọn kỹ thuật")).toBeNull();
    expect(screen.getByLabelText("URL Zalo (tuỳ chọn)")).toBeTruthy();
    expect(screen.getByLabelText("Số điện thoại (tuỳ chọn)")).toBeTruthy();
  });
});
