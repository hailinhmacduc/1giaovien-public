import { expect, it } from "vitest";
import {
  CUSTOM_CODE_MAX_LENGTH,
  normalizeCustomCode,
  normalizeFacebookPixelId,
  normalizeGtmContainerId,
  normalizeMeasurementId,
  normalizeSiteVerification,
  normalizeText,
} from "../lib/analytics/google-config-rules.js";

it("cắt khoảng trắng, chuỗi rỗng và giá trị không phải chuỗi đều trả null", () => {
  expect(normalizeText("  abc  ")).toBe("abc");
  expect(normalizeText("   ")).toBeNull();
  expect(normalizeText(null)).toBeNull();
  expect(normalizeText(undefined)).toBeNull();
  expect(normalizeText(123)).toBeNull();
});

it("mã Google Analytics phải đúng dạng G-XXXX và luôn ra chữ hoa", () => {
  expect(normalizeMeasurementId("g-abc12345")).toBe("G-ABC12345");
  expect(normalizeMeasurementId("  G-ABC12345  ")).toBe("G-ABC12345");
  expect(normalizeMeasurementId("UA-123456")).toBeNull();
  expect(normalizeMeasurementId("G-")).toBeNull();
  expect(normalizeMeasurementId("")).toBeNull();
});

it("thẻ xác minh không kiểm định dạng, chỉ cắt khoảng trắng", () => {
  expect(normalizeSiteVerification("  abc123  ")).toBe("abc123");
  expect(normalizeSiteVerification("   ")).toBeNull();
});

it("gtm container id phải đúng dạng GTM-XXXX", () => {
  expect(normalizeGtmContainerId("gtm-abc1234")).toBe("GTM-ABC1234");
  expect(normalizeGtmContainerId(" GTM-ABC1234 ")).toBe("GTM-ABC1234");
  expect(normalizeGtmContainerId("GA-ABC1234")).toBeNull();
  expect(normalizeGtmContainerId("GTM-")).toBeNull();
  expect(normalizeGtmContainerId("")).toBeNull();
});

it("facebook pixel id chỉ nhận dãy chữ số", () => {
  expect(normalizeFacebookPixelId("123456789012345")).toBe("123456789012345");
  expect(normalizeFacebookPixelId("  123456789012345  ")).toBe("123456789012345");
  // Lỗi hay gặp nhất: dán nguyên đoạn mã nhúng thay vì dán riêng mã Pixel.
  expect(normalizeFacebookPixelId("fbq('init','123456789012345')")).toBeNull();
  expect(normalizeFacebookPixelId("abc123")).toBeNull();
  expect(normalizeFacebookPixelId("123")).toBeNull();
  expect(normalizeFacebookPixelId("")).toBeNull();
  expect(normalizeFacebookPixelId(null)).toBeNull();
});

/**
 * Mã tuỳ ý cố ý KHÔNG bị kiểm hay làm sạch: mọi bộ lọc HTML ở đây đều vừa phá
 * đoạn nhúng hợp lệ vừa tạo ra cảm giác an toàn giả. Test này khoá chủ ý đó
 * lại — ai thêm bộ lọc sau này sẽ thấy nó đỏ và phải đọc lý do trước khi đổi.
 */
it("mã tuỳ ý giữ nguyên vẹn, chỉ cắt khoảng trắng hai đầu", () => {
  const snippet = "<script>window.x=1;</script>\n<noscript><img src=\"https://e.test/t?id=1\"/></noscript>";
  expect(normalizeCustomCode(`\n  ${snippet}  \n`)).toBe(snippet);
  expect(normalizeCustomCode("   ")).toBeNull();
  expect(normalizeCustomCode(null)).toBeNull();
  expect(normalizeCustomCode(42)).toBeNull();
});

it("mã tuỳ ý quá dài KHÔNG bị tự cắt ngắn — cắt giữa chừng sẽ sinh HTML hỏng", () => {
  const long = "a".repeat(CUSTOM_CODE_MAX_LENGTH + 500);
  expect(normalizeCustomCode(long)).toHaveLength(CUSTOM_CODE_MAX_LENGTH + 500);
});
