"use client";

/**
 * Horizontal section tabs under the editor title. Slice-1 keeps the whole
 * lesson on one scroll, so a tab is an anchor/section-scroller: selecting it
 * scrolls the matching canvas block into view and marks itself active. The
 * default active tab is "Tiến trình bài dạy" (kept verbatim — an existing E2E
 * depends on that literal string appearing on the page).
 */
export interface EditorTab {
  id: string;
  label: string;
  /** DOM id of the canvas section to scroll to, or null for a not-yet-built section. */
  targetId: string | null;
}

/**
 * `block-assessment` only exists in the v1 document layout. Every lesson
 * generated since `lesson-plan-v2` shipped renders I. MỤC TIÊU → II. THIẾT BỊ →
 * III. TIẾN TRÌNH with no standalone assessment section, so the "Đánh giá" tab
 * scrolled nowhere and looked broken. v2 keeps assessment inside each
 * activity's c) Sản phẩm / d) Tổ chức thực hiện, which the "Tiến trình bài dạy"
 * tab already covers — so the tab is gone rather than dead.
 */
export const EDITOR_TABS: EditorTab[] = [
  { id: "overview", label: "Tổng quan", targetId: "block-objectives" },
  { id: "objectives", label: "Mục tiêu", targetId: "block-objectives" },
  { id: "preparation", label: "Chuẩn bị", targetId: "block-preparation" },
  { id: "activities", label: "Tiến trình bài dạy", targetId: "block-activities-heading" },
];

/** The tab that is active on first render. */
export const DEFAULT_TAB_ID = "activities";

export function EditorTabs({
  activeId,
  onSelect,
}: {
  activeId: string;
  onSelect: (tab: EditorTab) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Phần của giáo án"
      className="flex gap-1 overflow-x-auto border-b border-canvas-300"
    >
      {EDITOR_TABS.map((tab) => {
        const active = tab.id === activeId;
        const disabled = tab.targetId === null;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled}
            title={disabled ? "Sắp có" : undefined}
            onClick={() => onSelect(tab)}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
              disabled
                ? "cursor-not-allowed border-transparent text-ink-300"
                : active
                  ? "border-brand-500 text-brand-600"
                  : "border-transparent text-ink-500 hover:text-ink-700"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
