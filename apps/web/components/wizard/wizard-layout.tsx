import type { ReactNode } from "react";
import { WizardStepper } from "./wizard-stepper.js";

/**
 * Chrome shared by every wizard step: page heading, the 4-step stepper, and a
 * two-column body (main form on the left, sticky summary rail on the right).
 * Columns stack on < lg; the rail follows the form in the DOM so it reads after
 * the fields on narrow screens.
 */
export function WizardLayout({
  step,
  rail,
  children,
}: {
  step: number;
  rail: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold text-ink-900 md:text-[28px]">Tạo giáo án mới bằng AI</h1>

      <WizardStepper current={step} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex flex-col gap-6">{children}</div>
        <div className="lg:sticky lg:top-6 lg:self-start">{rail}</div>
      </div>
    </div>
  );
}
