/**
 * Attendance math. All functions take whole-number counts and a target
 * percentage (e.g. 75) and use integer arithmetic where possible so results
 * never drift because of floating point.
 */

export function pct(attended: number, held: number): number {
  return held === 0 ? 100 : (attended / held) * 100;
}

/**
 * How many upcoming classes you can miss in a row *right now* and still be at
 * or above the target.  a / (t + k) >= T/100  =>  k <= (100a - Tt) / T
 */
export function canSkip(attended: number, held: number, target: number): number {
  const k = Math.floor((100 * attended - target * held) / target);
  return Math.max(0, k);
}

/**
 * How many classes you must attend in a row to climb back to the target.
 * (a + x) / (t + x) >= T/100  =>  x >= (Tt - 100a) / (100 - T)
 */
export function mustAttend(attended: number, held: number, target: number): number {
  if (100 * attended >= target * held) return 0;
  if (target >= 100) return Infinity;
  return Math.ceil((target * held - 100 * attended) / (100 - target));
}

export interface SemesterOutlook {
  /** classes still scheduled before the semester ends */
  remaining: number;
  /** minimum of the remaining classes you must attend to finish >= target */
  needFromRemaining: number;
  /** how many of the remaining classes you can still miss */
  canMiss: number;
  /** false when even 100% of the remaining classes is not enough */
  possible: boolean;
  /** best possible final % (attend everything left) */
  bestPossible: number;
  /** final % if you keep attending at your current rate */
  projectedAtCurrentRate: number;
}

export function semesterOutlook(
  attended: number,
  held: number,
  remaining: number,
  target: number,
): SemesterOutlook {
  const finalTotal = held + remaining;
  const needTotal = Math.ceil((target * finalTotal) / 100);
  const needFromRemaining = Math.max(0, needTotal - attended);
  const possible = needFromRemaining <= remaining;
  const rate = held === 0 ? 1 : attended / held;
  return {
    remaining,
    needFromRemaining,
    canMiss: possible ? remaining - needFromRemaining : 0,
    possible,
    bestPossible: pct(attended + remaining, finalTotal),
    projectedAtCurrentRate: pct(attended + Math.round(rate * remaining), finalTotal),
  };
}

export type Standing = "safe" | "edge" | "short";

/** safe: >= target with room to spare, edge: >= target but < 3 skips left, short: below */
export function standing(attended: number, held: number, target: number): Standing {
  if (100 * attended < target * held) return "short";
  return canSkip(attended, held, target) < 3 ? "edge" : "safe";
}

export const STANDING_META: Record<
  Standing,
  { label: string; text: string; bg: string; hex: string }
> = {
  safe: {
    label: "Safe",
    text: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-500/10",
    hex: "#10b981",
  },
  edge: {
    label: "On the edge",
    text: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-500/10",
    hex: "#f59e0b",
  },
  short: {
    label: "Short",
    text: "text-rose-600 dark:text-rose-400",
    bg: "bg-rose-500/10",
    hex: "#f43f5e",
  },
};

/** Internal-assessment marks awarded for attendance (out of 5). */
export function attendanceMarks(percent: number): number {
  if (percent >= 95) return 5;
  if (percent >= 90) return 4;
  if (percent >= 85) return 3;
  if (percent >= 80) return 2;
  if (percent >= 75) return 1;
  return 0;
}

export function fmtPct(n: number, digits = 1): string {
  return `${n.toFixed(digits)}%`;
}
