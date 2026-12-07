/**
 * Deterministic grade math for the Sổ chủ nhiệm gradebook. No AI is ever
 * involved in producing a number (docs/04 Screen 04, docs/05 §4). Every value
 * here is a pure function of the entered scores and column config so the same
 * inputs always yield the same average and the UI can label a partial result
 * as provisional.
 */

export interface GradeColumnInput {
  id: string;
  maxScore: number;
  weight: number;
}

export interface GradeEntryInput {
  columnId: string;
  /** null / undefined means "not yet entered" — excluded from the average. */
  score: number | null | undefined;
}

/** Rescales a raw score onto a 0–10 scale. Returns null when not entered. */
export function normalizeScore(score: number | null | undefined, maxScore: number): number | null {
  if (score === null || score === undefined) return null;
  if (!(maxScore > 0)) throw new RangeError("maxScore must be > 0");
  return (score / maxScore) * 10;
}

/** True when a raw score is within [0, maxScore]. Used for inline-edit validation. */
export function isScoreWithinRange(score: number, maxScore: number): boolean {
  return Number.isFinite(score) && score >= 0 && score <= maxScore;
}

export interface WeightedAverageResult {
  /** Weighted average on the 0–10 scale, or null when nothing is entered. */
  average: number | null;
  /** True when at least one active column has no score yet. */
  provisional: boolean;
  enteredColumns: number;
  totalColumns: number;
}

/**
 * @deprecated Legacy helper retained for historical non-gradebook consumers.
 * The homeroom gradebook uses calculateSecondarySemesterAverage and never
 * accepts arbitrary decimal weights.
 *
 * Legacy weighted average over the columns that actually have a score:
 *   avg = Σ(normalized · weight) / Σ(weight of entered columns)
 * (docs/05 §4). Columns with weight 0 contribute nothing; if every entered
 * column has weight 0 the average falls back to a plain mean so a score is
 * still shown. `provisional` is true whenever some active column is still blank.
 */
export function weightedAverage(
  columns: GradeColumnInput[],
  entries: GradeEntryInput[],
): WeightedAverageResult {
  const scoreByColumn = new Map<string, number | null | undefined>();
  for (const e of entries) scoreByColumn.set(e.columnId, e.score);

  let weightedSum = 0;
  let weightTotal = 0;
  let plainSum = 0;
  let entered = 0;

  for (const col of columns) {
    const normalized = normalizeScore(scoreByColumn.get(col.id), col.maxScore);
    if (normalized === null) continue;
    entered += 1;
    plainSum += normalized;
    weightedSum += normalized * col.weight;
    weightTotal += col.weight;
  }

  let average: number | null = null;
  if (entered > 0) {
    average = weightTotal > 0 ? weightedSum / weightTotal : plainSum / entered;
    average = Math.round(average * 100) / 100;
  }

  return {
    average,
    provisional: entered < columns.length,
    enteredColumns: entered,
    totalColumns: columns.length,
  };
}

/** Sum of active-column weights; the UI warns when this is not ~1.0 / 100%. */
export function totalWeight(columns: GradeColumnInput[]): number {
  return columns.reduce((sum, c) => sum + c.weight, 0);
}

export interface ScoreDistributionBucket {
  label: string;
  min: number;
  max: number;
  count: number;
}

/** Numeric analysis bands over 0–10 averages; these are not official rankings. */
export function scoreDistribution(averages: Array<number | null>): ScoreDistributionBucket[] {
  const buckets: ScoreDistributionBucket[] = [
    { label: "<5.0", min: 0, max: 5, count: 0 },
    { label: "5.0–6.4", min: 5, max: 6.5, count: 0 },
    { label: "6.5–7.9", min: 6.5, max: 8, count: 0 },
    { label: "8.0–10", min: 8, max: 10.01, count: 0 },
  ];
  for (const avg of averages) {
    if (avg === null) continue;
    const bucket = buckets.find((b) => avg >= b.min && avg < b.max);
    if (bucket) bucket.count += 1;
  }
  return buckets;
}
