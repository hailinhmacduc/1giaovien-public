import type { ReactNode } from "react";
import { Card } from "../ui/card.js";

/** Consistent empty state with a title, description and a primary CTA slot. */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <Card className="flex flex-col items-center gap-3 py-12 text-center">
      {icon ? (
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600">{icon}</span>
      ) : null}
      <div>
        <p className="text-base font-semibold text-ink-900">{title}</p>
        {description ? <p className="mt-1 text-sm text-ink-500">{description}</p> : null}
      </div>
      {action}
    </Card>
  );
}
