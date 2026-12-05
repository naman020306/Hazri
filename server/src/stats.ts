/**
 * Read model: turns the database into exactly the shapes the frontend's
 * src/data/generate.ts selectors return (SELF_SUMMARY, selfWeeklyTrend,
 * FACULTY_SUMMARY, classRows, scheduleFor, ...), plus margin, marks and
 * leave-planner extras.
 *
 * The section-wide part (sessions, attendance matrix, marks) is cached on
 * the data version, so most requests cost a few Map lookups.
 */
import type { DB } from "./db.ts";
import { dataVersion, getMeta } from "./db.ts";
import { addDays, daysBetween, fromIso, iso } from "./lib/dates.ts";
import { attendanceMarks, margin, pct, round1 } from "./lib/attendance.ts";

// ------------------------------------------------------------------ public shapes

export type Mark = "P" | "A" | "OD";
export type SessionState = "held" | "cancelled" | "upcoming";

export interface Period {
  no: number;
  start: string;
  end: string;
}

export interface Faculty {
  id: string;
  name: string;
  initials: string;
  designation: string;
  experience: number;
  /** observed: this faculty's class attendance minus the section average, as a fraction */
  engagement: number;
  /** observed: share of their held+cancelled class hours that were cancelled */
  cancelRate: number;
  rating: number;
  feedbackCount: number;
  color: string;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  short: string;
  type: "theory" | "lab";
  credits: number;
  facultyId: string;
  color: string;
  room: string;
  /** observed: subject's class-average internal % minus the overall average, as a fraction */
  difficulty: number;
}

export interface Session {
  id: string;
  date: string;
  weekday: number;
  week: number;
  period: number;
  subject: string;
  state: SessionState;
  present: number;
}

export interface Component {
  key: string;
  label: string;
  max: number;
}

export interface Semester {
  label: string;
  start: string;
  end: string;
  endSemStart: string;
  totalWeeks: number;
  targetDefault: number;
}

export interface Grade {
  grade: string;
  min: number;
  point: number;
}

// ------------------------------------------------------------------ section-wide cache

export interface Base {
  version: number;
  semester: Semester;
  periods: Period[];
  faculty: Faculty[];
  facultyById: Map<string, Faculty>;
  subjects: Subject[];
  subjectById: Map<string, Subject>;
  subjectIndex: Map<string, number>;
  timetable: Record<number, (string | null)[]>;
  holidays: Map<string, string>;
  sessions: Session[];
  sessionById: Map<string, Session>;
  students: { idx: number; roll: string; name: string }[];
  studentPos: Map<number, number>;
  /** [subjectIndex] -> held class hours */
  held: number[];
  /** [studentPos][subjectIndex] -> attended (P or OD) */
  attended: number[][];
  /** [studentPos][subjectIndex] -> component key -> marks (graded components only, plus derived "att") */
  marks: Map<string, number>[][];
  /** [studentPos][subjectIndex] -> internal total */
  internal: number[][];
  components: { theory: Component[]; lab: Component[] };
  internalMax: number;
  endSemMax: number;
  grades: Grade[];
}

let cache: Base | null = null;

export function invalidate(): void {
  cache = null;
}

export function base(db: DB): Base {
  const v = dataVersion();
  if (cache && cache.version === v) return cache;

  const semester = getMeta<Semester>(db, "semester");
  if (!semester) throw new Error("Database is not seeded");

  const periods = db.prepare('SELECT no, start, "end" AS "end" FROM periods ORDER BY no').all() as unknown as Period[];

  const subjectRows = db
    .prepare("SELECT id, code, name, short, type, credits, faculty_id AS facultyId, color, room FROM subjects ORDER BY ord")
    .all() as unknown as Omit<Subject, "difficulty">[];
  const subjectIndex = new Map(subjectRows.map((s, i) => [s.id, i]));

  const students = db.prepare("SELECT idx, roll, name FROM students ORDER BY idx").all() as unknown as Base["students"];
  const studentPos = new Map(students.map((s, i) => [s.idx, i]));

  const sessions = (
    db
      .prepare(
        `SELECT s.id, s.date, s.weekday, s.week, s.period, s.subject_id AS subject, s.state,
                COALESCE(SUM(CASE WHEN a.mark <> 'A' THEN 1 ELSE 0 END), 0) AS present
         FROM sessions s LEFT JOIN attendance a ON a.session_id = s.id
         GROUP BY s.id ORDER BY s.date, s.period`,
      )
      .all() as unknown as Session[]
  ).map((s) => ({ ...s, present: Number(s.present) }));
  const sessionById = new Map(sessions.map((s) => [s.id, s]));

  const held = subjectRows.map(() => 0);
  for (const s of sessions) if (s.state === "held") held[subjectIndex.get(s.subject)!]++;

  const attended = students.map(() => subjectRows.map(() => 0));
  for (const r of db
    .prepare(
      `SELECT a.student_idx AS idx, s.subject_id AS subject, COUNT(*) AS n
       FROM attendance a JOIN sessions s ON s.id = a.session_id
       WHERE s.state = 'held' AND a.mark <> 'A'
       GROUP BY a.student_idx, s.subject_id`,
    )
    .all() as { idx: number; subject: string; n: number }[]) {
    const p = studentPos.get(r.idx);
    const si = subjectIndex.get(r.subject);
    if (p !== undefined && si !== undefined) attended[p][si] = Number(r.n);
  }

  const components = { theory: [] as Component[], lab: [] as Component[] };
  for (const c of db.prepare("SELECT type, key, label, max FROM components ORDER BY type, ord").all() as unknown as (Component & {
    type: "theory" | "lab";
  })[]) {
    components[c.type].push({ key: c.key, label: c.label, max: c.max });
  }

  const marks = students.map(() => subjectRows.map(() => new Map<string, number>()));
  for (const r of db.prepare("SELECT student_idx AS idx, subject_id AS subject, component, value FROM marks").all() as {
    idx: number;
    subject: string;
    component: string;
    value: number;
  }[]) {
    const p = studentPos.get(r.idx);
    const si = subjectIndex.get(r.subject);
    if (p !== undefined && si !== undefined) marks[p][si].set(r.component, r.value);
  }
  const internal = students.map((_, p) =>
    subjectRows.map((s, si) => {
      const comps = components[s.type];
      if (comps.some((c) => c.key === "att")) marks[p][si].set("att", attendanceMarks(pct(attended[p][si], held[si])));
      let sum = 0;
      for (const c of comps) sum += marks[p][si].get(c.key) ?? 0;
      return sum;
    }),
  );

  const internalMax = getMeta<number>(db, "internalMax") ?? 50;
  const endSemMax = getMeta<number>(db, "endSemMax") ?? 50;
  const grades = getMeta<Grade[]>(db, "grades") ?? [];

  // Observed metrics that stand in for the mock's simulation knobs.
  const classSize = students.length;
  const totalHeld = held.reduce((a, b) => a + b, 0);
  const totalAttended = attended.reduce((acc, row) => acc + row.reduce((a, b) => a + b, 0), 0);
  const sectionAvg = pct(totalAttended, totalHeld * classSize) / 100;
  const subjectInternalFrac = subjectRows.map((_, si) => {
    const sum = internal.reduce((acc, row) => acc + row[si], 0);
    return classSize ? sum / classSize / internalMax : 0;
  });
  const overallInternalFrac = subjectInternalFrac.length
    ? subjectInternalFrac.reduce((a, b) => a + b, 0) / subjectInternalFrac.length
    : 0;
  const subjects: Subject[] = subjectRows.map((s, si) => ({
    ...s,
    difficulty: +(subjectInternalFrac[si] - overallInternalFrac).toFixed(3),
  }));

  const feedback = new Map(
    (
      db.prepare("SELECT faculty_id AS id, COUNT(*) AS n, SUM(rating) AS total FROM feedback GROUP BY faculty_id").all() as {
        id: string;
        n: number;
        total: number;
      }[]
    ).map((r) => [r.id, r]),
  );
  const faculty: Faculty[] = (
    db
      .prepare(
        "SELECT id, name, initials, designation, experience, color, rating_base AS ratingBase, feedback_base AS feedbackBase FROM faculty ORDER BY ord",
      )
      .all() as unknown as (Omit<Faculty, "engagement" | "cancelRate" | "rating" | "feedbackCount"> & {
      ratingBase: number;
      feedbackBase: number;
    })[]
  ).map(({ ratingBase, feedbackBase, ...f }) => {
    const ids = subjects.filter((s) => s.facultyId === f.id).map((s) => s.id);
    let h = 0;
    let c = 0;
    let present = 0;
    for (const s of sessions) {
      if (!ids.includes(s.subject)) continue;
      if (s.state === "held") {
        h++;
        present += s.present;
      } else if (s.state === "cancelled") c++;
    }
    const fb = feedback.get(f.id);
    const count = feedbackBase + Number(fb?.n ?? 0);
    const rating = count ? (ratingBase * feedbackBase + Number(fb?.total ?? 0)) / count : 0;
    return {
      ...f,
      engagement: h ? +(present / (h * classSize) - sectionAvg).toFixed(3) : 0,
      cancelRate: h + c ? +(c / (h + c)).toFixed(3) : 0,
      rating: round1(rating),
      feedbackCount: count,
    };
  });

  const timetable: Record<number, (string | null)[]> = {};
  const slots = db.prepare("SELECT weekday, period, subject_id AS subject FROM timetable").all() as {
    weekday: number;
    period: number;
    subject: string;
  }[];
  const maxDay = Math.max(5, ...slots.map((s) => s.weekday));
  for (let wd = 1; wd <= maxDay; wd++) timetable[wd] = periods.map(() => null);
  for (const s of slots) {
    const i = periods.findIndex((p) => p.no === s.period);
    if (i >= 0) timetable[s.weekday][i] = s.subject;
  }

  const holidays = new Map(
    (db.prepare("SELECT date, label FROM holidays ORDER BY date").all() as { date: string; label: string }[]).map((h) => [h.date, h.label]),
  );

  cache = {
    version: v,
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
    sessionById,
    students,
    studentPos,
    held,
    attended,
    marks,
    internal,
    components,
    internalMax,
    endSemMax,
    grades,
  };
  return cache;
}

// ------------------------------------------------------------------ the logged-in student

export interface Self {
  idx: number;
  pos: number;
  marks: Map<string, Mark>;
}

export function selfOf(db: DB, b: Base, idx: number): Self {
  const pos = b.studentPos.get(idx);
  if (pos === undefined) throw new Error(`Unknown student ${idx}`);
  const marks = new Map(
    (db.prepare("SELECT session_id AS id, mark FROM attendance WHERE student_idx = ?").all(idx) as { id: string; mark: Mark }[]).map(
      (r) => [r.id, r.mark],
    ),
  );
  return { idx, pos, marks };
}

export function studentProfile(db: DB, idx: number) {
  const row = db.prepare("SELECT idx, roll, name, program, section, semester FROM students WHERE idx = ?").get(idx) as
    | { idx: number; roll: string; name: string; program: string; section: string; semester: number }
    | undefined;
  if (!row) return null;
  const parts = row.name.trim().split(/\s+/);
  return {
    name: row.name,
    firstName: parts[0],
    roll: row.roll,
    program: row.program,
    section: row.section,
    semester: row.semester,
    initials: (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase(),
  };
}

export function pastSemesters(db: DB, idx: number) {
  return db.prepare("SELECT sem, sgpa, credits FROM past_semesters WHERE student_idx = ? ORDER BY ord").all(idx) as {
    sem: string;
    sgpa: number;
    credits: number;
  }[];
}

export function currentWeek(b: Base, today: Date = new Date()): number {
  return Math.floor(daysBetween(fromIso(b.semester.start), today) / 7);
}

export function selfSummary(b: Base, self: Self, target: number) {
  return b.subjects.map((subject, si) => {
    let od = 0;
    let cancelled = 0;
    let remaining = 0;
    for (const s of b.sessions) {
      if (s.subject !== subject.id) continue;
      if (self.marks.get(s.id) === "OD") od++;
      if (s.state === "cancelled") cancelled++;
      else if (s.state === "upcoming") remaining++;
    }
    const attended = b.attended[self.pos][si];
    const held = b.held[si];
    return {
      subject,
      faculty: b.facultyById.get(subject.facultyId)!,
      attended,
      held,
      absent: held - attended,
      od,
      cancelled,
      remaining,
      percent: pct(attended, held),
      margin: margin(attended, held, remaining, target),
    };
  });
}

export function selfTotal(summary: ReturnType<typeof selfSummary>, target: number) {
  const t = summary.reduce(
    (acc, s) => ({
      attended: acc.attended + s.attended,
      held: acc.held + s.held,
      remaining: acc.remaining + s.remaining,
      od: acc.od + s.od,
    }),
    { attended: 0, held: 0, remaining: 0, od: 0 },
  );
  return { ...t, percent: pct(t.attended, t.held), margin: margin(t.attended, t.held, t.remaining, target) };
}

export function classAvgAttendance(b: Base): number {
  const totalHeld = b.held.reduce((a, c) => a + c, 0);
  const totalAttended = b.attended.reduce((acc, row) => acc + row.reduce((a, c) => a + c, 0), 0);
  return pct(totalAttended, totalHeld * b.students.length);
}

export function selfWeeklyTrend(b: Base, self: Self, today: Date = new Date()) {
  const out: { week: string; cumulative: number; weekly: number | null }[] = [];
  const cw = currentWeek(b, today);
  const byWeek = new Map<number, { a: number; h: number }>();
  for (const s of b.sessions) {
    if (s.state !== "held") continue;
    const w = byWeek.get(s.week) ?? { a: 0, h: 0 };
    w.h++;
    if (self.marks.get(s.id) !== "A") w.a++;
    byWeek.set(s.week, w);
  }
  let cumA = 0;
  let cumH = 0;
  for (let w = 0; w <= cw; w++) {
    const { a, h } = byWeek.get(w) ?? { a: 0, h: 0 };
    cumA += a;
    cumH += h;
    if (cumH === 0) continue;
    out.push({ week: `W${w + 1}`, cumulative: round1(pct(cumA, cumH)), weekly: h ? round1(pct(a, h)) : null });
  }
  return out;
}

const DAY_KEYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function selfPatterns(b: Base, self: Self, subjectId: string = "ALL") {
  const byPeriod = b.periods.map((p) => ({ key: `H${p.no}`, period: p.no, label: p.start, attended: 0, held: 0, percent: 0 }));
  const dayCount = Math.max(5, ...Object.keys(b.timetable).map(Number));
  const byDay = Array.from({ length: dayCount }, (_, i) => ({ key: DAY_KEYS[i], weekday: i + 1, attended: 0, held: 0, percent: 0 }));
  for (const s of b.sessions) {
    if (s.state !== "held") continue;
    if (subjectId !== "ALL" && s.subject !== subjectId) continue;
    const present = self.marks.get(s.id) !== "A";
    const p = byPeriod.find((r) => r.period === s.period);
    const d = byDay[s.weekday - 1];
    if (p) p.held++;
    if (d) d.held++;
    if (present) {
      if (p) p.attended++;
      if (d) d.attended++;
    }
  }
  for (const r of [...byPeriod, ...byDay]) r.percent = r.held ? round1(pct(r.attended, r.held)) : 0;
  return { byPeriod, byDay };
}

export function selfDays(b: Base, self: Self) {
  const days = new Map<string, { date: string; attended: number; held: number; total: number }>();
  for (const s of b.sessions) {
    const d = days.get(s.date) ?? { date: s.date, attended: 0, held: 0, total: 0 };
    d.total++;
    if (s.state === "held") {
      d.held++;
      if (self.marks.get(s.id) !== "A") d.attended++;
    }
    days.set(s.date, d);
  }
  return [...days.values()];
}

export function selfMarksMap(self: Self): Record<string, Mark> {
  return Object.fromEntries(self.marks);
}

// ------------------------------------------------------------------ marks

export function gradeFor(grades: Grade[], total: number): { grade: string; point: number } {
  for (const g of grades) if (total >= g.min) return { grade: g.grade, point: g.point };
  return { grade: "F", point: 0 };
}

export function selfMarksSummary(b: Base, self: Self) {
  const totalMax = b.internalMax + b.endSemMax;
  return b.subjects.map((subject, si) => {
    const comps = b.components[subject.type];
    const rows = comps.map((c) => {
      const all = b.students.map((_, p) => b.marks[p][si].get(c.key)).filter((v): v is number => v !== undefined);
      const mine = b.marks[self.pos][si].get(c.key);
      return {
        component: c,
        mine: mine ?? 0,
        graded: mine !== undefined,
        avg: all.length ? round1(all.reduce((a, v) => a + v, 0) / all.length) : 0,
        high: all.length ? Math.max(...all) : 0,
      };
    });
    const totals = b.students.map((_, p) => b.internal[p][si]);
    const internal = totals[self.pos];

    // What the end-semester paper has to deliver for each grade.
    const endSemNeeded = b.grades.map((g) => {
      const need = Math.max(0, Math.ceil(((g.min / 100) * totalMax - internal) * 2) / 2);
      return { grade: g.grade, point: g.point, need, possible: need <= b.endSemMax };
    });
    // Projection: the end-sem paper goes as well as the internals did.
    const projectedTotal = round1((internal / b.internalMax) * 100);
    return {
      subject,
      rows,
      internal,
      classAvg: round1(totals.reduce((a, v) => a + v, 0) / totals.length),
      classHigh: Math.max(...totals),
      rank: 1 + totals.filter((t) => t > internal).length,
      endSemNeeded,
      projected: { total: projectedTotal, ...gradeFor(b.grades, projectedTotal) },
    };
  });
}

export function selfOverallRank(b: Base, self: Self): number {
  const totals = b.students.map((_, p) => b.internal[p].reduce((a, v) => a + v, 0));
  return 1 + totals.filter((t) => t > totals[self.pos]).length;
}

export function projectedSgpa(marks: ReturnType<typeof selfMarksSummary>): number {
  let credits = 0;
  let points = 0;
  for (const m of marks) {
    credits += m.subject.credits;
    points += m.subject.credits * m.projected.point;
  }
  return credits ? +(points / credits).toFixed(2) : 0;
}

// ------------------------------------------------------------------ class / faculty analytics

export function classRows(b: Base, subjectId: string, viewer?: { anonymiseExcept: number }) {
  const si = b.subjectIndex.get(subjectId);
  if (si === undefined) return null;
  return b.students.map((st, p) => {
    const hide = viewer && st.idx !== viewer.anonymiseExcept;
    return {
      idx: st.idx,
      roll: hide ? "" : st.roll,
      name: hide ? `Student ${p + 1}` : st.name,
      attended: b.attended[p][si],
      held: b.held[si],
      percent: pct(b.attended[p][si], b.held[si]),
      internal: b.internal[p][si],
    };
  });
}

export function classWeeklyTrend(b: Base, subjectIds: string[], today: Date = new Date()) {
  const out: { week: string; percent: number }[] = [];
  const cw = currentWeek(b, today);
  const n = b.students.length;
  for (let w = 0; w <= cw; w++) {
    let present = 0;
    let held = 0;
    for (const s of b.sessions) {
      if (s.week !== w || s.state !== "held" || !subjectIds.includes(s.subject)) continue;
      present += s.present;
      held++;
    }
    if (held) out.push({ week: `W${w + 1}`, percent: round1(pct(present, held * n)) });
  }
  return out;
}

export function classByPeriod(b: Base, subjectIds: string[]) {
  const n = b.students.length;
  return b.periods
    .map((p) => {
      let present = 0;
      let held = 0;
      for (const s of b.sessions) {
        if (s.period !== p.no || s.state !== "held" || !subjectIds.includes(s.subject)) continue;
        present += s.present;
        held++;
      }
      return { key: `H${p.no}`, label: p.start, percent: held ? round1(pct(present, held * n)) : null, held };
    })
    .filter((r) => r.held > 0);
}

export function facultySummary(b: Base) {
  const n = b.students.length;
  const target = b.semester.targetDefault;
  return b.faculty.map((faculty) => {
    const subjects = b.subjects.filter((s) => s.facultyId === faculty.id);
    const ids = subjects.map((s) => s.id);
    const past = b.sessions.filter((s) => ids.includes(s.subject) && s.state !== "upcoming");
    const held = past.filter((s) => s.state === "held");
    const present = held.reduce((a, s) => a + s.present, 0);

    let internalSum = 0;
    let internalCount = 0;
    const defaulters = new Set<number>();
    let passing = 0;
    for (const s of subjects) {
      for (const r of classRows(b, s.id) ?? []) {
        internalSum += r.internal;
        internalCount++;
        if (r.percent < target) defaulters.add(r.idx);
        if (r.internal >= b.internalMax / 2) passing++;
      }
    }
    return {
      faculty,
      subjects,
      scheduled: past.length,
      held: held.length,
      cancelled: past.length - held.length,
      avgAttendance: pct(present, held.length * n),
      avgInternalPct: internalCount ? (internalSum / internalCount / b.internalMax) * 100 : 0,
      defaulters: defaulters.size,
      passRate: internalCount ? (passing / internalCount) * 100 : 0,
    };
  });
}

/** Pearson correlation. */
export function correlation(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n === 0) return 0;
  const mx = xs.reduce((a, v) => a + v, 0) / n;
  const my = ys.reduce((a, v) => a + v, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  return dx && dy ? num / Math.sqrt(dx * dy) : 0;
}

/** Attendance vs internal marks across the section, for one subject or all. */
export function attendanceVsMarks(b: Base, subjectId: string = "ALL") {
  const ids = subjectId === "ALL" ? b.subjects.map((s) => s.id) : [subjectId];
  const points = b.students.map((_, p) => {
    let a = 0;
    let h = 0;
    let internal = 0;
    for (const id of ids) {
      const si = b.subjectIndex.get(id)!;
      a += b.attended[p][si];
      h += b.held[si];
      internal += b.internal[p][si];
    }
    return { percent: round1(pct(a, h)), internalPct: round1((internal / (ids.length * b.internalMax)) * 100) };
  });
  return {
    r: +correlation(
      points.map((x) => x.percent),
      points.map((x) => x.internalPct),
    ).toFixed(3),
    points,
  };
}

// ------------------------------------------------------------------ schedule

export function scheduleFor(b: Base, self: Self, date: string) {
  const d = fromIso(date);
  const wd = d.getDay();
  const row = b.timetable[wd];
  if (!row || b.holidays.has(date)) return [];
  return b.periods.map((period, i) => {
    const session = b.sessionById.get(`${date}-P${period.no}`) ?? null;
    const sid = session?.subject ?? row[i];
    return {
      period,
      subject: sid ? (b.subjectById.get(sid) ?? null) : null,
      session,
      mark: session ? (self.marks.get(session.id) ?? null) : null,
    };
  });
}

export function nextTeachingDay(b: Base, self: Self, from: Date = new Date()) {
  const start = new Date(from);
  start.setHours(0, 0, 0, 0);
  for (let i = 0; i < 14; i++) {
    const d = addDays(start, i);
    if (scheduleFor(b, self, iso(d)).some((s) => s.subject)) return { date: iso(d), isToday: i === 0 };
  }
  return { date: iso(start), isToday: true };
}

// ------------------------------------------------------------------ leave planner

/**
 * "What happens if I skip these days?" For every subject: how many hours the
 * leave costs, where the percentage lands right after the leave (attending
 * everything before it), and where the semester ends if you attend every
 * other class.
 */
export function planLeave(b: Base, self: Self, dates: string[], target: number) {
  const skip = new Set(dates);
  const firstLeave = [...skip].sort()[0];
  const noClassDates = dates.filter((d) => !b.sessions.some((s) => s.date === d && s.state === "upcoming"));

  const summary = selfSummary(b, self, target);
  const subjects = summary.map((row) => {
    let missed = 0;
    let before = 0;
    for (const s of b.sessions) {
      if (s.subject !== row.subject.id || s.state !== "upcoming") continue;
      if (skip.has(s.date)) missed++;
      else if (firstLeave && s.date < firstLeave) before++;
    }
    const aAfter = row.attended + before;
    const hAfter = row.held + before + missed;
    const aEnd = row.attended + row.remaining - missed;
    const hEnd = row.held + row.remaining;
    return {
      subject: { id: row.subject.id, short: row.subject.short, name: row.subject.name, color: row.subject.color },
      missed,
      now: { attended: row.attended, held: row.held, percent: row.percent },
      afterLeave: { attended: aAfter, held: hAfter, percent: pct(aAfter, hAfter), ...margin(aAfter, hAfter, row.remaining - before - missed, target) },
      semesterEnd: { attended: aEnd, held: hEnd, percent: pct(aEnd, hEnd), safe: 100 * aEnd >= target * hEnd },
    };
  });
  const totalMissed = subjects.reduce((a, s) => a + s.missed, 0);
  return {
    dates: [...skip].sort(),
    noClassDates,
    totalMissed,
    target,
    verdict: subjects.every((s) => s.missed === 0 || s.afterLeave.standing !== "short")
      ? ("safe" as const)
      : subjects.some((s) => !s.semesterEnd.safe && s.missed > 0)
        ? ("unsafe" as const)
        : ("recoverable" as const),
    subjects,
  };
}
