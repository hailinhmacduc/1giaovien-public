/**
 * Tiny dependency-free inline-SVG charts for the Báo cáo screen (mockup 09).
 * No charting library is installed, so these are hand-rolled: responsive
 * (viewBox + width 100%), theme-neutral (brand/ink/canvas + semantic tokens via
 * Tailwind `fill-*` / `stroke-*` classes) and accessible (role="img" + label).
 * Every value is passed in by the caller from the report snapshot — no series
 * is fabricated here.
 */

export interface BarItem {
  label: string;
  value: number;
  /** Tailwind fill-* class, e.g. "fill-emerald-500". Defaults to brand. */
  className?: string;
}

/** Vertical bar chart with a value above each bar and a label below it. */
export function BarChart({ items, ariaLabel }: { items: BarItem[]; ariaLabel: string }) {
  const W = 340;
  const H = 190;
  const top = 16;
  const chartH = 120;
  const max = Math.max(1, ...items.map((i) => i.value));
  const n = Math.max(1, items.length);
  const col = W / n;
  const bw = Math.min(46, col - 14);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={ariaLabel} preserveAspectRatio="xMidYMid meet">
      {items.map((it, i) => {
        const cx = i * col + col / 2;
        const bh = max > 0 ? (it.value / max) * chartH : 0;
        const y = top + (chartH - bh);
        return (
          <g key={i}>
            <rect x={cx - bw / 2} y={top} width={bw} height={chartH} rx={5} className="fill-canvas-200" />
            <rect x={cx - bw / 2} y={y} width={bw} height={bh} rx={5} className={it.className ?? "fill-brand-500"} />
            <text x={cx} y={y - 5} textAnchor="middle" style={{ fontSize: 12 }} className="fill-ink-700 font-medium">{it.value}</text>
            <text x={cx} y={H - 8} textAnchor="middle" style={{ fontSize: 10 }} className="fill-ink-400">{truncate(it.label)}</text>
          </g>
        );
      })}
    </svg>
  );
}

function truncate(s: string): string {
  return s.length > 10 ? `${s.slice(0, 9)}…` : s;
}

/** Ring gauge for a 0–1 rate, with a value + caption beside it. */
export function Donut({ pct, big, caption, tone = "stroke-emerald-500" }: { pct: number; big: string; caption: string; tone?: string }) {
  const r = 40;
  const c = 2 * Math.PI * r;
  const clamped = Math.min(1, Math.max(0, pct));
  const off = c * (1 - clamped);
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 100 100" className="h-24 w-24" role="img" aria-label={caption}>
        <g transform="rotate(-90 50 50)">
          <circle cx="50" cy="50" r={r} className="fill-none stroke-canvas-200" strokeWidth="10" />
          <circle cx="50" cy="50" r={r} className={`fill-none ${tone}`} strokeWidth="10" strokeDasharray={c} strokeDashoffset={off} strokeLinecap="round" />
        </g>
      </svg>
      <div>
        <p className="text-2xl font-semibold text-ink-900">{big}</p>
        <p className="text-sm text-ink-500">{caption}</p>
      </div>
    </div>
  );
}
