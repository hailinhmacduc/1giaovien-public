import { Check } from "../ui/icons.js";

/** The four wizard phases shown in the top stepper (mockup order). */
const STEP_LABELS = ["Thông tin bài dạy", "Nguồn tham chiếu", "AI soạn thảo", "Xem lại & xuất"] as const;

/**
 * Horizontal 4-step progress indicator. `current` is the 1-based active step;
 * earlier steps render a brand check, the active one a brand-filled ring, and
 * later ones a muted ink-300 outline — reflecting the real wizard position.
 */
export function WizardStepper({ current }: { current: number }) {
  return (
    <ol className="flex items-center overflow-x-auto pb-1">
      {STEP_LABELS.map((label, i) => {
        const index = i + 1;
        const completed = index < current;
        const active = index === current;
        const isLast = index === STEP_LABELS.length;

        return (
          <li key={label} className={`flex items-center ${isLast ? "" : "flex-1"}`} aria-current={active ? "step" : undefined}>
            <div className="flex shrink-0 items-center gap-2">
              <span
                className={[
                  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold transition",
                  completed
                    ? "bg-brand-500 text-white"
                    : active
                      ? "bg-brand-500 text-white ring-4 ring-brand-100"
                      : "border border-ink-300 bg-canvas-50 text-ink-500",
                ].join(" ")}
              >
                {completed ? <Check className="h-4 w-4" aria-hidden="true" /> : index}
              </span>
              <span
                className={`hidden whitespace-nowrap text-sm font-medium sm:block ${
                  active ? "text-brand-600" : completed ? "text-ink-900" : "text-ink-500"
                }`}
              >
                {label}
              </span>
            </div>
            {!isLast ? (
              <span
                className={`mx-2 h-px flex-1 sm:mx-3 ${completed ? "bg-brand-500" : "bg-canvas-300"}`}
                aria-hidden="true"
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
