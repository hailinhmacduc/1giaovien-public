const collator = new Intl.Collator("vi", { sensitivity: "base", numeric: true });

/**
 * So sánh họ tên học sinh theo đúng quy ước sổ điểm Việt Nam: xếp theo **tên**
 * trước, rồi tên đệm, rồi họ.
 *
 * Sắp bằng `localeCompare` trên cả chuỗi cho ra thứ tự theo họ ("Bùi, Dương,
 * Đặng, Đinh, …"), không khớp số thứ tự trong sổ điểm, nên giáo viên dò tên rất
 * vất khi điểm danh hay vào điểm.
 *
 * Trùng hoàn toàn thì so mã học sinh để thứ tự luôn ổn định.
 */
export function compareVietnameseStudentName(
  a: string,
  b: string,
  aCode?: string | null,
  bCode?: string | null,
): number {
  const keyA = a.trim().split(/\s+/u).reverse();
  const keyB = b.trim().split(/\s+/u).reverse();
  for (let index = 0; index < Math.max(keyA.length, keyB.length); index += 1) {
    const cmp = collator.compare(keyA[index] ?? "", keyB[index] ?? "");
    if (cmp !== 0) return cmp;
  }
  return collator.compare(aCode ?? "", bCode ?? "");
}
