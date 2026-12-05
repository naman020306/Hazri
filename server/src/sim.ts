/**
 * Demo simulation: decides, deterministically, whether a class hour was held
 * and who turned up. The seed uses it for the past, and the clock (clock.ts)
 * keeps using it as real time passes, so a demo database keeps "living" the
 * same way the frontend mock does. Real data (QR scans, faculty marking)
 * always wins: the simulation only fills hours nobody marked.
 */
import { clamp, pick, rand, randRange } from "./lib/random.ts";
import {
  CLASS_SIZE,
  FIRST_NAMES,
  LAST_NAMES,
  PERIOD_MOD,
  SELF_P,
  SELF_PERIOD_MOD,
  STUDENT,
  STUDENT_BASE_RANGE,
} from "./seed/demo-config.ts";

export type Mark = "P" | "A" | "OD";

export interface SimStudent {
  idx: number;
  roll: string;
  name: string;
  base: number;
  ability: number;
}

export interface SimSubject {
  id: string;
  type: "theory" | "lab";
  facultyId: string;
  difficulty: number;
}

export interface SimFaculty {
  id: string;
  engagement: number;
  cancelRate: number;
}

/** The section roster, identical to the frontend's buildStudents(). */
export function buildStudents(): SimStudent[] {
  const list: SimStudent[] = [];
  const used = new Set<string>([STUDENT.name]);
  const selfRoll = Number(STUDENT.roll.slice(-3));
  const rolls = Array.from({ length: CLASS_SIZE }, (_, i) => i + 1).filter((n) => n !== selfRoll);

  list.push({ idx: 0, roll: STUDENT.roll, name: STUDENT.name, base: 0.85, ability: 0.85 });
  for (let i = 1; i < CLASS_SIZE; i++) {
    let name = "";
    let tries = 0;
    do {
      name = `${pick(`fn${i}-${tries}`, FIRST_NAMES)} ${pick(`ln${i}-${tries}`, LAST_NAMES)}`;
      tries++;
    } while (used.has(name));
    used.add(name);
    const base = randRange(`base${i}`, STUDENT_BASE_RANGE[0], STUDENT_BASE_RANGE[1]);
    list.push({
      idx: i,
      roll: `24CSE${String(rolls[i - 1]).padStart(3, "0")}`,
      name,
      base,
      ability: clamp(0.3 + base * 0.58 + randRange(`ab${i}`, -0.13, 0.12), 0.34, 0.97),
    });
  }
  return list;
}

export function attendProbability(st: { idx: number; base: number }, s: SimSubject, fac: SimFaculty): number {
  if (st.idx === 0) return SELF_P[s.id] ?? st.base;
  return clamp(st.base + fac.engagement + randRange(`sp${st.idx}${s.id}`, -0.07, 0.07), 0.3, 0.995);
}

/** Labs are 2-hour blocks: the whole block is cancelled/attended together. */
export function blockKey(date: string, subject: SimSubject, periodNo: number): string {
  return subject.type === "lab" ? `${date}${subject.id}` : `${date}P${periodNo}`;
}

export function simulateHeld(key: string, fac: SimFaculty): boolean {
  return !(rand(`c${key}`) < fac.cancelRate);
}

export function simulateMark(
  st: { idx: number },
  prob: number,
  subject: SimSubject,
  periodNo: number,
  weekday: number,
  key: string,
): Mark {
  const i = periodNo - 1;
  const pMod =
    subject.type === "lab"
      ? 0
      : st.idx === 0
        ? (SELF_PERIOD_MOD[i] ?? 0) + (weekday === 5 ? -0.06 : 0)
        : (PERIOD_MOD[i] ?? 0) + (weekday === 5 ? -0.04 : 0);
  return rand(`${st.idx}|${key}`) < prob + pMod ? "P" : "A";
}

/** Internal mark for one component, rounded to the nearest half mark. */
export function simulateComponentMark(
  st: { idx: number; ability: number },
  subject: SimSubject,
  fac: SimFaculty,
  component: { key: string; max: number },
): number {
  const v = clamp(
    st.ability + subject.difficulty + fac.engagement * 0.6 + randRange(`m${st.idx}${subject.id}${component.key}`, -0.16, 0.1),
    0.15,
    1,
  );
  return Math.round(v * component.max * 2) / 2;
}
