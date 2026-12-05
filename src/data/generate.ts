/**
 * Builds a deterministic, realistic data set for one section (60 students):
 * every scheduled class (session) of the semester, who attended it, and
 * internal-assessment marks. Student #0 is the logged-in student.
 *
 * Everything is computed once at module load. Swap this file for API calls
 * when a backend exists — the pages only consume the exported selectors.
 */
import {
  CLASS_SIZE,
  FACULTY,
  FACULTY_BY_ID,
  HOLIDAYS,
  NOW,
  PERIODS,
  SEMESTER,
  STUDENT,
  STUDENT_EVENTS,
  SUBJECTS,
  SUBJECT_BY_ID,
  TIMETABLE,
  TODAY,
  type Faculty,
  type Subject,
  type SubjectId,
} from "./config";
import { clamp, pick, rand, randRange } from "../lib/random";
import { addDays, daysBetween, iso, toMinutes } from "../lib/dates";
import { attendanceMarks, pct } from "../lib/attendance";

export type Mark = "P" | "A" | "OD";
export type SessionState = "held" | "cancelled" | "upcoming";

export interface Session {
  id: string;
  date: string;
  weekday: number;
  week: number;
  period: number;
  subject: SubjectId;
  state: SessionState;
  /** students present (held sessions only) */
  present: number;
}

export interface Student {
  idx: number;
  roll: string;
  name: string;
  base: number;
  ability: number;
}

const FIRST = [
  "Aarav", "Ishita", "Rohan", "Priya", "Aditya", "Sneha", "Vivek", "Ananya", "Karan", "Pooja",
  "Rahul", "Neha", "Arjun", "Simran", "Yash", "Tanvi", "Harsh", "Riya", "Manish", "Kriti",
  "Siddharth", "Aditi", "Varun", "Nikita", "Abhishek", "Shruti", "Kunal", "Megha", "Dev", "Sakshi",
  "Ayush", "Muskan", "Tushar", "Khushi", "Mohit", "Vanshika",
] as const;
const LAST = [
  "Verma", "Gupta", "Singh", "Yadav", "Agarwal", "Jain", "Mishra", "Chauhan", "Tyagi", "Saxena",
  "Rastogi", "Bansal", "Goel", "Mittal", "Rawat", "Pandey", "Tiwari", "Srivastava", "Kumar", "Bhardwaj",
] as const;

/** The logged-in student's per-subject tendency to attend. */
const SELF_P: Record<SubjectId, number> = {
  CD: 0.9, CN: 0.77, AI: 0.96, SE: 0.88, DAA: 0.83, PE: 0.99, CNL: 0.93, AIL: 0.87,
};
/** Class-wide effect of the hour: 1st hour and last hour are skipped more. */
const PERIOD_MOD = [-0.1, -0.02, 0, 0, -0.03, -0.02, -0.04];
const SELF_PERIOD_MOD = [-0.18, 0, 0.01, 0, -0.02, -0.02, 0];

// ---------------------------------------------------------------- students

function buildStudents(): Student[] {
  const list: Student[] = [];
  const used = new Set<string>([STUDENT.name]);
  const selfRoll = Number(STUDENT.roll.slice(-3));
  const rolls = Array.from({ length: CLASS_SIZE }, (_, i) => i + 1).filter((n) => n !== selfRoll);

  list.push({ idx: 0, roll: STUDENT.roll, name: STUDENT.name, base: 0.85, ability: 0.85 });
  for (let i = 1; i < CLASS_SIZE; i++) {
    let name = "";
    let tries = 0;
    do {
      name = `${pick(`fn${i}-${tries}`, FIRST)} ${pick(`ln${i}-${tries}`, LAST)}`;
      tries++;
    } while (used.has(name));
    used.add(name);
    const base = randRange(`base${i}`, 0.68, 0.99);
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

export const STUDENTS = buildStudents();

const SUBJECT_INDEX = Object.fromEntries(SUBJECTS.map((s, i) => [s.id, i])) as Record<SubjectId, number>;

function attendProbability(st: Student, s: Subject): number {
  if (st.idx === 0) return SELF_P[s.id];
  const fac = FACULTY_BY_ID[s.facultyId];
  return clamp(st.base + fac.engagement + randRange(`sp${st.idx}${s.id}`, -0.07, 0.07), 0.3, 0.995);
}

const PROB: number[][] = STUDENTS.map((st) => SUBJECTS.map((s) => attendProbability(st, s)));

// ---------------------------------------------------------------- sessions + attendance

export const HOLIDAY_BY_DATE = new Map<string, string>();
export const SESSIONS: Session[] = [];
/** The logged-in student's mark for every held session. */
export const SELF_MARKS = new Map<string, Mark>();
/** [studentIdx][subjectIdx] -> attended (P or OD) */
const ATTENDED: number[][] = STUDENTS.map(() => SUBJECTS.map(() => 0));
/** [subjectIdx] -> held classes (same for the whole section) */
const HELD: number[] = SUBJECTS.map(() => 0);

const todayIso = iso(TODAY);
const nowMinutes = NOW.getHours() * 60 + NOW.getMinutes();

for (let d = new Date(SEMESTER.start); d <= SEMESTER.end; d = addDays(d, 1)) {
  const wd = d.getDay();
  if (wd < 1 || wd > 5) continue;
  const week = Math.floor(daysBetween(SEMESTER.start, d) / 7);
  const date = iso(d);
  const holiday = HOLIDAYS.find((h) => h.week === week && h.weekday === wd);
  if (holiday) {
    HOLIDAY_BY_DATE.set(date, holiday.label);
    continue;
  }

  const isSick = STUDENT_EVENTS.sick.week === week && STUDENT_EVENTS.sick.weekdays.includes(wd);
  const isOD = STUDENT_EVENTS.onDuty.week === week && STUDENT_EVENTS.onDuty.weekdays.includes(wd);

  TIMETABLE[wd].forEach((sid, i) => {
    if (!sid) return;
    const period = PERIODS[i];
    const subj = SUBJECT_BY_ID[sid];
    const si = SUBJECT_INDEX[sid];
    const fac = FACULTY_BY_ID[subj.facultyId];
    const isPast = d < TODAY || (date === todayIso && toMinutes(period.end) <= nowMinutes);
    // Labs are 2-hour blocks: cancel/attend the whole block together.
    const blockKey = subj.type === "lab" ? `${date}${sid}` : `${date}P${period.no}`;
    const state: SessionState = !isPast ? "upcoming" : rand(`c${blockKey}`) < fac.cancelRate ? "cancelled" : "held";

    const session: Session = { id: `${date}-P${period.no}`, date, weekday: wd, week, period: period.no, subject: sid, state, present: 0 };
    SESSIONS.push(session);
    if (state !== "held") return;

    HELD[si]++;
    for (const st of STUDENTS) {
      let mark: Mark;
      if (st.idx === 0 && isSick) mark = "A";
      else if (st.idx === 0 && isOD) mark = "OD";
      else {
        const pMod =
          subj.type === "lab" ? 0 : st.idx === 0 ? SELF_PERIOD_MOD[i] + (wd === 5 ? -0.06 : 0) : PERIOD_MOD[i] + (wd === 5 ? -0.04 : 0);
        mark = rand(`${st.idx}|${blockKey}`) < PROB[st.idx][si] + pMod ? "P" : "A";
      }
      if (mark !== "A") {
        ATTENDED[st.idx][si]++;
        session.present++;
      }
      if (st.idx === 0) SELF_MARKS.set(session.id, mark);
    }
  });
}

export const CURRENT_WEEK = Math.floor(daysBetween(SEMESTER.start, TODAY) / 7);

// ---------------------------------------------------------------- marks

export interface Component {
  key: string;
  label: string;
  max: number;
}

export const THEORY_COMPONENTS: Component[] = [
  { key: "ct1", label: "Cycle Test 1", max: 15 },
  { key: "ct2", label: "Cycle Test 2", max: 15 },
  { key: "asg", label: "Assignment", max: 10 },
  { key: "quiz", label: "Quiz", max: 5 },
  { key: "att", label: "Attendance", max: 5 },
];
export const LAB_COMPONENTS: Component[] = [
  { key: "perf", label: "Lab Performance", max: 20 },
  { key: "rec", label: "Record", max: 10 },
  { key: "model", label: "Model Exam", max: 15 },
  { key: "att", label: "Attendance", max: 5 },
];
export const INTERNAL_MAX = 50;
export const END_SEM_MAX = 50;

export function componentsFor(s: Subject): Component[] {
  return s.type === "lab" ? LAB_COMPONENTS : THEORY_COMPONENTS;
}

/** [studentIdx][subjectIdx] -> component key -> marks */
const MARKS: Record<string, number>[][] = STUDENTS.map((st) =>
  SUBJECTS.map((s, si) => {
    const out: Record<string, number> = {};
    for (const c of componentsFor(s)) {
      if (c.key === "att") {
        out[c.key] = attendanceMarks(pct(ATTENDED[st.idx][si], HELD[si]));
        continue;
      }
      const fac = FACULTY_BY_ID[s.facultyId];
      const v = clamp(st.ability + s.difficulty + fac.engagement * 0.6 + randRange(`m${st.idx}${s.id}${c.key}`, -0.16, 0.1), 0.15, 1);
      out[c.key] = Math.round(v * c.max * 2) / 2;
    }
    return out;
  }),
);

function internalTotal(studentIdx: number, si: number): number {
  return Object.values(MARKS[studentIdx][si]).reduce((a, b) => a + b, 0);
}

export const GRADES = [
  { grade: "O", min: 91, point: 10 },
  { grade: "A+", min: 81, point: 9 },
  { grade: "A", min: 71, point: 8 },
  { grade: "B+", min: 61, point: 7 },
  { grade: "B", min: 56, point: 6 },
  { grade: "C", min: 50, point: 5 },
] as const;

export function gradeFor(total: number): { grade: string; point: number } {
  for (const g of GRADES) if (total >= g.min) return g;
  return { grade: "F", point: 0 };
}

// ---------------------------------------------------------------- selectors: logged-in student

export interface SubjectSummary {
  subject: Subject;
  faculty: Faculty;
  attended: number;
  held: number;
  absent: number;
  od: number;
  cancelled: number;
  remaining: number;
  percent: number;
}

export const SELF_SUMMARY: SubjectSummary[] = SUBJECTS.map((subject, si) => {
  const mine = SESSIONS.filter((s) => s.subject === subject.id);
  let od = 0;
  for (const s of mine) if (SELF_MARKS.get(s.id) === "OD") od++;
  const attended = ATTENDED[0][si];
  const held = HELD[si];
  return {
    subject,
    faculty: FACULTY_BY_ID[subject.facultyId],
    attended,
    held,
    absent: held - attended,
    od,
    cancelled: mine.filter((s) => s.state === "cancelled").length,
    remaining: mine.filter((s) => s.state === "upcoming").length,
    percent: pct(attended, held),
  };
});

export const SELF_TOTAL = SELF_SUMMARY.reduce(
  (acc, s) => ({
    attended: acc.attended + s.attended,
    held: acc.held + s.held,
    remaining: acc.remaining + s.remaining,
    od: acc.od + s.od,
  }),
  { attended: 0, held: 0, remaining: 0, od: 0 },
);

export const CLASS_AVG_ATTENDANCE = (() => {
  const totalHeld = HELD.reduce((a, b) => a + b, 0);
  const totalAttended = ATTENDED.reduce((acc, row) => acc + row.reduce((a, b) => a + b, 0), 0);
  return pct(totalAttended, totalHeld * CLASS_SIZE);
})();

/** Cumulative and week-only attendance for each week so far. */
export function selfWeeklyTrend() {
  const out: { week: string; cumulative: number; weekly: number | null }[] = [];
  let cumA = 0;
  let cumH = 0;
  for (let w = 0; w <= CURRENT_WEEK; w++) {
    let a = 0;
    let h = 0;
    for (const s of SESSIONS) {
      if (s.week !== w || s.state !== "held") continue;
      h++;
      if (SELF_MARKS.get(s.id) !== "A") a++;
    }
    cumA += a;
    cumH += h;
    if (cumH === 0) continue;
    out.push({ week: `W${w + 1}`, cumulative: +pct(cumA, cumH).toFixed(1), weekly: h ? +pct(a, h).toFixed(1) : null });
  }
  return out;
}

/** Attendance split by hour (period) and by weekday for the logged-in student. */
export function selfPatterns(subjectId: SubjectId | "ALL" = "ALL") {
  const byPeriod = PERIODS.map((p) => ({ key: `H${p.no}`, period: p.no, label: p.start, attended: 0, held: 0, percent: 0 }));
  const byDay = [1, 2, 3, 4, 5].map((d) => ({ key: ["Mon", "Tue", "Wed", "Thu", "Fri"][d - 1], weekday: d, attended: 0, held: 0, percent: 0 }));
  for (const s of SESSIONS) {
    if (s.state !== "held") continue;
    if (subjectId !== "ALL" && s.subject !== subjectId) continue;
    const present = SELF_MARKS.get(s.id) !== "A";
    byPeriod[s.period - 1].held++;
    byDay[s.weekday - 1].held++;
    if (present) {
      byPeriod[s.period - 1].attended++;
      byDay[s.weekday - 1].attended++;
    }
  }
  for (const r of [...byPeriod, ...byDay]) r.percent = r.held ? +pct(r.attended, r.held).toFixed(1) : 0;
  return { byPeriod, byDay };
}

/** Per-day attended/held for the semester heatmap. */
export function selfDays() {
  const days = new Map<string, { attended: number; held: number; total: number }>();
  for (const s of SESSIONS) {
    const d = days.get(s.date) ?? { attended: 0, held: 0, total: 0 };
    d.total++;
    if (s.state === "held") {
      d.held++;
      if (SELF_MARKS.get(s.id) !== "A") d.attended++;
    }
    days.set(s.date, d);
  }
  return days;
}

export interface MarkRow {
  component: Component;
  mine: number;
  avg: number;
  high: number;
}

export interface SubjectMarks {
  subject: Subject;
  rows: MarkRow[];
  internal: number;
  classAvg: number;
  classHigh: number;
  rank: number;
}

export const SELF_MARKS_SUMMARY: SubjectMarks[] = SUBJECTS.map((subject, si) => {
  const comps = componentsFor(subject);
  const rows = comps.map((c) => {
    const all = STUDENTS.map((st) => MARKS[st.idx][si][c.key]);
    return {
      component: c,
      mine: MARKS[0][si][c.key],
      avg: +(all.reduce((a, b) => a + b, 0) / all.length).toFixed(1),
      high: Math.max(...all),
    };
  });
  const totals = STUDENTS.map((st) => internalTotal(st.idx, si));
  const internal = totals[0];
  return {
    subject,
    rows,
    internal,
    classAvg: +(totals.reduce((a, b) => a + b, 0) / totals.length).toFixed(1),
    classHigh: Math.max(...totals),
    rank: 1 + totals.filter((t) => t > internal).length,
  };
});

export const SELF_OVERALL_RANK = (() => {
  const totals = STUDENTS.map((st) => SUBJECTS.reduce((acc, _s, si) => acc + internalTotal(st.idx, si), 0));
  return 1 + totals.filter((t) => t > totals[0]).length;
})();

// ---------------------------------------------------------------- selectors: faculty / class

export interface ClassRow {
  idx: number;
  roll: string;
  name: string;
  attended: number;
  held: number;
  percent: number;
  internal: number;
}

export function classRows(subjectId: SubjectId): ClassRow[] {
  const si = SUBJECT_INDEX[subjectId];
  return STUDENTS.map((st) => ({
    idx: st.idx,
    roll: st.roll,
    name: st.name,
    attended: ATTENDED[st.idx][si],
    held: HELD[si],
    percent: pct(ATTENDED[st.idx][si], HELD[si]),
    internal: internalTotal(st.idx, si),
  }));
}

/** Section-wide attendance per week for one subject. */
export function classWeeklyTrend(subjectIds: SubjectId[]) {
  const out: { week: string; percent: number }[] = [];
  for (let w = 0; w <= CURRENT_WEEK; w++) {
    let present = 0;
    let held = 0;
    for (const s of SESSIONS) {
      if (s.week !== w || s.state !== "held" || !subjectIds.includes(s.subject)) continue;
      present += s.present;
      held++;
    }
    if (held) out.push({ week: `W${w + 1}`, percent: +pct(present, held * CLASS_SIZE).toFixed(1) });
  }
  return out;
}

export function classByPeriod(subjectIds: SubjectId[]) {
  return PERIODS.map((p) => {
    let present = 0;
    let held = 0;
    for (const s of SESSIONS) {
      if (s.period !== p.no || s.state !== "held" || !subjectIds.includes(s.subject)) continue;
      present += s.present;
      held++;
    }
    return { key: `H${p.no}`, label: p.start, percent: held ? +pct(present, held * CLASS_SIZE).toFixed(1) : null, held };
  }).filter((r) => r.held > 0);
}

export interface FacultySummary {
  faculty: Faculty;
  subjects: Subject[];
  scheduled: number;
  held: number;
  cancelled: number;
  avgAttendance: number;
  avgInternalPct: number;
  defaulters: number;
  passRate: number;
}

export const FACULTY_SUMMARY: FacultySummary[] = FACULTY.map((faculty) => {
  const subjects = SUBJECTS.filter((s) => s.facultyId === faculty.id);
  const ids = subjects.map((s) => s.id);
  const past = SESSIONS.filter((s) => ids.includes(s.subject) && s.state !== "upcoming");
  const held = past.filter((s) => s.state === "held");
  const present = held.reduce((a, s) => a + s.present, 0);

  let internalSum = 0;
  let internalCount = 0;
  const defaulterSet = new Set<number>();
  let passing = 0;
  for (const s of subjects) {
    for (const r of classRows(s.id)) {
      internalSum += r.internal;
      internalCount++;
      if (r.percent < SEMESTER.targetDefault) defaulterSet.add(r.idx);
      if (r.internal >= 25) passing++;
    }
  }
  return {
    faculty,
    subjects,
    scheduled: past.length,
    held: held.length,
    cancelled: past.length - held.length,
    avgAttendance: pct(present, held.length * CLASS_SIZE),
    avgInternalPct: (internalSum / internalCount / INTERNAL_MAX) * 100,
    defaulters: defaulterSet.size,
    passRate: (passing / internalCount) * 100,
  };
});

/** Pearson correlation, used for the attendance-vs-marks insight. */
export function correlation(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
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

// ---------------------------------------------------------------- schedule helpers

export interface ScheduleSlot {
  period: (typeof PERIODS)[number];
  subject: Subject | null;
  session: Session | null;
  mark: Mark | null;
}

export function scheduleFor(date: Date): ScheduleSlot[] {
  const key = iso(date);
  const wd = date.getDay();
  const row = TIMETABLE[wd];
  if (!row || HOLIDAY_BY_DATE.has(key)) return [];
  return PERIODS.map((period, i) => {
    const sid = row[i];
    const session = SESSIONS.find((s) => s.id === `${key}-P${period.no}`) ?? null;
    return {
      period,
      subject: sid ? SUBJECT_BY_ID[sid] : null,
      session,
      mark: session ? SELF_MARKS.get(session.id) ?? null : null,
    };
  });
}

/** Today if it's a teaching day, otherwise the next one. */
export function nextTeachingDay(from: Date = TODAY): { date: Date; isToday: boolean } {
  for (let i = 0; i < 14; i++) {
    const d = addDays(from, i);
    if (scheduleFor(d).some((s) => s.subject)) return { date: d, isToday: i === 0 };
  }
  return { date: from, isToday: true };
}
