/**
 * The 75% math, identical to the frontend's src/lib/attendance.ts, so the
 * margins the API returns agree with what the UI would compute.
 */

export function pct(attended: number, held: number): number {
  return held === 0 ? 100 : (attended / held) * 100;
}

/** Classes you can miss in a row right now and stay at or above the target. */
export function canSkip(attended: number, held: number, target: number): number {
  const k = Math.floor((100 * attended - target * held) / target);
  return Math.max(0, k);
}

/** Classes you must attend in a row to climb back to the target (null = never). */
export function mustAttend(attended: number, held: number, target: number): number | null {
  if (100 * attended >= target * held) return 0;
  if (target >= 100) return null;
  return Math.ceil((target * held - 100 * attended) / (100 - target));
}

export interface SemesterOutlook {
  remaining: number;
  needFromRemaining: number;
  canMiss: number;
  possible: boolean;
  bestPossible: number;
  projectedAtCurrentRate: number;
}

export function semesterOutlook(attended: number, held: number, remaining: number, target: number): SemesterOutlook {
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

export function standing(attended: number, held: number, target: number): Standing {
  if (100 * attended < target * held) return "short";
  return canSkip(attended, held, target) < 3 ? "edge" : "safe";
}

/** Internal-assessment marks awarded for attendance (out of 5). */
export function attendanceMarks(percent: number): number {
  if (percent >= 95) return 5;
  if (percent >= 90) return 4;
  if (percent >= 85) return 3;
  if (percent >= 80) return 2;
  if (percent >= 75) return 1;
  return 0;
}

/** Everything the UI shows about the 75% line for one attended/held pair. */
export function margin(attended: number, held: number, remaining: number, target: number) {
  return {
    target,
    canSkip: canSkip(attended, held, target),
    mustAttend: mustAttend(attended, held, target),
    standing: standing(attended, held, target),
    outlook: semesterOutlook(attended, held, remaining, target),
  };
}

export function round1(n: number): number {
  return +n.toFixed(1);
}
