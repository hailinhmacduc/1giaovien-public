const TAU = 2 * Math.PI;

/** Kim chỉ nằm ở đỉnh bánh xe; trong hệ toạ độ canvas đó là góc -π/2. */
const POINTER_ANGLE = -Math.PI / 2;

/**
 * Góc quay cuối cùng để tâm của ô `index` dừng ngay dưới kim chỉ.
 *
 * Ô `i` được vẽ trong khoảng [i·seg, (i+1)·seg] sau khi canvas đã xoay `rot`,
 * nên tâm ô nằm ở góc tuyệt đối `rot + i·seg + seg/2`.
 */
export function wheelTargetRotation(start: number, index: number, count: number, turns: number): number {
  if (count <= 0) return start;
  const seg = TAU / count;
  const current = ((start % TAU) + TAU) % TAU;
  const desired = (((POINTER_ANGLE - (index * seg + seg / 2)) % TAU) + TAU) % TAU;
  let delta = desired - current;
  if (delta < 0) delta += TAU;
  return start + turns * TAU + delta;
}

/**
 * Ô nào đang nằm dưới kim chỉ khi bánh xe `count` ô xoay một góc `rotation`.
 *
 * Dùng để khẳng định tên hiện dưới kim đúng bằng tên được ghi vào "Đã gọi".
 */
export function wheelIndexUnderPointer(rotation: number, count: number): number {
  if (count <= 0) return -1;
  const seg = TAU / count;
  const offset = (((POINTER_ANGLE - rotation) % TAU) + TAU) % TAU;
  return Math.min(count - 1, Math.floor(offset / seg));
}
