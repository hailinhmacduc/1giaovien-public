import type { TimetableKind } from "@soanday/domain";

/**
 * Tailwind class strings for the six timetable cell kinds.
 *
 * This lives under `apps/web`, not in `packages/domain`, on purpose: Tailwind
 * generates CSS by scanning source *text* for class names (see
 * `apps/web/tailwind.config.ts`'s `content` globs, all rooted at `apps/web`),
 * so a class string that only appears inside `packages/domain` compiles fine
 * but is invisible to the scanner and silently produces no CSS at all. Moving
 * these strings here — where the scanner actually looks — is what fixed that.
 * `packages/domain/test/timetable-kinds.test.ts` guards against a Tailwind
 * class creeping back into the domain package.
 *
 * Every class below is a complete literal (not `bg-${kind}-50`) for the same
 * reason: the scanner reads text, not runtime values, so a constructed
 * string produces nothing either.
 *
 * Tailwind's `var()`-backed palettes (brand/ink/canvas/jade) silently emit no
 * CSS when given an alpha suffix, so these use built-in palettes only.
 */
export interface TimetableKindStyle {
  /** Cell background + border. */
  cellClass: string;
  /** Title text colour inside the cell. */
  titleClass: string;
  /** Chấm tròn đặc trong bảng chú thích trên đầu lưới. */
  dotClass: string;
}

export const TIMETABLE_KIND_STYLES: Record<TimetableKind, TimetableKindStyle> = {
  lesson: {
    cellClass: "bg-sky-100 border-sky-300 hover:bg-sky-200",
    titleClass: "text-sky-900",
    dotClass: "bg-sky-500",
  },
  other: {
    cellClass: "bg-amber-100 border-amber-300 hover:bg-amber-200",
    titleClass: "text-amber-900",
    dotClass: "bg-amber-500",
  },
  homeroom: {
    cellClass: "bg-rose-100 border-rose-300 hover:bg-rose-200",
    titleClass: "text-rose-900",
    dotClass: "bg-rose-500",
  },
  exam: {
    cellClass: "bg-orange-100 border-orange-300 hover:bg-orange-200",
    titleClass: "text-orange-900",
    dotClass: "bg-orange-500",
  },
  tutoring: {
    cellClass: "bg-violet-100 border-violet-300 hover:bg-violet-200",
    titleClass: "text-violet-900",
    dotClass: "bg-violet-500",
  },
  review: {
    cellClass: "bg-emerald-100 border-emerald-300 hover:bg-emerald-200",
    titleClass: "text-emerald-900",
    dotClass: "bg-emerald-500",
  },
};
