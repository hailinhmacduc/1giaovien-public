import { describe, expect, it } from "vitest";
import {
  generateZaloLinkCode,
  zaloLinkCodeExpiry,
  ZALO_LINK_CODE_TTL_MINUTES,
} from "../lib/timetable/zalo-link-code.js";

const SAMPLE_SIZE = 500;

function sample(): string[] {
  return Array.from({ length: SAMPLE_SIZE }, () => generateZaloLinkCode());
}

describe("generateZaloLinkCode", () => {
  it("has the shape the teacher is asked to type: TKB- plus six alphabet characters", () => {
    for (const code of sample()) {
      expect(code).toMatch(/^TKB-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    }
  });

  // Ràng buộc sống còn: zalo-link-reconciler chuẩn hoá tin nhắn đến bằng
  // trim().toUpperCase() rồi mới so khớp cột `code`. Một mã có bất kỳ chữ
  // thường nào sẽ không bao giờ khớp, và hỏng hoàn toàn im lặng — giáo viên
  // nhắn mã, không ai trả lời, không có log lỗi nào.
  it("is entirely upper case, because the reconciler matches against trim().toUpperCase()", () => {
    for (const code of sample()) {
      expect(code).toBe(code.toUpperCase());
    }
  });

  it("never emits the characters teachers mistype on a phone keyboard", () => {
    const banned = ["I", "O", "L", "U", "0", "1"];
    for (const code of sample()) {
      for (const character of banned) {
        expect(code.includes(character)).toBe(false);
      }
    }
  });

  // Bắt lỗi sinh ngẫu nhiên hỏng (hằng số bị kẹt, seed cố định): với 31^6 tổ
  // hợp, 500 mẫu thực sự ngẫu nhiên gần như chắc chắn không có mã nào trùng.
  it("does not repeat itself across 500 draws", () => {
    const codes = sample();
    const distinct = new Set(codes);
    expect(codes.length - distinct.size).toBeLessThanOrEqual(1);
  });
});

describe("zaloLinkCodeExpiry", () => {
  it("expires fifteen minutes after the code was minted", () => {
    const now = new Date("2026-09-09T01:30:00.000Z");
    expect(ZALO_LINK_CODE_TTL_MINUTES).toBe(15);
    expect(zaloLinkCodeExpiry(now).toISOString()).toBe("2026-09-09T01:45:00.000Z");
  });
});
