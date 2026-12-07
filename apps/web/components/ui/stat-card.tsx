import { Card } from "./card.js";

export function StatCard({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <Card className="flex flex-col gap-1">
      <span className="text-sm text-ink-500">{label}</span>
      <span className="text-2xl font-semibold text-ink-900">{value}</span>
      {hint ? <span className="text-xs text-ink-500">{hint}</span> : null}
    </Card>
  );
}
