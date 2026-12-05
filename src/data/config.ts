/**
 * Static configuration for the demo: subjects, faculty, timetable, periods
 * and the semester calendar. In a real deployment this would come from the
 * college ERP / backend; the frontend only needs these shapes.
 *
 * Semester dates are relative to today so the demo always looks "live":
 * the semester started 16 weeks ago and ends 3 weeks from now.
 */
import { addDays, mondayOf, startOfDay } from "../lib/dates";

export type SubjectId = "CD" | "CN" | "AI" | "SE" | "DAA" | "PE" | "CNL" | "AIL";

export interface Subject {
  id: SubjectId;
  code: string;
  name: string;
  short: string;
  type: "theory" | "lab";
  credits: number;
  facultyId: string;
  color: string;
  room: string;
  /** shifts class-wide marks up/down a little to make subjects feel distinct */
  difficulty: number;
}

export interface Faculty {
  id: string;
  name: string;
  initials: string;
  designation: string;
  experience: number;
  /** effect on how many students turn up (+ more, - fewer) */
  engagement: number;
  /** share of scheduled classes that get cancelled */
  cancelRate: number;
  /** mean student-feedback rating out of 5 */
  rating: number;
  feedbackCount: number;
  color: string;
}

export interface Period {
  no: number;
  start: string;
  end: string;
}

export const NOW = new Date();
export const TODAY = startOfDay(NOW);
const THIS_MONDAY = mondayOf(TODAY);

export const SEMESTER = {
  label: "Semester 5",
  start: addDays(THIS_MONDAY, -16 * 7),
  /** last teaching day: Friday, three weeks after this one */
  end: addDays(THIS_MONDAY, 3 * 7 + 4),
  endSemStart: addDays(THIS_MONDAY, 5 * 7),
  totalWeeks: 20,
  targetDefault: 75,
};

export const STUDENT = {
  name: "Naman Sharma",
  firstName: "Naman",
  roll: "24CSE042",
  program: "B.Tech CSE",
  section: "CSE-A",
  semester: 5,
  initials: "NS",
};

export const PERIODS: Period[] = [
  { no: 1, start: "09:00", end: "09:50" },
  { no: 2, start: "09:50", end: "10:40" },
  { no: 3, start: "10:50", end: "11:40" },
  { no: 4, start: "11:40", end: "12:30" },
  { no: 5, start: "13:20", end: "14:10" },
  { no: 6, start: "14:10", end: "15:00" },
  { no: 7, start: "15:00", end: "15:50" },
];

export const FACULTY: Faculty[] = [
  { id: "f1", name: "Dr. Meera Iyer", initials: "MI", designation: "Associate Professor", experience: 12, engagement: 0.02, cancelRate: 0.02, rating: 4.4, feedbackCount: 58, color: "#6366f1" },
  { id: "f2", name: "Dr. Arvind Rao", initials: "AR", designation: "Professor", experience: 19, engagement: -0.04, cancelRate: 0.06, rating: 3.6, feedbackCount: 55, color: "#0ea5e9" },
  { id: "f3", name: "Dr. Kavya Menon", initials: "KM", designation: "Assistant Professor", experience: 6, engagement: 0.06, cancelRate: 0.01, rating: 4.7, feedbackCount: 59, color: "#a855f7" },
  { id: "f4", name: "Prof. Sandeep Joshi", initials: "SJ", designation: "Assistant Professor", experience: 8, engagement: -0.01, cancelRate: 0.09, rating: 3.9, feedbackCount: 51, color: "#f59e0b" },
  { id: "f5", name: "Dr. Ritu Malhotra", initials: "RM", designation: "Associate Professor", experience: 14, engagement: -0.06, cancelRate: 0.03, rating: 3.8, feedbackCount: 57, color: "#10b981" },
  { id: "f6", name: "Prof. Harish Nair", initials: "HN", designation: "Assistant Professor", experience: 5, engagement: 0.04, cancelRate: 0.05, rating: 4.2, feedbackCount: 53, color: "#ec4899" },
];

export const SUBJECTS: Subject[] = [
  { id: "CD", code: "CS301", name: "Compiler Design", short: "CD", type: "theory", credits: 4, facultyId: "f1", color: "#6366f1", room: "LH-204", difficulty: -0.03 },
  { id: "CN", code: "CS302", name: "Computer Networks", short: "CN", type: "theory", credits: 4, facultyId: "f2", color: "#0ea5e9", room: "LH-204", difficulty: -0.01 },
  { id: "AI", code: "CS303", name: "Artificial Intelligence", short: "AI", type: "theory", credits: 3, facultyId: "f3", color: "#a855f7", room: "LH-206", difficulty: 0.03 },
  { id: "SE", code: "CS304", name: "Software Engineering", short: "SE", type: "theory", credits: 3, facultyId: "f4", color: "#f59e0b", room: "LH-206", difficulty: 0.02 },
  { id: "DAA", code: "CS305", name: "Design & Analysis of Algorithms", short: "DAA", type: "theory", credits: 4, facultyId: "f5", color: "#10b981", room: "LH-204", difficulty: -0.06 },
  { id: "PE", code: "HS301", name: "Professional Ethics", short: "PE", type: "theory", credits: 2, facultyId: "f6", color: "#ec4899", room: "LH-110", difficulty: 0.06 },
  { id: "CNL", code: "CS302L", name: "Computer Networks Lab", short: "CN Lab", type: "lab", credits: 1, facultyId: "f2", color: "#06b6d4", room: "Lab-3", difficulty: 0.05 },
  { id: "AIL", code: "CS303L", name: "AI Lab", short: "AI Lab", type: "lab", credits: 1, facultyId: "f3", color: "#8b5cf6", room: "Lab-5", difficulty: 0.07 },
];

export const SUBJECT_BY_ID = Object.fromEntries(SUBJECTS.map((s) => [s.id, s])) as Record<SubjectId, Subject>;
export const FACULTY_BY_ID = Object.fromEntries(FACULTY.map((f) => [f.id, f])) as Record<string, Faculty>;

/** Weekday (1 = Mon … 5 = Fri) -> subject per period (index 0 = period 1). */
export const TIMETABLE: Record<number, (SubjectId | null)[]> = {
  1: ["DAA", "CN", "CD", "SE", "CNL", "CNL", null],
  2: ["CD", "AI", "DAA", "PE", null, "CN", null],
  3: ["CN", "SE", "AI", "DAA", "AIL", "AIL", null],
  4: ["AI", "CD", "CN", null, "SE", null, null],
  5: ["DAA", "PE", "CD", null, null, null, null],
};

/** Holidays, as (week index from semester start, weekday). */
export const HOLIDAYS: { week: number; weekday: number; label: string }[] = [
  { week: 3, weekday: 3, label: "Institute holiday" },
  { week: 7, weekday: 1, label: "Festival break" },
  { week: 7, weekday: 2, label: "Festival break" },
  { week: 12, weekday: 5, label: "Tech fest" },
];

/** Naman's own events that shape his record. */
export const STUDENT_EVENTS = {
  /** week 10, Mon–Wed: down with fever */
  sick: { week: 10, weekdays: [1, 2, 3], label: "Medical (fever)" },
  /** week 13, Thu: on duty for a hackathon */
  onDuty: { week: 13, weekdays: [4], label: "OD — Hackathon" },
};

export const CLASS_SIZE = 60;

/** Past semesters for the SGPA trend (CGPA works out to 8.31). */
export const PAST_SEMESTERS = [
  { sem: "Sem 1", sgpa: 8.12, credits: 21 },
  { sem: "Sem 2", sgpa: 8.4, credits: 22 },
  { sem: "Sem 3", sgpa: 8.21, credits: 23 },
  { sem: "Sem 4", sgpa: 8.51, credits: 23 },
];
