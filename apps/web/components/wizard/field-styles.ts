/**
 * Shared form-control class strings for the create-lesson wizard, kept in sync
 * with the dashboard's QuickCreateCard so the wizard reads as one visual system
 * (brand/ink/canvas tokens, 44px controls, brand focus ring).
 */

export const FIELD_CLASS =
  "h-11 w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm text-ink-900 outline-none transition placeholder:text-ink-500 focus:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-100";

export const TEXTAREA_CLASS =
  "w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none transition placeholder:text-ink-500 focus:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-100";

export const LABEL_CLASS = "flex flex-col gap-1.5 text-xs font-medium text-ink-500";

export const CARD_CLASS = "rounded-2xl border border-canvas-300 bg-canvas-50 p-5 shadow-sm md:p-6";

export const CARD_TITLE_CLASS = "flex items-center gap-2.5 text-base font-semibold text-ink-900";

export const ICON_BADGE_CLASS = "flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-brand-600";
