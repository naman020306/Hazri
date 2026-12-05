/**
 * Fills an empty database with the demo section: roster, faculty, subjects,
 * timetable, every class hour of the semester up to `now` (who attended it)
 * and internal marks. Mirrors the frontend's src/data/generate.ts.
 */
import type { DB } from "../db.ts";
import { bumpVersion, getMeta, setMeta, transaction } from "../db.ts";
import { hashPassword } from "../auth.ts";
import { addDays, daysBetween, iso, minutesNow, toMinutes } from "../lib/dates.ts";
import {
  attendProbability,
  blockKey,
  buildStudents,
  simulateComponentMark,
  simulateHeld,
  simulateMark,
  type Mark,
  type SimFaculty,
  type SimSubject,
} from "../sim.ts";
import {
  DEMO_ADMIN_PASSWORD,
  DEMO_FACULTY_PASSWORD,
  DEMO_STUDENT_PASSWORD,
  END_SEM_MAX,
  FACULTY,
  GRADES,
  HOLIDAYS,
  INTERNAL_MAX,
  LAB_COMPONENTS,
  PAST_SEMESTERS,
  PERIODS,
  STUDENT,
  STUDENT_EVENTS,
  SUBJECTS,
  THEORY_COMPONENTS,
  TIMETABLE,
  demoSemester,
} from "./demo-config.ts";

const TABLES_IN_DELETE_ORDER = [
  "my_scores",
  "my_attendance",
  "my_timetable",
  "my_subjects",
  "signups",
  "scan_attempts",
  "scans",
  "devices",
  "live_sessions",
  "feedback",
  "past_semesters",
  "marks",
  "components",
  "attendance",
  "sessions",
  "leaves",
  "holidays",
  "timetable",
  "periods",
  "subjects",
  "faculty",
  "students",
];

/** Make sure at least one admin can sign in (admin / ADMIN_PASSWORD, default admin123). Reseeding keeps admins. */
export function ensureAdmin(db: DB): void {
  const row = db.prepare("SELECT COUNT(*) AS n FROM admins").get() as { n: number };
  if (Number(row.n) === 0) db.prepare("INSERT INTO admins (id, name, password_hash) VALUES (?, ?, ?)").run("admin", "Administrator", hashPassword(DEMO_ADMIN_PASSWORD));
}

export function isSeeded(db: DB): boolean {
  if (getMeta(db, "seededAt")) return true;
  const row = db.prepare("SELECT COUNT(*) AS n FROM students").get() as { n: number };
  return row.n > 0;
}

/**
 * Fresh start for a real deployment: the class, faculty and timetable stay,
 * but every demo student (and anything tied to one) is removed. Real students
 * join through sign-up and an admin's approval.
 */
export function removeDemoStudents(db: DB): number {
  const n = Number((db.prepare("SELECT COUNT(*) AS n FROM students").get() as { n: number }).n);
  db.exec("BEGIN");
  try {
    for (const t of ["scan_attempts", "scans", "devices", "feedback", "past_semesters", "marks", "attendance", "leaves", "my_attendance", "my_scores", "my_timetable", "my_subjects"]) {
      db.exec(`DELETE FROM ${t}`);
    }
    db.exec("DELETE FROM students");
    db.exec("COMMIT");
    bumpVersion();
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return n;
}

export interface SeedResult {
  students: number;
  sessions: number;
  attendanceRows: number;
  semesterStart: string;
  semesterEnd: string;
}

export function seedDemo(db: DB, now: Date = new Date()): SeedResult {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const todayIso = iso(today);
  const nowMin = minutesNow(now);
  const semester = demoSemester(today);

  const students = buildStudents();
  const simSubjects: SimSubject[] = SUBJECTS.map((s) => ({ id: s.id, type: s.type, facultyId: s.facultyId, difficulty: s.simDifficulty }));
  const simFaculty = new Map<string, SimFaculty>(
    FACULTY.map((f) => [f.id, { id: f.id, engagement: f.simEngagement, cancelRate: f.simCancelRate }]),
  );
  const subjectById = new Map(simSubjects.map((s) => [s.id, s]));
  const prob = students.map((st) => simSubjects.map((s) => attendProbability(st, s, simFaculty.get(s.facultyId)!)));
  const subjectIndex = new Map(simSubjects.map((s, i) => [s.id, i]));

  const studentHash = hashPassword(DEMO_STUDENT_PASSWORD);
  const facultyHash = hashPassword(DEMO_FACULTY_PASSWORD);

  let sessionCount = 0;
  let attendanceRows = 0;

  transaction(db, () => {
    for (const t of TABLES_IN_DELETE_ORDER) db.exec(`DELETE FROM ${t}`);
    db.exec("DELETE FROM meta WHERE key <> 'authSecret'");

    const insStudent = db.prepare(
      "INSERT INTO students (idx, roll, name, program, section, semester, password_hash, sim_base, sim_ability) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const st of students) {
      insStudent.run(st.idx, st.roll, st.name, STUDENT.program, STUDENT.section, STUDENT.semester, studentHash, st.base, st.ability);
    }

    const insFaculty = db.prepare(
      `INSERT INTO faculty (id, name, initials, designation, experience, color, rating_base, feedback_base, password_hash, sim_engagement, sim_cancel_rate, ord)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    FACULTY.forEach((f, i) =>
      insFaculty.run(f.id, f.name, f.initials, f.designation, f.experience, f.color, f.rating, f.feedbackCount, facultyHash, f.simEngagement, f.simCancelRate, i),
    );

    const insSubject = db.prepare(
      `INSERT INTO subjects (id, code, name, short, type, credits, faculty_id, color, room, sim_difficulty, ord)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    SUBJECTS.forEach((s, i) =>
      insSubject.run(s.id, s.code, s.name, s.short, s.type, s.credits, s.facultyId, s.color, s.room, s.simDifficulty, i),
    );

    const insPeriod = db.prepare('INSERT INTO periods (no, start, "end") VALUES (?, ?, ?)');
    for (const p of PERIODS) insPeriod.run(p.no, p.start, p.end);

    const insSlot = db.prepare("INSERT INTO timetable (weekday, period, subject_id) VALUES (?, ?, ?)");
    for (const [wd, row] of Object.entries(TIMETABLE)) {
      row.forEach((sid, i) => {
        if (sid) insSlot.run(Number(wd), PERIODS[i].no, sid);
      });
    }

    const insComponent = db.prepare("INSERT INTO components (type, key, label, max, ord) VALUES (?, ?, ?, ?, ?)");
    THEORY_COMPONENTS.forEach((c, i) => insComponent.run("theory", c.key, c.label, c.max, i));
    LAB_COMPONENTS.forEach((c, i) => insComponent.run("lab", c.key, c.label, c.max, i));

    const insPast = db.prepare("INSERT INTO past_semesters (student_idx, sem, sgpa, credits, ord) VALUES (?, ?, ?, ?, ?)");
    PAST_SEMESTERS.forEach((p, i) => insPast.run(0, p.sem, p.sgpa, p.credits, i));

    // Holidays and the demo student's leave days, as real dates.
    const insHoliday = db.prepare("INSERT INTO holidays (date, label) VALUES (?, ?)");
    const insLeave = db.prepare("INSERT INTO leaves (student_idx, date, kind, label) VALUES (?, ?, ?, ?)");
    const holidayByDate = new Map<string, string>();
    const leaveByDate = new Map<string, "medical" | "od">();
    for (let d = new Date(semester.start); d <= semester.end; d = addDays(d, 1)) {
      const wd = d.getDay();
      if (wd < 1 || wd > 5) continue;
      const week = Math.floor(daysBetween(semester.start, d) / 7);
      const date = iso(d);
      const holiday = HOLIDAYS.find((h) => h.week === week && h.weekday === wd);
      if (holiday) {
        holidayByDate.set(date, holiday.label);
        insHoliday.run(date, holiday.label);
        continue;
      }
      if (STUDENT_EVENTS.sick.week === week && STUDENT_EVENTS.sick.weekdays.includes(wd)) {
        leaveByDate.set(date, "medical");
        insLeave.run(0, date, "medical", STUDENT_EVENTS.sick.label);
      }
      if (STUDENT_EVENTS.onDuty.week === week && STUDENT_EVENTS.onDuty.weekdays.includes(wd)) {
        leaveByDate.set(date, "od");
        insLeave.run(0, date, "od", STUDENT_EVENTS.onDuty.label);
      }
    }

    // Every class hour of the semester; past ones get simulated attendance.
    const insSession = db.prepare(
      "INSERT INTO sessions (id, date, weekday, week, period, subject_id, state) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    const insAttendance = db.prepare(
      "INSERT INTO attendance (session_id, student_idx, mark, source, marked_at) VALUES (?, ?, ?, ?, NULL)",
    );
    for (let d = new Date(semester.start); d <= semester.end; d = addDays(d, 1)) {
      const wd = d.getDay();
      if (wd < 1 || wd > 5) continue;
      const date = iso(d);
      if (holidayByDate.has(date)) continue;
      const week = Math.floor(daysBetween(semester.start, d) / 7);
      const leave = leaveByDate.get(date);

      (TIMETABLE[wd] ?? []).forEach((sid, i) => {
        if (!sid) return;
        const period = PERIODS[i];
        const subj = subjectById.get(sid)!;
        const fac = simFaculty.get(subj.facultyId)!;
        const isPast = d < today || (date === todayIso && toMinutes(period.end) <= nowMin);
        const key = blockKey(date, subj, period.no);
        const state = !isPast ? "upcoming" : simulateHeld(key, fac) ? "held" : "cancelled";
        const id = `${date}-P${period.no}`;
        insSession.run(id, date, wd, week, period.no, sid, state);
        sessionCount++;
        if (state !== "held") return;

        const si = subjectIndex.get(sid)!;
        for (const st of students) {
          let mark: Mark;
          let source = "sim";
          if (st.idx === 0 && leave === "medical") {
            mark = "A";
            source = "leave";
          } else if (st.idx === 0 && leave === "od") {
            mark = "OD";
            source = "leave";
          } else {
            mark = simulateMark(st, prob[st.idx][si], subj, period.no, wd, key);
          }
          insAttendance.run(id, st.idx, mark, source);
          attendanceRows++;
        }
      });
    }

    // Internal marks for every component except attendance (derived live).
    const insMark = db.prepare("INSERT INTO marks (student_idx, subject_id, component, value) VALUES (?, ?, ?, ?)");
    for (const st of students) {
      for (const s of simSubjects) {
        const comps = s.type === "lab" ? LAB_COMPONENTS : THEORY_COMPONENTS;
        for (const c of comps) {
          if (c.key === "att") continue;
          insMark.run(st.idx, s.id, c.key, simulateComponentMark(st, s, simFaculty.get(s.facultyId)!, c));
        }
      }
    }

    setMeta(db, "semester", {
      label: semester.label,
      start: iso(semester.start),
      end: iso(semester.end),
      endSemStart: iso(semester.endSemStart),
      totalWeeks: semester.totalWeeks,
      targetDefault: semester.targetDefault,
    });
    setMeta(db, "grades", GRADES);
    setMeta(db, "internalMax", INTERNAL_MAX);
    setMeta(db, "endSemMax", END_SEM_MAX);
    setMeta(db, "selfIdx", 0);
    setMeta(db, "autofill", true);
    setMeta(db, "seededAt", now.toISOString());
  });

  ensureAdmin(db);
  bumpVersion();
  return {
    students: students.length,
    sessions: sessionCount,
    attendanceRows,
    semesterStart: iso(semester.start),
    semesterEnd: iso(semester.end),
  };
}
