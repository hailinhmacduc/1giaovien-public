"use client";

import React, { useMemo, useState } from "react";
import {
  groupPoints,
  LESSON_RUBRIC_LIMITS,
  RULES,
  type LessonRubricCheck,
  type LessonRubricV1,
} from "@soanday/domain";

/**
 * Màn cài đặt bộ tiêu chuẩn chấm giáo án.
 *
 * Trường bạn không theo Công văn 5512 thì không phải dùng bộ 5512. Chọn một bộ
 * mẫu, bấm "Tạo bản riêng", rồi sửa từng tiêu chí: mỗi tiêu chí chọn để **máy
 * kiểm** (điểm nhảy ngay khi gõ, không tốn lượt AI) hay để **AI chấm** (đọc
 * hiểu nội dung, chạy khi bấm nút).
 */

export interface RubricItem {
  id: string;
  name: string;
  description: string | null;
  source: "builtin" | "mine";
  groupCount: number;
  checkCount: number;
  definition: LessonRubricV1;
}

const INPUT =
  "rounded-lg border border-canvas-300 bg-white px-2.5 py-1.5 text-sm text-ink-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500";

function newId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function AddCheck({ onAdd, onCancel }: { onAdd: (check: LessonRubricCheck) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<"rule" | "ai">("rule");
  const [rule, setRule] = useState("notEmpty");
  const [label, setLabel] = useState("");
  const [points, setPoints] = useState("10");
  const [words, setWords] = useState("");
  const [slot, setSlot] = useState("");
  const [number, setNumber] = useState("3");
  const [column, setColumn] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Mỗi phép kiểm tự khai tham số của nó, nên biểu mẫu này dựng theo khai báo
  // chứ không phải viết tay từng trường hợp.
  const needs = new Set((RULES[rule]?.params ?? []).map((param) => param.kind));

  function submit() {
    const trimmed = label.trim();
    if (!trimmed) {
      setError("Nhập câu tiêu chí để giáo viên đọc hiểu.");
      return;
    }
    const parsed = Number.parseInt(points, 10);
    const pts = Number.isFinite(parsed) ? Math.max(0, Math.min(LESSON_RUBRIC_LIMITS.maxPoints, parsed)) : 10;
    if (kind === "ai") {
      onAdd({ kind: "ai", id: newId("ai"), label: trimmed, points: pts });
      return;
    }
    onAdd({
      kind: "rule",
      id: newId("rule"),
      label: trimmed,
      points: pts,
      rule,
      args: {
        ...(needs.has("slot") ? { slot: slot.trim() } : {}),
        ...(needs.has("words") ? { words: words.split(",").map((word) => word.trim()).filter(Boolean) } : {}),
        ...(needs.has("number") ? { number: Number.parseInt(number, 10) || 3 } : {}),
        ...(needs.has("column") ? { column: column.trim() } : {}),
      },
    });
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-canvas-300 bg-canvas-50 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-600">
          Ai chấm
          <select className={INPUT} value={kind} onChange={(event) => setKind(event.target.value as "rule" | "ai")}>
            <option value="rule">Tự động kiểm — điểm nhảy ngay khi gõ</option>
            <option value="ai">AI chấm — chạy khi bấm nút</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-600">
          Điểm
          <input className={INPUT} value={points} onChange={(event) => setPoints(event.target.value)} inputMode="numeric" />
        </label>
      </div>

      {kind === "rule" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-medium text-ink-600">
            Phép kiểm
            <select className={INPUT} value={rule} onChange={(event) => setRule(event.target.value)}>
              {Object.values(RULES).map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.label}</option>
              ))}
            </select>
          </label>
          {needs.has("slot") ? (
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-600">
              Id mục trong giáo án
              <input className={INPUT} value={slot} onChange={(event) => setSlot(event.target.value)} placeholder="ví dụ f-tailieu" />
            </label>
          ) : null}
          {needs.has("words") ? (
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-600">
              Từ khoá, cách nhau bằng dấu phẩy
              <input className={INPUT} value={words} onChange={(event) => setWords(event.target.value)} placeholder="sản phẩm, kết luận" />
            </label>
          ) : null}
          {needs.has("number") ? (
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-600">
              Con số
              <input className={INPUT} value={number} onChange={(event) => setNumber(event.target.value)} inputMode="numeric" />
            </label>
          ) : null}
          {needs.has("column") ? (
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-600">
              Tên cột
              <input className={INPUT} value={column} onChange={(event) => setColumn(event.target.value)} placeholder="Tg thực" />
            </label>
          ) : null}
        </div>
      ) : null}

      <label className="flex flex-col gap-1 text-xs font-medium text-ink-600">
        Câu tiêu chí hiện cho giáo viên
        <textarea
          className={`${INPUT} min-h-[56px]`}
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          placeholder="ví dụ: Mọi hoạt động phải ghi sản phẩm cần đạt"
        />
      </label>

      {error ? <p role="alert" className="text-xs text-rose-600">{error}</p> : null}

      <div className="flex gap-2">
        <button type="button" onClick={submit} className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700">
          Thêm vào nhóm
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg border border-canvas-300 px-3 py-1.5 text-xs font-medium text-ink-700 hover:bg-canvas-100">
          Huỷ
        </button>
      </div>
    </div>
  );
}

export function RubricEditor({ initial }: { initial: RubricItem[] }) {
  const [items, setItems] = useState(initial);
  const [selectedId, setSelectedId] = useState(initial[0]?.id ?? "");
  const [draft, setDraft] = useState<LessonRubricV1 | null>(initial[0]?.definition ?? null);
  const [name, setName] = useState(initial[0]?.name ?? "");
  const [adding, setAdding] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const selected = useMemo(() => items.find((item) => item.id === selectedId) ?? null, [items, selectedId]);
  const editable = selected?.source === "mine";

  function select(item: RubricItem) {
    setSelectedId(item.id);
    setDraft(item.definition);
    setName(item.name);
    setAdding(null);
    setNote(null);
  }

  async function createCopy() {
    if (!selected) return;
    setBusy(true);
    setNote(null);
    try {
      const response = await fetch("/api/lesson-rubrics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: selected.id }),
      });
      const body = (await response.json()) as RubricItem & { error?: string };
      if (!response.ok) {
        setNote(body.error === "too_many" ? "Bạn đã có quá nhiều bộ tiêu chuẩn. Xoá bớt rồi thử lại." : "Không tạo được bản riêng.");
        return;
      }
      setItems((previous) => [...previous, body]);
      select(body);
      setNote("Đã tạo bản riêng — giờ bạn sửa tiêu chí thoải mái.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!selected || !draft || !editable) return;
    setBusy(true);
    setNote(null);
    try {
      const response = await fetch(`/api/lesson-rubrics/${selected.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, definition: draft }),
      });
      const body = (await response.json()) as RubricItem & { error?: string };
      if (!response.ok) {
        setNote(body.error === "invalid_definition" ? "Bộ tiêu chí chưa hợp lệ, xem lại các mục kiểm." : "Chưa lưu được.");
        return;
      }
      setItems((previous) => previous.map((item) => (item.id === body.id ? body : item)));
      setNote("Đã lưu.");
    } finally {
      setBusy(false);
    }
  }

  function patchDraft(update: (current: LessonRubricV1) => LessonRubricV1) {
    setDraft((current) => (current ? update(current) : current));
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="flex flex-col gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wide text-ink-500">Bộ tiêu chuẩn</h2>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => select(item)}
            aria-pressed={item.id === selectedId}
            className={`rounded-xl border p-3 text-left transition ${
              item.id === selectedId ? "border-brand-500 bg-brand-50" : "border-canvas-300 bg-white hover:bg-canvas-50"
            }`}
          >
            <span className="block text-sm font-semibold text-ink-900">
              {item.name}
              <span className="ml-1.5 rounded-full bg-canvas-200 px-1.5 py-px text-[10px] font-bold text-ink-600">
                {item.source === "builtin" ? "Mẫu" : "Bản của bạn"}
              </span>
            </span>
            <span className="block text-xs text-ink-500">{item.groupCount} nhóm · {item.checkCount} mục kiểm</span>
          </button>
        ))}
      </aside>

      <section className="flex flex-col gap-3">
        {selected && draft ? (
          <>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div className="min-w-0">
                {editable ? (
                  <input
                    className={`${INPUT} w-full max-w-sm font-semibold`}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    aria-label="Tên bộ tiêu chuẩn"
                  />
                ) : (
                  <h3 className="text-base font-bold text-ink-900">{selected.name}</h3>
                )}
                <p className="mt-1 text-xs text-ink-500">{selected.description}</p>
              </div>
              {editable ? (
                <button type="button" onClick={save} disabled={busy} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
                  Lưu bộ tiêu chuẩn
                </button>
              ) : (
                <button type="button" onClick={createCopy} disabled={busy} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
                  Tạo bản riêng để sửa
                </button>
              )}
            </div>

            {!editable ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Đây là bộ mẫu của hệ thống nên không sửa được. Bấm “Tạo bản riêng để sửa” là có bản của bạn.
              </p>
            ) : null}
            {note ? <p role="status" className="text-xs font-medium text-emerald-700">{note}</p> : null}

            {draft.groups.map((group, groupIndex) => {
              const points = groupPoints(group);
              const balanced = points.total === LESSON_RUBRIC_LIMITS.targetGroupPoints;
              return (
                <div key={group.id} className="rounded-xl border border-canvas-300 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-canvas-200 bg-canvas-50 px-3 py-2">
                    {editable ? (
                      <input
                        className={`${INPUT} min-w-[200px] font-semibold`}
                        value={group.name}
                        aria-label="Tên nhóm tiêu chí"
                        onChange={(event) =>
                          patchDraft((current) => ({
                            ...current,
                            groups: current.groups.map((entry, index) =>
                              index === groupIndex ? { ...entry, name: event.target.value } : entry,
                            ),
                          }))
                        }
                      />
                    ) : (
                      <span className="text-sm font-bold text-ink-900">{group.name}</span>
                    )}
                    <span className={`text-xs font-semibold tabular-nums ${balanced ? "text-ink-500" : "text-rose-600"}`}>
                      Tổng {points.total}/100{balanced ? "" : " — nên bằng 100"}
                    </span>
                  </div>

                  <ul>
                    {group.checks.map((check, checkIndex) => (
                      <li
                        key={check.id}
                        className="grid grid-cols-[auto_minmax(0,1fr)_72px_auto] items-center gap-2 border-t border-canvas-200 px-3 py-2 first:border-t-0"
                      >
                        <span className={`rounded px-1.5 py-px text-[10px] font-bold ${check.kind === "ai" ? "bg-brand-50 text-brand-700" : "bg-emerald-50 text-emerald-700"}`}>
                          {check.kind === "ai" ? "AI" : "Tự động"}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm text-ink-800">{check.label}</span>
                          <span className="block text-[11px] text-ink-400">
                            {check.kind === "rule"
                              ? RULES[check.rule]?.describe(check.args, (id) => id) ?? "Tự động kiểm"
                              : "AI đọc giáo án và chấm theo yêu cầu này"}
                          </span>
                        </span>
                        <input
                          className={`${INPUT} w-full text-center tabular-nums`}
                          value={String(check.points)}
                          disabled={!editable}
                          inputMode="numeric"
                          aria-label={`Điểm cho “${check.label}”`}
                          onChange={(event) => {
                            const value = Number.parseInt(event.target.value, 10);
                            patchDraft((current) => ({
                              ...current,
                              groups: current.groups.map((entry, index) =>
                                index !== groupIndex
                                  ? entry
                                  : {
                                      ...entry,
                                      checks: entry.checks.map((item, position) =>
                                        position === checkIndex
                                          ? { ...item, points: Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0 }
                                          : item,
                                      ),
                                    },
                              ),
                            }));
                          }}
                        />
                        {editable ? (
                          <button
                            type="button"
                            className="rounded-lg px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                            onClick={() =>
                              patchDraft((current) => ({
                                ...current,
                                groups: current.groups.map((entry, index) =>
                                  index === groupIndex
                                    ? { ...entry, checks: entry.checks.filter((_, position) => position !== checkIndex) }
                                    : entry,
                                ),
                              }))
                            }
                          >
                            Xoá
                          </button>
                        ) : (
                          <span />
                        )}
                      </li>
                    ))}
                  </ul>

                  {editable ? (
                    <div className="border-t border-canvas-200 p-3">
                      {adding === groupIndex ? (
                        <AddCheck
                          onCancel={() => setAdding(null)}
                          onAdd={(check) => {
                            patchDraft((current) => ({
                              ...current,
                              groups: current.groups.map((entry, index) =>
                                index === groupIndex ? { ...entry, checks: [...entry.checks, check] } : entry,
                              ),
                            }));
                            setAdding(null);
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setAdding(groupIndex)}
                          className="rounded-lg border border-canvas-300 px-3 py-1.5 text-xs font-medium text-ink-700 hover:bg-canvas-100"
                        >
                          + Thêm mục kiểm
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </>
        ) : (
          <p className="text-sm text-ink-500">Chọn một bộ tiêu chuẩn ở bên trái.</p>
        )}
      </section>
    </div>
  );
}
