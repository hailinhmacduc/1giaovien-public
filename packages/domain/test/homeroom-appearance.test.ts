import { describe, expect, it } from "vitest";
import {
  HOMEROOM_ACCENTS,
  HOMEROOM_AVATAR_COUNT,
  avatarKeyFor,
  isHomeroomAccent,
  normalizeHomeroomAccent,
} from "../src/homeroom/appearance.js";

describe("avatarKeyFor", () => {
  it("giữ đúng giới tính: nữ ra avatar nữ, nam ra avatar nam", () => {
    // Bộ tranh đánh số lẻ = nữ, chẵn = nam (xem scripts/homeroom-illustrations).
    for (let i = 0; i < 200; i += 1) {
      const seed = `student-${i}`;
      expect(Number(avatarKeyFor(seed, "female").slice(-2)) % 2).toBe(1);
      expect(Number(avatarKeyFor(seed, "male").slice(-2)) % 2).toBe(0);
    }
  });

  it("cùng một học sinh luôn ra cùng một ảnh", () => {
    expect(avatarKeyFor("abc", "female")).toBe(avatarKeyFor("abc", "female"));
    expect(avatarKeyFor("abc", "male")).toBe(avatarKeyFor("abc", "male"));
  });

  it("đổi giới tính thì đổi ảnh, vì nửa bộ tranh kia mới đúng", () => {
    expect(avatarKeyFor("abc", "female")).not.toBe(avatarKeyFor("abc", "male"));
  });

  it("chưa khai giới tính thì chọn trong cả bộ chứ không bịa ra nam hay nữ", () => {
    const keys = new Set<string>();
    for (let i = 0; i < 400; i += 1) keys.add(avatarKeyFor(`s-${i}`, null));
    expect(keys.size).toBe(HOMEROOM_AVATAR_COUNT);
  });

  it('"other" cũng lấy cả bộ, không ép về một giới', () => {
    const keys = new Set<string>();
    for (let i = 0; i < 400; i += 1) keys.add(avatarKeyFor(`s-${i}`, "other"));
    expect(keys.size).toBe(HOMEROOM_AVATAR_COUNT);
  });

  it("dùng hết mọi ảnh trong nửa bộ, không dồn vào vài mẫu", () => {
    const girls = new Set<string>();
    const boys = new Set<string>();
    for (let i = 0; i < 400; i += 1) {
      girls.add(avatarKeyFor(`s-${i}`, "female"));
      boys.add(avatarKeyFor(`s-${i}`, "male"));
    }
    expect(girls.size).toBe(HOMEROOM_AVATAR_COUNT / 2);
    expect(boys.size).toBe(HOMEROOM_AVATAR_COUNT / 2);
  });

  it("seed rỗng vẫn trả về một ảnh hợp lệ chứ không vỡ", () => {
    expect(avatarKeyFor("", "female")).toMatch(/^kid-\d{2}$/u);
  });

  it("mọi key đều đúng dạng tên tệp trong public/homeroom", () => {
    for (let i = 0; i < 50; i += 1) {
      expect(avatarKeyFor(`s-${i}`, "male")).toMatch(/^kid-(0[1-9]|1[0-2])$/u);
    }
  });
});

describe("màu chủ đạo của lớp", () => {
  it("có đủ sáu tông đã duyệt", () => {
    expect(HOMEROOM_ACCENTS).toEqual(["rose", "green", "amber", "orange", "red", "blue"]);
  });

  it("nhận đúng tông hợp lệ", () => {
    expect(isHomeroomAccent("rose")).toBe(true);
    expect(isHomeroomAccent("tím")).toBe(false);
    expect(isHomeroomAccent(null)).toBe(false);
  });

  it("lớp chưa chọn màu thì về xanh biển", () => {
    expect(normalizeHomeroomAccent(null)).toBe("blue");
    expect(normalizeHomeroomAccent(undefined)).toBe("blue");
    expect(normalizeHomeroomAccent("")).toBe("blue");
  });

  it("giá trị lạ trong DB không được phép lọt ra giao diện", () => {
    expect(normalizeHomeroomAccent("magenta")).toBe("blue");
    expect(normalizeHomeroomAccent("<script>")).toBe("blue");
  });

  it("giữ nguyên tông hợp lệ", () => {
    expect(normalizeHomeroomAccent("amber")).toBe("amber");
  });
});
