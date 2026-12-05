/**
 * Moves the database forward to "now" before reads:
 *
 *  1. Finalise: a held class hour whose period has ended gets an explicit
 *     Absent for every student with no mark (QR sessions nobody closed).
 *  2. Autofill (demo databases only): a class hour that ended but that no
 *     faculty opened or marked is simulated exactly like the seed did, so
 *     the demo keeps going day after day without anyone marking attendance.
 *
 * Cheap: runs at most once per THROTTLE_MS unless forced.
 */
import type { DB } from "./db.ts";
import { bumpVersion, getMeta, transaction } from "./db.ts";
import { atTime, iso, minutesNow, toMinutes } from "./lib/dates.ts";
import { attendProbability, blockKey, simulateHeld, simulateMark, type Mark, type SimFaculty, type SimSubject } from "./sim.ts";
import { advanceCrowd, type LiveRow } from "./crowd.ts";

const THROTTLE_MS = 15_000;
let lastRun = 0;

interface EndedRow {
  id: string;
  date: string;
  weekday: number;
  period: number;
  subject_id: string;
  state: "held" | "upcoming";
  end: string;
}

export function catchUp(db: DB, now: Date = new Date(), force = false): number {
  if (!force && Date.now() - lastRun < THROTTLE_MS) return 0;
  lastRun = Date.now();

  const today = iso(now);
  const nowMin = minutesNow(now);
  const ended = (
    db
      .prepare(
        `SELECT s.id, s.date, s.weekday, s.period, s.subject_id, s.state, p."end" AS "end"
         FROM sessions s JOIN periods p ON p.no = s.period
         WHERE s.date <= ? AND s.state IN ('held', 'upcoming')
         ORDER BY s.date, s.period`,
      )
      .all(today) as unknown as EndedRow[]
  ).filter((r) => r.date < today || toMinutes(r.end) <= nowMin);
  if (ended.length === 0) return 0;

  const studentCount = (db.prepare("SELECT COUNT(*) AS n FROM students").get() as { n: number }).n;
  const markedCount = db.prepare("SELECT COUNT(*) AS n FROM attendance WHERE session_id = ?");
  const toFinalise = ended.filter(
    (r) => r.state === "held" && (markedCount.get(r.id) as { n: number }).n < studentCount,
  );
  const autofill = getMeta<boolean>(db, "autofill") === true;
  const toSimulate = autofill ? ended.filter((r) => r.state === "upcoming") : [];
  if (toFinalise.length === 0 && toSimulate.length === 0) return 0;

  const leaves = new Map<string, "medical" | "od">();
  for (const l of db.prepare("SELECT student_idx, date, kind FROM leaves").all() as { student_idx: number; date: string; kind: "medical" | "od" }[]) {
    leaves.set(`${l.student_idx}|${l.date}`, l.kind);
  }
  const leaveMark = (idx: number, date: string): Mark | null => {
    const kind = leaves.get(`${idx}|${date}`);
    return kind === "medical" ? "A" : kind === "od" ? "OD" : null;
  };
  const stamp = now.toISOString();
  let changed = 0;

  transaction(db, () => {
    const insert = db.prepare(
      "INSERT OR IGNORE INTO attendance (session_id, student_idx, mark, source, marked_at) VALUES (?, ?, ?, ?, ?)",
    );
    const students = db.prepare("SELECT idx, sim_base AS base FROM students ORDER BY idx").all() as { idx: number; base: number | null }[];

    for (const r of toFinalise) {
      // A demo crowd nobody was watching still turned up before the bell.
      const live = db.prepare("SELECT * FROM live_sessions WHERE session_id = ?").get(r.id) as LiveRow | undefined;
      if (live) advanceCrowd(db, live, atTime(r.date, r.end));
      for (const st of students) {
        const lm = leaveMark(st.idx, r.date);
        insert.run(r.id, st.idx, lm ?? "A", lm ? "leave" : "auto", stamp);
      }
      db.prepare("UPDATE live_sessions SET closed_at = ? WHERE session_id = ? AND closed_at IS NULL").run(stamp, r.id);
      changed++;
    }

    if (toSimulate.length) {
      const subjects = new Map(
        (
          db.prepare("SELECT id, type, faculty_id AS facultyId, sim_difficulty AS difficulty FROM subjects").all() as unknown as SimSubject[]
        ).map((s) => [s.id, s]),
      );
      const faculty = new Map(
        (
          db.prepare("SELECT id, sim_engagement AS engagement, sim_cancel_rate AS cancelRate FROM faculty").all() as unknown as SimFaculty[]
        ).map((f) => [f.id, f]),
      );
      const setState = db.prepare("UPDATE sessions SET state = ? WHERE id = ?");
      for (const r of toSimulate) {
        const subj = subjects.get(r.subject_id)!;
        const fac = faculty.get(subj.facultyId)!;
        const key = blockKey(r.date, subj, r.period);
        const held = simulateHeld(key, fac);
        setState.run(held ? "held" : "cancelled", r.id);
        changed++;
        if (!held) continue;
        for (const st of students) {
          const lm = leaveMark(st.idx, r.date);
          const prob = attendProbability({ idx: st.idx, base: st.base ?? 0.8 }, subj, fac);
          const mark = lm ?? simulateMark(st, prob, subj, r.period, r.weekday, key);
          insert.run(r.id, st.idx, mark, lm ? "leave" : "sim", null);
        }
      }
    }
  });

  if (changed) bumpVersion();
  return changed;
}

/** Let the next read run catch-up immediately (after a seed, in tests). */
export function resetClock(): void {
  lastRun = 0;
}
