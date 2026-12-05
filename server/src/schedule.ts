/**
 * Keeps future class hours in step with the timetable, holidays and the
 * semester end date after an admin changes any of them.
 *
 * Only hours that haven't started, haven't been opened live and have no
 * marks are rebuilt. Past and in-progress hours (and anything cancelled in
 * advance) are left alone.
 */
import type { DB } from "./db.ts";
import { bumpVersion, getMeta, transaction } from "./db.ts";
import { addDays, daysBetween, fromIso, iso, minutesNow, toMinutes } from "./lib/dates.ts";

interface SemesterMeta {
  start: string;
  end: string;
}

export function rebuildUpcoming(db: DB, now: Date = new Date()): { removed: number; added: number } {
  const sem = getMeta<SemesterMeta>(db, "semester");
  if (!sem) return { removed: 0, added: 0 };
  const today = iso(now);
  const nowMin = minutesNow(now);
  const periods = db.prepare('SELECT no, start FROM periods ORDER BY no').all() as { no: number; start: string }[];
  const startOf = new Map(periods.map((p) => [p.no, toMinutes(p.start)]));
  const slots = db.prepare("SELECT weekday, period, subject_id AS subject FROM timetable").all() as {
    weekday: number;
    period: number;
    subject: string;
  }[];
  const holidays = new Set((db.prepare("SELECT date FROM holidays").all() as { date: string }[]).map((h) => h.date));
  const notStarted = (date: string, period: number) => date > today || (date === today && (startOf.get(period) ?? 0) > nowMin);

  let removed = 0;
  let added = 0;
  transaction(db, () => {
    const candidates = db
      .prepare(
        `SELECT id, date, period FROM sessions s
         WHERE s.state = 'upcoming' AND s.date >= ?
           AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.session_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM live_sessions l WHERE l.session_id = s.id)`,
      )
      .all(today) as { id: string; date: string; period: number }[];
    const del = db.prepare("DELETE FROM sessions WHERE id = ?");
    const deleted = new Map<string, string>(); // id -> subject, to report only real changes
    for (const c of candidates) {
      if (!notStarted(c.date, c.period)) continue;
      deleted.set(c.id, (db.prepare("SELECT subject_id AS s FROM sessions WHERE id = ?").get(c.id) as { s: string }).s);
      del.run(c.id);
    }

    const ins = db.prepare(
      "INSERT OR IGNORE INTO sessions (id, date, weekday, week, period, subject_id, state) VALUES (?, ?, ?, ?, ?, ?, 'upcoming')",
    );
    const semStart = fromIso(sem.start);
    const from = today > sem.start ? fromIso(today) : semStart;
    for (let d = from; iso(d) <= sem.end; d = addDays(d, 1)) {
      const date = iso(d);
      if (holidays.has(date)) continue;
      const wd = d.getDay();
      const week = Math.floor(daysBetween(semStart, d) / 7);
      for (const s of slots) {
        if (s.weekday !== wd || !notStarted(date, s.period)) continue;
        const id = `${date}-P${s.period}`;
        if (Number(ins.run(id, date, wd, week, s.period, s.subject).changes) === 0) continue;
        if (deleted.get(id) === s.subject) deleted.delete(id); // same hour put back: not a change
        else added++;
      }
    }
    removed = deleted.size;
  });
  bumpVersion();
  return { removed, added };
}
