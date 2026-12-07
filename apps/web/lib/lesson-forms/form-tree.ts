import {
  createRepeatItem,
  createTableRow,
  type LessonFormNode,
  type LessonFormRepeat,
  type LessonFormRepeatItem,
} from "@soanday/ai-contracts/src/lesson-form.js";

/**
 * Immutable edits on a lesson-form node tree, shared by the form preview
 * dialog and the custom lesson editor. Imports the client-safe module path
 * directly: the package index pulls in Node-only readers.
 */

type Updater = (node: LessonFormNode) => LessonFormNode | null;

/** Applies `update` to the node with `id` (anywhere, incl. repeat templates/items); returning null removes it. */
export function updateNodeById(nodes: readonly LessonFormNode[], id: string, update: Updater): LessonFormNode[] {
  const out: LessonFormNode[] = [];
  for (const node of nodes) {
    if (node.id === id) {
      const next = update(node);
      if (next) out.push(next);
      continue;
    }
    if (node.kind === "section") {
      out.push({ ...node, children: updateNodeById(node.children, id, update) });
    } else if (node.kind === "repeat") {
      out.push({
        ...node,
        template: updateNodeById(node.template, id, update),
        items: node.items.map((item) => ({ ...item, children: updateNodeById(item.children, id, update) })),
      });
    } else {
      out.push(node);
    }
  }
  return out;
}

export function removeNodeById(nodes: readonly LessonFormNode[], id: string): LessonFormNode[] {
  return updateNodeById(nodes, id, () => null);
}

export function updateRepeatItems(
  nodes: readonly LessonFormNode[],
  repeatId: string,
  update: (repeat: LessonFormRepeat) => LessonFormRepeatItem[],
): LessonFormNode[] {
  return updateNodeById(nodes, repeatId, (node) => (node.kind === "repeat" ? { ...node, items: update(node) } : node));
}

/** Inserts a fresh item (from the template) at `index`, numbered after the item label. */
export function addRepeatItem(nodes: readonly LessonFormNode[], repeatId: string, index: number): LessonFormNode[] {
  return updateRepeatItems(nodes, repeatId, (repeat) => {
    const items = [...repeat.items];
    const at = Math.max(0, Math.min(index, items.length));
    items.splice(at, 0, createRepeatItem(repeat, `${repeat.itemLabel} ${items.length + 1}`));
    return items;
  });
}

export function removeRepeatItem(nodes: readonly LessonFormNode[], repeatId: string, itemId: string): LessonFormNode[] {
  return updateRepeatItems(nodes, repeatId, (repeat) => (repeat.items.length > 1 ? repeat.items.filter((item) => item.id !== itemId) : repeat.items));
}

export function addTableRow(nodes: readonly LessonFormNode[], tableId: string): LessonFormNode[] {
  return updateNodeById(nodes, tableId, (node) => (node.kind === "table" ? { ...node, rows: [...node.rows, createTableRow(node)] } : node));
}

export function removeTableRow(nodes: readonly LessonFormNode[], tableId: string, rowId: string): LessonFormNode[] {
  return updateNodeById(nodes, tableId, (node) => (
    node.kind === "table" && node.rows.length > 1 ? { ...node, rows: node.rows.filter((row) => row.id !== rowId) } : node
  ));
}

export interface FormOutlineEntry {
  id: string;
  label: string;
  depth: number;
  repeatId?: string;
}

/** Sidebar entries: top-level sections and every repeat item (activities), in document order. */
export function buildFormOutline(nodes: readonly LessonFormNode[]): FormOutlineEntry[] {
  const out: FormOutlineEntry[] = [];
  const walk = (list: readonly LessonFormNode[], depth: number) => {
    for (const node of list) {
      if (node.kind === "section") {
        if (depth === 0) out.push({ id: node.id, label: node.title, depth });
        walk(node.children, depth + 1);
      } else if (node.kind === "repeat") {
        for (const item of node.items) out.push({ id: item.id, label: item.title || node.itemLabel, depth: Math.min(depth, 1), repeatId: node.id });
      }
    }
  };
  walk(nodes, 0);
  return out;
}

/** Counts shown in the preview dialog. */
export function countFormSlots(nodes: readonly LessonFormNode[]): { sections: number; fields: number; tables: number; repeats: number } {
  const counts = { sections: 0, fields: 0, tables: 0, repeats: 0 };
  const walk = (list: readonly LessonFormNode[]) => {
    for (const node of list) {
      if (node.kind === "section") {
        counts.sections += 1;
        walk(node.children);
      } else if (node.kind === "field") counts.fields += 1;
      else if (node.kind === "table") counts.tables += 1;
      else {
        counts.repeats += 1;
        node.items.forEach((item) => walk(item.children));
      }
    }
  };
  walk(nodes);
  return counts;
}

function normalizeName(value: string): string {
  return value.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Matches a subject name written in a sample ("Toán", "Ngữ văn 7") to the catalog. */
export function matchDetectedSubject<T extends { id: string; name_vi: string }>(subjects: readonly T[], detected: string | null | undefined): T | null {
  if (!detected) return null;
  const target = normalizeName(detected);
  return subjects.find((subject) => normalizeName(subject.name_vi) === target)
    ?? subjects.find((subject) => {
      const name = normalizeName(subject.name_vi);
      return name.startsWith(target) || target.startsWith(name);
    })
    ?? null;
}
