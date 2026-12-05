/**
 * Personal tracker: each student keeps their own subjects, weekly timetable
 * and hour-by-hour attendance (P / A / OD / C = no class). Their dashboard is
 * built only from these, never from the demo class.
 *
 * personalBase() builds the same Base shape stats.ts uses for the class, so
 * every existing selector (margins, trend, hour-wise, schedule) works as is.
 */
import type { DB } from "./db.ts";
import { getMeta } from "./db.ts";
import { addDays, daysBetween, fromIso, iso, minutesNow, toMinutes } from "./lib/dates.ts";
import { attendanceMarks, pct } from "./lib/attendance.ts";
import type { Base, Component, Faculty, Grade, Mark, Self, Semester, Session, Subject } from "./stats.ts";
import {
  nextTeachingDay,
  scheduleFor,
  selfDays,
  selfPatterns,
  selfSummary,
  selfTotal,
  selfWeeklyTrend,
  currentWeek,
  pastSemesters,
  projectedSgpa,
  selfMarksSummary,
  studentProfile,
} from "./stats.ts";

export const PALETTE = ["#6366f1", "#0ea5e9", "#a855f7", "#f59e0b", "#10b981", "#ec4899", "#06b6d4", "#8b5cf6", "#ef4444", "#84cc16"];

export interface MySubjectRow {
  id: string;
  name: string;
  short: string;
  code: string;
  type: "theory" | "lab";
  credits: number;
  facultyName: string;
  room: string;
  color: string;
  baseHeld: number;
  baseAttended: number;
}

export function mySubjects(db: DB, idx: number): MySubjectRow[] {
  return db
    .prepare(
      `SELECT id, name, short, code, type, credits, faculty_name AS facultyName, room, color,
              base_held AS baseHeld, base_attended AS baseAttended
       FROM my_subjects WHERE student_idx = ? ORDER BY ord`,
    )
    .all(idx) as unknown as MySubjectRow[];
}

export function myTimetable(db: DB, idx: number) {
  return db.prepare("SELECT weekday, period, subject_id AS subject FROM my_timetable WHERE student_idx = ?").all(idx) as {
    weekday: number;
    period: number;
    subject: string;
  }[];
}

function initials(name: string): string {
  const parts = name.replace(/^(dr|prof|mr|ms|mrs)\.?\s+/i, "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** The student's own world, in the shape stats.ts expects. */
export function personalBase(db: DB, idx: number, now: Date = new Date()): { b: Base; self: Self } {
  const semester = getMeta<Semester>(db, "semester")!;
  const periods = db.prepare('SELECT no, start, "end" AS "end" FROM periods ORDER BY no').all() as { no: number; start: string; end: string }[];
  const rows = mySubjects(db, idx);
  const subjects: Subject[] = rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    short: r.short,
    type: r.type,
    credits: r.credits,
    facultyId: `t-${r.id}`,
    color: r.color,
    room: r.room,
    difficulty: 0,
  }));
  const faculty: Faculty[] = rows.map((r) => ({
    id: `t-${r.id}`,
    name: r.facultyName || "Faculty not set",
    initials: r.facultyName ? initials(r.facultyName) : "–",
    designation: "",
    experience: 0,
    engagement: 0,
    cancelRate: 0,
    rating: 0,
    feedbackCount: 0,
    color: r.color,
  }));
  const subjectIndex = new Map(subjects.map((s, i) => [s.id, i]));

  const slots = myTimetable(db, idx).filter((s) => subjectIndex.has(s.subject));
  const maxDay = Math.max(5, ...slots.map((s) => s.weekday));
  const timetable: Record<number, (string | null)[]> = {};
  for (let wd = 1; wd <= maxDay; wd++) timetable[wd] = periods.map(() => null);
  for (const s of slots) {
    const i = periods.findIndex((p) => p.no === s.period);
    if (i >= 0) timetable[s.weekday][i] = s.subject;
  }

  const holidays = new Map(
    (db.prepare("SELECT date, label FROM holidays ORDER BY date").all() as { date: string; label: string }[]).map((h) => [h.date, h.label]),
  );
  const marked = new Map(
    (
      db.prepare("SELECT date, period, subject_id AS subject, mark FROM my_attendance WHERE student_idx = ?").all(idx) as {
        date: string;
        period: number;
        subject: string;
        mark: Mark | "C";
      }[]
    )
      .filter((m) => subjectIndex.has(m.subject))
      .map((m) => [`${m.date}-P${m.period}`, m]),
  );

  // Class hours: every marked hour, plus the timetable's hours that are still to come.
  // Past hours nobody marked are left out, so they don't count either way.
  const today = iso(now);
  const nowMin = minutesNow(now);
  const endOf = new Map(periods.map((p) => [p.no, toMinutes(p.end)]));
  const semStart = fromIso(semester.start);
  const sessions: Session[] = [];
  const selfMarks = new Map<string, Mark>();
  const seen = new Set<string>();
  const push = (id: string, date: string, period: number, subject: string, state: Session["state"], mark?: Mark) => {
    const d = fromIso(date);
    sessions.push({ id, date, weekday: d.getDay(), week: Math.floor(daysBetween(semStart, d) / 7), period, subject, state, present: mark && mark !== "A" ? 1 : 0 });
    if (mark) selfMarks.set(id, mark);
    seen.add(id);
  };
  for (const [id, m] of marked) {
    if (m.mark === "C") push(id, m.date, m.period, m.subject, "cancelled");
    else push(id, m.date, m.period, m.subject, "held", m.mark);
  }
  for (let d = fromIso(today > semester.start ? today : semester.start); iso(d) <= semester.end; d = addDays(d, 1)) {
    const date = iso(d);
    if (holidays.has(date)) continue;
    const row = timetable[d.getDay()];
    if (!row) continue;
    row.forEach((sid, i) => {
      if (!sid) return;
      const no = periods[i].no;
      const id = `${date}-P${no}`;
      if (seen.has(id)) return;
      if (date === today && (endOf.get(no) ?? 0) <= nowMin) return; // already over, unmarked
      push(id, date, no, sid, "upcoming");
    });
  }
  sessions.sort((a, b) => (a.date === b.date ? a.period - b.period : a.date < b.date ? -1 : 1));

  const held = subjects.map((s, si) => rows[si].baseHeld + sessions.filter((x) => x.subject === s.id && x.state === "held").length);
  const attended = [
    subjects.map((s, si) => rows[si].baseAttended + sessions.filter((x) => x.subject === s.id && x.state === "held" && selfMarks.get(x.id) !== "A").length),
  ];
  const st = db.prepare("SELECT idx, roll, name FROM students WHERE idx = ?").get(idx) as { idx: number; roll: string; name: string };
  const components = { theory: [] as Component[], lab: [] as Component[] };
  for (const c of db.prepare("SELECT type, key, label, max FROM components ORDER BY type, ord").all() as unknown as (Component & { type: "theory" | "lab" })[]) {
    components[c.type].push({ key: c.key, label: c.label, max: c.max });
  }
  // Marks the student entered; attendance marks follow their attendance.
  const marks = [subjects.map(() => new Map<string, number>())];
  for (const r of db.prepare("SELECT subject_id AS s, component AS c, value AS v FROM my_scores WHERE student_idx = ?").all(idx) as { s: string; c: string; v: number }[]) {
    const si = subjectIndex.get(r.s);
    if (si !== undefined) marks[0][si].set(r.c, r.v);
  }
  const internal = [
    subjects.map((s, si) => {
      const comps = components[s.type];
      if (comps.some((c) => c.key === "att")) marks[0][si].set("att", attendanceMarks(pct(attended[0][si], held[si])));
      return comps.reduce((a, c) => a + (marks[0][si].get(c.key) ?? 0), 0);
    }),
  ];

  const b: Base = {
    version: -1,
    semester,
    periods,
    faculty,
    facultyById: new Map(faculty.map((f) => [f.id, f])),
    subjects,
    subjectById: new Map(subjects.map((s) => [s.id, s])),
    subjectIndex,
    timetable,
    holidays,
    sessions,
    sessionById: new Map(sessions.map((s) => [s.id, s])),
    students: [st],
    studentPos: new Map([[idx, 0]]),
    held,
    attended,
    marks,
    internal,
    components,
    internalMax: getMeta<number>(db, "internalMax") ?? 50,
    endSemMax: getMeta<number>(db, "endSemMax") ?? 50,
    grades: getMeta<Grade[]>(db, "grades") ?? [],
  };
  return { b, self: { idx, pos: 0, marks: selfMarks } };
}

/** The student's whole snapshot, built only from their own subjects. */
export function personalSnapshot(db: DB, idx: number, target: number, meta: Record<string, unknown>, now = new Date()) {
  const { b, self } = personalBase(db, idx, now);
  const todayIso = iso(now);
  const summary = selfSummary(b, self, target);
  const total = selfTotal(summary, target);
  const past = pastSemesters(db, idx);
  const cgpa = (() => {
    const credits = past.reduce((a, s) => a + s.credits, 0);
    return credits ? +(past.reduce((a, s) => a + s.sgpa * s.credits, 0) / credits).toFixed(2) : 0;
  })();
  return {
    meta,
    config: {
      semester: b.semester,
      student: studentProfile(db, idx),
      periods: b.periods,
      faculty: b.faculty,
      subjects: b.subjects,
      timetable: b.timetable,
      holidays: [...b.holidays].map(([date, label]) => ({ date, label })),
      classSize: 1,
      pastSemesters: past,
      components: b.components,
      internalMax: b.internalMax,
      endSemMax: b.endSemMax,
      grades: b.grades,
    },
    students: b.students.map((s) => ({ ...s, base: 1, ability: 0 })),
    sessions: b.sessions,
    holidayByDate: Object.fromEntries(b.holidays),
    currentWeek: currentWeek(b, now),
    classAvgAttendance: pct(total.attended, total.held),
    facultySummary: [],
    classRows: {},
    personal: true,
    self: {
      idx,
      marks: Object.fromEntries(self.marks),
      summary,
      total,
      weeklyTrend: selfWeeklyTrend(b, self, now),
      patterns: Object.fromEntries([["ALL", selfPatterns(b, self)], ...b.subjects.map((s) => [s.id, selfPatterns(b, self, s.id)])]),
      days: selfDays(b, self),
      today: { date: todayIso, slots: scheduleFor(b, self, todayIso) },
      nextTeachingDay: nextTeachingDay(b, self, now),
      ...(() => {
        const ms = selfMarksSummary(b, self);
        return { marksSummary: ms, overallRank: 1, projectedSgpa: ms.length ? projectedSgpa(ms) : 0 };
      })(),
      cgpa: { current: cgpa, projected: cgpa },
    },
  };
}

/** One day's hours from the student's timetable, with what they marked. */
export function myDay(db: DB, idx: number, date: string) {
  const periods = db.prepare('SELECT no, start, "end" AS "end" FROM periods ORDER BY no').all() as { no: number; start: string; end: string }[];
  const subjects = new Map(mySubjects(db, idx).map((s) => [s.id, s]));
  const wd = fromIso(date).getDay();
  const slots = new Map(myTimetable(db, idx).filter((s) => s.weekday === wd).map((s) => [s.period, s.subject]));
  const marks = new Map(
    (db.prepare("SELECT period, subject_id AS subject, mark FROM my_attendance WHERE student_idx = ? AND date = ?").all(idx, date) as {
      period: number;
      subject: string;
      mark: string;
    }[]).map((m) => [m.period, m]),
  );
  const holiday = (db.prepare("SELECT label FROM holidays WHERE date = ?").get(date) as { label: string } | undefined)?.label ?? null;
  return {
    date,
    weekday: wd,
    holiday,
    hours: periods
      .map((p) => {
        const m = marks.get(p.no);
        const sid = m?.subject ?? slots.get(p.no) ?? null;
        const s = sid ? subjects.get(sid) : undefined;
        return { period: p, subject: s ? { id: s.id, short: s.short, name: s.name, color: s.color } : null, mark: m?.mark ?? null };
      })
      .filter((h) => h.subject),
  };
}
