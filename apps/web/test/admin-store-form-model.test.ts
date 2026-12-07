import { describe, expect, it } from "vitest";
import {
  createAdminStoreFormValue,
  toAdminStoreMutationInput,
  updateTitleAndSlug,
  validateAdminStoreDownloadFile,
  validateAdminStoreForm,
} from "../components/admin/store/admin-store-form-model.js";
import { buildAdminStoreFixture } from "./fixtures/admin-store-fixture.js";

describe("Admin Store form model", () => {
  it("round-trips existing item metadata and derives a Vietnamese slug", () => {
    const fixture = buildAdminStoreFixture();
    const form = createAdminStoreFormValue(fixture.items[0]!, fixture.categories);

    expect(toAdminStoreMutationInput(form)).toMatchObject({
      title: fixture.items[0]!.title,
      tags: fixture.items[0]!.tags,
      educationLevels: fixture.items[0]!.educationLevels,
      primaryPreviewAssetId: fixture.items[0]!.primaryPreviewAssetId,
    });

    const empty = createAdminStoreFormValue(null, fixture.categories);
    expect(updateTitleAndSlug(empty, "Bộ thẻ Toán lớp 3").slug).toBe("bo-the-toan-lop-3");
  });

  it("keeps invalid price text out of a mutation payload", () => {
    const fixture = buildAdminStoreFixture();
    const form = { ...createAdminStoreFormValue(fixture.items[0]!, fixture.categories), priceAmount: "1.5" };

    expect(validateAdminStoreForm(form)).toMatchObject({ field: "priceAmount" });
    expect(toAdminStoreMutationInput(form)).toBeNull();
  });

  it("keeps a phone-only contact without requiring Zalo", () => {
    const fixture = buildAdminStoreFixture();
    const form = {
      ...createAdminStoreFormValue(fixture.items[0]!, fixture.categories),
      itemType: "SERVICE" as const,
      accessType: "CONTACT" as const,
      contactUrl: "",
      phone: "0900 000 000",
    };

    expect(validateAdminStoreForm(form)).toBeNull();
    expect(toAdminStoreMutationInput(form)).toMatchObject({
      contact: { destinationUrl: null, phone: "+84900000000", buttonLabel: "Liên hệ" },
    });
  });

  it("keeps per-product contact metadata for downloadable products", () => {
    const fixture = buildAdminStoreFixture();
    const form = {
      ...createAdminStoreFormValue(fixture.items[0]!, fixture.categories),
      contactUrl: "https://zalo.me/84901234567",
      phone: "0900 000 000",
      contactLabel: "Chat người phụ trách",
      websiteUrl: "https://example.edu.vn/nguoi-phu-trach",
    };

    expect(toAdminStoreMutationInput(form)).toMatchObject({
      websiteUrl: "https://example.edu.vn/nguoi-phu-trach",
      contact: {
        destinationUrl: "https://zalo.me/84901234567",
        phone: "+84900000000",
        buttonLabel: "Chat người phụ trách",
      },
    });
  });

  it("carries an access link instead of an attachment, and refuses an unusable one", () => {
    // Break caught: a product delivered by link had nowhere to put the link, so admins pasted it into the description
    // where no CTA could ever reach it.
    const fixture = buildAdminStoreFixture();
    const form = {
      ...createAdminStoreFormValue(fixture.items[0]!, fixture.categories),
      externalAccessUrl: " https://docs.google.com/spreadsheets/d/abc123/edit#gid=0 ",
    };

    expect(validateAdminStoreForm(form)).toBeNull();
    expect(toAdminStoreMutationInput(form)).toMatchObject({
      externalAccessUrl: "https://docs.google.com/spreadsheets/d/abc123/edit#gid=0",
    });

    const broken = { ...form, externalAccessUrl: "docs.google.com/spreadsheets/d/abc123" };
    expect(validateAdminStoreForm(broken)).toMatchObject({ field: "externalAccessUrl" });
    expect(toAdminStoreMutationInput(broken)).toBeNull();
  });

  it("accepts any ordinary attachment type for every product type", () => {
    expect(validateAdminStoreDownloadFile("MINI_APP", new File(["<html></html>"], "mini-game.html", { type: "text/html" }))).toBeNull();
    expect(validateAdminStoreDownloadFile("RESOURCE", new File(["binary"], "lesson-pack.rar", { type: "application/x-rar-compressed" }))).toBeNull();
    expect(validateAdminStoreDownloadFile("SERVICE", new File(["image"], "bao-gia.png", { type: "image/png" }))).toBeNull();
  });

});
