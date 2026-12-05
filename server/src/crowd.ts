/**
 * Demo crowd for live QR sessions (demo mode only, opt-in per session).
 *
 * When a faculty starts a live class with `simulateCrowd`, the rest of the
 * section "scans" over the first minute or so: early rush, then a trickle.
 * Who turns up is decided by the same deterministic simulation the seed and
 * the clock use, so the hour ends with the marks the demo would have had
 * anyway. A few absentees try to scan from outside, with an old photo of the
 * QR, or on a friend's phone, and show up as blocked attempts.
 *
 * Nothing runs on a timer: each poll, scan or close inserts whatever "should
 * have happened" by then. The real signed-in student is never simulated;
 * they scan for themselves.
 */
import type { DB } from "./db.ts";
import { bumpVersion, getMeta, transaction } from "./db.ts";
import { atTime } from "./lib/dates.ts";
import { rand } from "./lib/random.ts";
import { attendProbability, blockKey, simulateMark, type SimFaculty, type SimSubject } from "./sim.ts";

export interface LiveRow {
  session_id: string;
  faculty_id: string;
  secret: string;
  opened_at: string;
  closed_at: string | null;
  lat: number | null;
  lng: number | null;
  radius_m: number;
  rotate_ms: number;
  simulate: number;
}

interface Arrival {
  idx: number;
  at: number;
  distanceM: number;
}

interface Attempt {
  idx: number;
  at: number;
  check: "token" | "location" | "device";
  reason: string;
  detail: string;
}

interface Plan {
  openedAt: string;
  arrivals: Arrival[];
  attempts: Attempt[];
}

const plans = new Map<string, Plan>();

function planFor(db: DB, live: LiveRow): Plan {
  const cached = plans.get(live.session_id);
  if (cached && cached.openedAt === live.opened_at) return cached;

  const s = db
    .prepare(
      `SELECT s.id, s.date, s.weekday, s.period, s.subject_id AS subject, p."end" AS "end"
       FROM sessions s JOIN periods p ON p.no = s.period WHERE s.id = ?`,
    )
    .get(live.session_id) as { id: string; date: string; weekday: number; period: number; subject: string; end: string };
  const subj = db
    .prepare("SELECT id, type, faculty_id AS facultyId, sim_difficulty AS difficulty FROM subjects WHERE id = ?")
    .get(s.subject) as unknown as SimSubject;
  const fac = db
    .prepare("SELECT id, sim_engagement AS engagement, sim_cancel_rate AS cancelRate FROM faculty WHERE id = ?")
    .get(subj.facultyId) as unknown as SimFaculty;
  const selfIdx = getMeta<number>(db, "selfIdx") ?? 0;
  const students = db.prepare("SELECT idx, roll, sim_base AS base FROM students ORDER BY idx").all() as {
    idx: number;
    roll: string;
    base: number | null;
  }[];
  const onLeave = new Set(
    (db.prepare("SELECT student_idx AS idx FROM leaves WHERE date = ?").all(s.date) as { idx: number }[]).map((r) => r.idx),
  );

  const opened = Date.parse(live.opened_at);
  const ends = atTime(s.date, s.end);
  const key = blockKey(s.date, subj, s.period);
  const arrivals: Arrival[] = [];
  const absentees: number[] = [];
  for (const st of students) {
    if (st.idx === selfIdx || onLeave.has(st.idx)) continue;
    const prob = attendProbability({ idx: st.idx, base: st.base ?? 0.8 }, subj, fac);
    if (simulateMark(st, prob, subj, s.period, s.weekday, key) === "P") {
      // Rush in the first ~15 s, stragglers up to ~70 s.
      const at = opened + Math.round((2 + 70 * rand(`arr|${st.idx}|${s.id}`) ** 1.7) * 1000);
      if (at <= ends) arrivals.push({ idx: st.idx, at, distanceM: Math.round(3 + rand(`dist|${st.idx}|${s.id}`) * live.radius_m * 0.85) });
    } else {
      absentees.push(st.idx);
    }
  }

  const attempts: Attempt[] = [];
  for (const idx of absentees) {
    if (rand(`try|${idx}|${s.id}`) >= 0.15) continue;
    const at = opened + Math.round((6 + 60 * rand(`tat|${idx}|${s.id}`)) * 1000);
    if (at > ends) continue;
    const r = rand(`why|${idx}|${s.id}`);
    const r2 = rand(`how|${idx}|${s.id}`);
    if (r < 0.45) {
      attempts.push({
        idx,
        at,
        check: "location",
        reason: "You're outside the classroom",
        detail: `${Math.round(live.radius_m + 40 + r2 * 360)} m from class (limit ${live.radius_m} m)`,
      });
    } else if (r < 0.8) {
      attempts.push({ idx, at, check: "token", reason: "QR code expired — scan the one on screen now", detail: `QR is ${25 + Math.floor(r2 * 50)} s old` });
    } else if (arrivals.length) {
      const friend = students.find((x) => x.idx === arrivals[Math.floor(r2 * arrivals.length)].idx)!;
      attempts.push({
        idx,
        at,
        check: "device",
        reason: "Proxy blocked: this phone already marks attendance for someone else",
        detail: `Phone already used by ${friend.roll}`,
      });
    }
  }

  const plan = { openedAt: live.opened_at, arrivals, attempts };
  plans.set(live.session_id, plan);
  return plan;
}

/** Insert every simulated scan/attempt due by `nowMs`. Returns how many rows were added. */
export function advanceCrowd(db: DB, live: LiveRow | undefined, nowMs: number): number {
  if (!live || !live.simulate || live.closed_at) return 0;
  const plan = planFor(db, live);
  let added = 0;
  transaction(db, () => {
    const mark = db.prepare(
      `INSERT INTO attendance (session_id, student_idx, mark, source, marked_at) VALUES (?, ?, 'P', 'qr', ?)
       ON CONFLICT(session_id, student_idx) DO NOTHING`,
    );
    const scan = db.prepare(
      "INSERT OR IGNORE INTO scans (session_id, student_idx, device_id, lat, lng, distance_m, at) VALUES (?, ?, ?, NULL, NULL, ?, ?)",
    );
    const attempt = db.prepare(
      `INSERT OR IGNORE INTO scan_attempts (session_id, student_idx, check_key, reason, detail, simulated, sim_key, at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    );
    for (const a of plan.arrivals) {
      if (a.at > nowMs) continue;
      const at = new Date(a.at).toISOString();
      if (Number(mark.run(live.session_id, a.idx, at).changes) > 0) {
        scan.run(live.session_id, a.idx, `sim-${a.idx}`, a.distanceM, at);
        added++;
      }
    }
    for (const t of plan.attempts) {
      if (t.at > nowMs) continue;
      const simKey = `${live.session_id}|${t.idx}|${plan.openedAt}`;
      if (Number(attempt.run(live.session_id, t.idx, t.check, t.reason, t.detail, simKey, new Date(t.at).toISOString()).changes) > 0) added++;
    }
  });
  if (added) bumpVersion();
  return added;
}
