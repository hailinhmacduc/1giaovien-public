import React, { forwardRef, type ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "danger";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "bg-brand-500 text-white hover:bg-brand-600 disabled:bg-ink-300 disabled:text-ink-500",
  secondary:
    "border border-canvas-300 bg-canvas-50 text-ink-900 hover:bg-canvas-100 disabled:border-canvas-300 disabled:text-ink-500",
  danger: "bg-rose-600 text-white hover:bg-rose-700 disabled:bg-rose-300 disabled:text-white",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

/**
 * Shared button visual style, exported so link-styled-as-button affordances
 * (e.g. a Next.js `<Link>` that should look like a primary button) can reuse
 * the exact same classes without nesting an actual `<button>` inside an
 * `<a>` — nesting interactive elements is invalid HTML and confuses
 * assistive-tech / role-based queries.
 */
export function buttonClassName(variant: ButtonVariant = "primary", className = "") {
  return `inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${VARIANT_CLASSES[variant]} ${className}`;
}

/**
 * Small button primitive. Disabled state is conveyed via the native
 * `disabled` attribute (announced by assistive tech) plus reduced opacity
 * and a not-allowed cursor — never color alone.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", disabled, className = "", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={props.type ?? "button"}
      disabled={disabled}
      className={buttonClassName(variant, className)}
      {...props}
    />
  );
});
