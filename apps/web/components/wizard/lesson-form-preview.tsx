"use client";

import React, { useState } from "react";
import {
  cloneLessonFormNodes,
  defaultIdFactory,
  LESSON_FORM_LIMITS,
  type LessonFormBinding,
  type LessonFormNode,
  type LessonFormV1,
} from "@soanday/ai-contracts/src/lesson-form.js";
import { Modal } from "../ui/modal.js";
import { Button } from "../ui/button.js";
import { AlertTriangle, Plus, Trash2 } from "../ui/icons.js";
import { countFormSlots, removeNodeById, updateNodeById, updateRepeatItems } from "../../lib/lesson-forms/form-tree.js";

export interface LessonFormDetailDto {
  id: string;
  name: string;
  status: "analyzing" | "ready" | "failed";
  errorCode: string | null;
  analysisMode: "ai" | "fallback" | null;
  sourceFileName: string;
  structure: LessonFormV1 | null;
}

const BINDING_LABEL: Record<LessonFormBinding, string> = {
  title: "Tên bài dạy",
  subject: "Môn học",
  grade: "Lớp",
  duration: "Thời lượng",
  teacher: "Giáo viên",
  school: "Trường",
};

const INPUT = "w-full rounded-md border border-canvas-300 bg-canvas-50 px-2.5 py-1.5 text-sm text-ink-900 outline-none focus:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-100";
const CHIP = "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium";

type ItemsUpdate = Parameters<typeof updateRepeatItems>[2];

/**
 * Review + light editing of an analyzed form before it is used: rename the
 * form, retitle sections/labels/columns, drop what the analyzer got wrong and
 * adjust the list of repeated blocks. Values are never edited here — this is
 * the skeleton only.
 */
export function LessonFormPreview({
  form,
  onClose,
  onSaved,
}: {
  form: LessonFormDetailDto & { structure: LessonFormV1 };
  onClose: () => void;
  onSaved: (form: LessonFormDetailDto) => void;
}) {
  const [name, setName] = useState(form.name);
  const [nodes, setNodes] = useState<LessonFormNode[]>(form.structure.nodes);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const counts = countFormSlots(nodes);

  function patchNode(id: string, patch: (node: LessonFormNode) => LessonFormNode) {
    setNodes((current) => updateNodeById(current, id, patch));
  }

  async function save() {
    if (!name.trim()) {
      setError("Hãy đặt tên cho form.");
      return;
    }
    if (counts.fields + counts.tables === 0) {
      setError("Khung cần ít nhất một ô nội dung hoặc bảng.");
      return;
    }
    setSaving(true);
    setError(null);
    // Repeat items of a FORM are blank copies of the template; rebuild them so
    // edits made to the template reach every block.
    const syncRepeats = (list: readonly LessonFormNode[]): LessonFormNode[] => list.map((node) => {
      if (node.kind === "section") return { ...node, children: syncRepeats(node.children) };
      if (node.kind !== "repeat") return node;
      return { ...node, items: node.items.map((item) => ({ id: item.id, title: item.title, children: cloneLessonFormNodes(node.template) })) };
    });
    try {
      const response = await fetch(`/api/lesson-forms/${form.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), structure: { schemaVersion: "lesson-form-v1", name: name.trim(), nodes: syncRepeats(nodes), ...(form.structure.detected ? { detected: form.structure.detected } : {}) } }),
      });
      const body = (await response.json().catch(() => ({}))) as { item?: LessonFormDetailDto; error?: string };
      if (!response.ok || !body.item) {
        setError(body.error === "invalid_structure"
          ? "Khung chưa hợp lệ: mỗi mục cần có tiêu đề và khung cần ít nhất một ô nội dung."
          : "Không lưu được khung. Vui lòng thử lại.");
        return;
      }
      onSaved(body.item);
    } catch {
      setError("Không lưu được khung. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Xem & chỉnh khung giáo án mẫu"
      description={`Từ file: ${form.sourceFileName}`}
      size="lg"
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Huỷ</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Đang lưu…" : "Lưu khung"}</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-4">
        {form.analysisMode === "fallback" ? (
          <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            AI đang bận nên hệ thống dựng khung tự động từ các tiêu đề trong file. Hãy kiểm tra và chỉnh lại trước khi dùng.
          </p>
        ) : null}
        <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-500">
          Tên form
          <input value={name} maxLength={LESSON_FORM_LIMITS.nameChars} onChange={(event) => setName(event.target.value)} className={INPUT} />
        </label>
        <p className="text-xs text-ink-500">
          {counts.sections} mục · {counts.fields} ô nội dung · {counts.tables} bảng{counts.repeats > 0 ? ` · ${counts.repeats} nhóm hoạt động lặp lại` : ""}
        </p>
        <div className="flex flex-col gap-2">
          {nodes.map((node) => (
            <NodeRow
              key={node.id}
              node={node}
              depth={0}
              onPatch={patchNode}
              onRemove={(id) => setNodes((current) => removeNodeById(current, id))}
              onItems={(repeatId, update) => setNodes((current) => updateRepeatItems(current, repeatId, update))}
            />
          ))}
        </div>
        {error ? <p role="alert" className="text-sm text-[#de4c4c]">{error}</p> : null}
      </div>
    </Modal>
  );
}

function NodeRow({
  node,
  depth,
  onPatch,
  onRemove,
  onItems,
}: {
  node: LessonFormNode;
  depth: number;
  onPatch: (id: string, patch: (node: LessonFormNode) => LessonFormNode) => void;
  onRemove: (id: string) => void;
  onItems: (repeatId: string, update: ItemsUpdate) => void;
}) {
  const remove = (
    <button
      type="button"
      onClick={() => onRemove(node.id)}
      aria-label="Xoá khỏi khung"
      title="Xoá khỏi khung"
      className="shrink-0 rounded-md p-1 text-ink-400 transition hover:bg-red-50 hover:text-red-600"
    >
      <Trash2 className="h-4 w-4" aria-hidden="true" />
    </button>
  );

  if (node.kind === "section") {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className={`${CHIP} bg-brand-50 text-brand-700`}>Mục</span>
          <input
            aria-label="Tiêu đề mục"
            value={node.title}
            maxLength={LESSON_FORM_LIMITS.titleChars}
            onChange={(event) => onPatch(node.id, (current) => ({ ...current, title: event.target.value }) as LessonFormNode)}
            className={`${INPUT} font-semibold`}
          />
          {remove}
        </div>
        {node.children.length > 0 ? (
          <div className="ml-2 flex flex-col gap-2 border-l-2 border-canvas-200 pl-3">
            {node.children.map((child) => (
              <NodeRow key={child.id} node={child} depth={depth + 1} onPatch={onPatch} onRemove={onRemove} onItems={onItems} />
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  if (node.kind === "field") {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className={`${CHIP} bg-emerald-50 text-emerald-700`}>{node.bind ? "Tự điền" : "Ô nội dung"}</span>
          <input
            aria-label="Nhãn ô nội dung"
            value={node.label}
            placeholder="(không nhãn)"
            maxLength={LESSON_FORM_LIMITS.titleChars}
            onChange={(event) => onPatch(node.id, (current) => ({ ...current, label: event.target.value }) as LessonFormNode)}
            className={INPUT}
          />
          {remove}
        </div>
        {node.bind ? <p className="pl-1 text-xs text-ink-500">Lấy từ thông tin bài dạy: {BINDING_LABEL[node.bind]}</p> : null}
        {!node.bind && node.hint ? <p className="line-clamp-2 pl-1 text-xs text-ink-500">Gợi ý từ mẫu: {node.hint}</p> : null}
      </div>
    );
  }

  if (node.kind === "table") {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-canvas-200 bg-canvas-100 p-2.5">
        <div className="flex items-center gap-2">
          <span className={`${CHIP} bg-violet-50 text-violet-700`}>Bảng</span>
          <input
            aria-label="Tên bảng"
            value={node.label}
            placeholder="(bảng không tên)"
            maxLength={LESSON_FORM_LIMITS.titleChars}
            onChange={(event) => onPatch(node.id, (current) => ({ ...current, label: event.target.value }) as LessonFormNode)}
            className={INPUT}
          />
          {remove}
        </div>
        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${node.columns.length}, minmax(0, 1fr))` }}>
          {node.columns.map((column, index) => (
            <input
              key={column.id}
              aria-label={`Tiêu đề cột ${index + 1}`}
              value={column.title}
              maxLength={LESSON_FORM_LIMITS.titleChars}
              onChange={(event) => onPatch(node.id, (current) => current.kind === "table"
                ? { ...current, columns: current.columns.map((col) => (col.id === column.id ? { ...col, title: event.target.value } : col)) }
                : current)}
              className={`${INPUT} text-xs font-medium`}
            />
          ))}
        </div>
        <p className="text-xs text-ink-500">
          {node.rows.some((row) => row.label)
            ? `Hàng cố định: ${node.rows.map((row) => row.label ?? "…").join(" · ")}`
            : "Giáo viên tự thêm hàng khi soạn"}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed border-brand-300 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${CHIP} bg-amber-50 text-amber-700`}>Nhóm lặp</span>
        <input
          aria-label="Tên phần tử lặp"
          value={node.itemLabel}
          maxLength={LESSON_FORM_LIMITS.titleChars}
          onChange={(event) => onPatch(node.id, (current) => ({ ...current, itemLabel: event.target.value }) as LessonFormNode)}
          className={`${INPUT} max-w-[12rem]`}
        />
        <span className="flex-1 text-xs text-ink-500">{node.items.length} khối, mỗi khối có cấu trúc giống nhau</span>
        {remove}
      </div>
      <div className="flex flex-col gap-1.5">
        {node.items.map((item, index) => (
          <div key={item.id} className="flex items-center gap-2">
            <input
              aria-label={`Tiêu đề khối ${index + 1}`}
              value={item.title}
              maxLength={LESSON_FORM_LIMITS.titleChars}
              onChange={(event) => onItems(node.id, (repeat) => repeat.items.map((entry) => (entry.id === item.id ? { ...entry, title: event.target.value } : entry)))}
              className={INPUT}
            />
            <button
              type="button"
              disabled={node.items.length <= 1}
              onClick={() => onItems(node.id, (repeat) => repeat.items.filter((entry) => entry.id !== item.id))}
              aria-label="Xoá khối"
              className="shrink-0 rounded-md p-1 text-ink-400 transition hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={node.items.length >= LESSON_FORM_LIMITS.items}
          onClick={() => onItems(node.id, (repeat) => [...repeat.items, { id: defaultIdFactory(), title: `${repeat.itemLabel} ${repeat.items.length + 1}`, children: [] }])}
          className="inline-flex items-center gap-1.5 self-start rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Thêm khối
        </button>
      </div>
      <p className="text-xs font-medium text-ink-700">Cấu trúc mỗi {node.itemLabel.toLowerCase() || "khối"}:</p>
      <div className="ml-2 flex flex-col gap-2 border-l-2 border-canvas-200 pl-3">
        {node.template.map((child) => (
          <NodeRow key={child.id} node={child} depth={depth + 1} onPatch={onPatch} onRemove={onRemove} onItems={onItems} />
        ))}
      </div>
    </div>
  );
}
