import type { LessonFormNode, LessonPlanCustomV1 } from "@soanday/ai-contracts";

/**
 * Bảng tra một giáo án: mọi mục, mọi hoạt động, mọi cột bảng, phẳng ra để bộ
 * luật chấm hỏi gì cũng trả lời được ngay.
 *
 * Dựng bảng tra một lần rồi chấm, thay vì mỗi phép kiểm lại tự bò khắp cây:
 * màn soạn bài chấm lại sau **từng phím gõ**, nên chấm phải nhanh và không
 * được phụ thuộc DOM hay mạng.
 */

export interface PlanSlot {
  id: string;
  /** Đường dẫn đọc được: "III. Tiến trình › Hoạt động 1 › Nội dung". */
  label: string;
  /** Toàn bộ chữ trong mục, kể cả các mục con. */
  text: string;
  kind: "section" | "field" | "table" | "activity";
}

export interface PlanColumn {
  /** Tiêu đề cột, đã hạ chữ thường và bỏ dấu cách thừa. */
  key: string;
  title: string;
  filled: number;
  total: number;
}

export interface PlanIndex {
  slots: PlanSlot[];
  activities: PlanSlot[];
  columns: PlanColumn[];
  /** Chữ của cả giáo án, nối bằng xuống dòng. */
  text: string;
  /** Số phút ghi ở đầu giáo án (metadata), không phải tổng các hoạt động. */
  declaredMinutes: number;
  /** Tổng số phút đọc được từ nhãn các hoạt động; `null` khi không hoạt động nào ghi. */
  activityMinutes: number | null;
}

const MINUTES = /(\d+)\s*(?:phút|'|′)/i;

/** Số phút ghi trong một nhãn hoặc đoạn chữ: "Thời lượng: 10 phút" → 10. */
export function readMinutes(value: string): number | null {
  const match = MINUTES.exec(value);
  if (!match) return null;
  const minutes = Number(match[1]);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
}

export function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function tableText(node: Extract<LessonFormNode, { kind: "table" }>): string {
  return node.rows
    .map((row) => [row.label ?? "", ...row.cells].filter(Boolean).join(" "))
    .filter(Boolean)
    .join("\n");
}

/** Dựng bảng tra từ giáo án soạn theo form của trường. */
export function indexCustomPlan(plan: LessonPlanCustomV1): PlanIndex {
  const slots: PlanSlot[] = [];
  const activities: PlanSlot[] = [];
  const columns = new Map<string, PlanColumn>();

  const walk = (nodes: readonly LessonFormNode[], trail: string[]): string => {
    const chunks: string[] = [];
    for (const node of nodes) {
      if (node.kind === "section") {
        const label = [...trail, node.title].filter(Boolean).join(" › ");
        const text = walk(node.children, [...trail, node.title]);
        slots.push({ id: node.id, label, text, kind: "section" });
        chunks.push(node.title, text);
        continue;
      }

      if (node.kind === "repeat") {
        for (const item of node.items) {
          const label = [...trail, item.title].filter(Boolean).join(" › ");
          const text = walk(item.children, [...trail, item.title]);
          const slot: PlanSlot = { id: item.id, label, text, kind: "activity" };
          slots.push(slot);
          activities.push(slot);
          chunks.push(item.title, text);
        }
        continue;
      }

      if (node.kind === "table") {
        const text = tableText(node);
        slots.push({ id: node.id, label: [...trail, node.label].filter(Boolean).join(" › "), text, kind: "table" });
        node.columns.forEach((column, columnIndex) => {
          const key = normalizeKey(column.title);
          if (!key) return;
          const entry = columns.get(key) ?? { key, title: column.title, filled: 0, total: 0 };
          for (const row of node.rows) {
            entry.total += 1;
            if ((row.cells[columnIndex] ?? "").trim()) entry.filled += 1;
          }
          columns.set(key, entry);
        });
        chunks.push(node.label, text);
        continue;
      }

      slots.push({ id: node.id, label: [...trail, node.label].filter(Boolean).join(" › "), text: node.value, kind: "field" });
      chunks.push(node.label, node.value);
    }
    return chunks.filter(Boolean).join("\n");
  };

  const text = walk(plan.nodes, []);

  // Mục nào tên có chữ "hoạt động" cũng là một hoạt động, kể cả khi form của
  // trường không gói chúng vào một nhóm lặp.
  for (const slot of slots) {
    if (slot.kind === "activity") continue;
    const last = slot.label.split("›").pop()?.trim() ?? "";
    if (/^ho[aạ]t đ[oộ]ng\b/i.test(last)) activities.push({ ...slot, kind: "activity" });
  }

  const minutes = activities.map((activity) => readMinutes(activity.label) ?? readMinutes(activity.text.slice(0, 200)));
  const known = minutes.filter((value): value is number => value !== null);

  return {
    slots,
    activities,
    columns: [...columns.values()],
    text,
    declaredMinutes: plan.metadata.durationMinutes,
    activityMinutes: known.length > 0 ? known.reduce((sum, value) => sum + value, 0) : null,
  };
}

/** Tìm một mục theo id. */
export function findSlot(index: PlanIndex, id: string): PlanSlot | null {
  return index.slots.find((slot) => slot.id === id) ?? null;
}
