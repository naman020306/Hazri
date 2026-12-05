/**
 * Demo section used to seed an empty database. It is a port of the
 * frontend's src/data/config.ts and the simulation knobs in
 * src/data/generate.ts, so a freshly seeded backend serves the same numbers
 * the mock shows. `npm run parity` checks that the two still agree.
 *
 * Fields prefixed `sim` only drive the demo simulation; the API never
 * returns them.
 */
import { addDays, mondayOf, startOfDay } from "../lib/dates.ts";

export type SubjectType = "theory" | "lab";

export interface DemoFaculty {
  id: string;
  name: string;
  initials: string;
  designation: string;
  experience: number;
  rating: number;
  feedbackCount: number;
  color: string;
  simEngagement: number;
  simCancelRate: number;
}

export interface DemoSubject {
  id: string;
  code: string;
  name: string;
  short: string;
  type: SubjectType;
  credits: number;
  facultyId: string;
  color: string;
  room: string;
  simDifficulty: number;
}

export interface Component {
  key: string;
  label: string;
  max: number;
}

/** Semester dates relative to `today`: 16 weeks in, three weeks of teaching left. */
export function demoSemester(today: Date) {
  const thisMonday = mondayOf(startOfDay(today));
  return {
    label: "Semester 5",
    start: addDays(thisMonday, -16 * 7),
    end: addDays(thisMonday, 3 * 7 + 4),
    endSemStart: addDays(thisMonday, 5 * 7),
    totalWeeks: 20,
    targetDefault: 75,
  };
}

export const STUDENT = {
  name: "Naman Sharma",
  roll: "24CSE042",
  program: "B.Tech CSE",
  section: "CSE-A",
  semester: 5,
};

export const PERIODS = [
  { no: 1, start: "09:00", end: "09:50" },
  { no: 2, start: "09:50", end: "10:40" },
  { no: 3, start: "10:50", end: "11:40" },
  { no: 4, start: "11:40", end: "12:30" },
  { no: 5, start: "13:20", end: "14:10" },
  { no: 6, start: "14:10", end: "15:00" },
  { no: 7, start: "15:00", end: "15:50" },
];

export const FACULTY: DemoFaculty[] = [
  { id: "f1", name: "Dr. Meera Iyer", initials: "MI", designation: "Associate Professor", experience: 12, simEngagement: 0.02, simCancelRate: 0.02, rating: 4.4, feedbackCount: 58, color: "#6366f1" },
  { id: "f2", name: "Dr. Arvind Rao", initials: "AR", designation: "Professor", experience: 19, simEngagement: -0.04, simCancelRate: 0.06, rating: 3.6, feedbackCount: 55, color: "#0ea5e9" },
  { id: "f3", name: "Dr. Kavya Menon", initials: "KM", designation: "Assistant Professor", experience: 6, simEngagement: 0.06, simCancelRate: 0.01, rating: 4.7, feedbackCount: 59, color: "#a855f7" },
  { id: "f4", name: "Prof. Sandeep Joshi", initials: "SJ", designation: "Assistant Professor", experience: 8, simEngagement: -0.01, simCancelRate: 0.09, rating: 3.9, feedbackCount: 51, color: "#f59e0b" },
  { id: "f5", name: "Dr. Ritu Malhotra", initials: "RM", designation: "Associate Professor", experience: 14, simEngagement: -0.06, simCancelRate: 0.03, rating: 3.8, feedbackCount: 57, color: "#10b981" },
  { id: "f6", name: "Prof. Harish Nair", initials: "HN", designation: "Assistant Professor", experience: 5, simEngagement: 0.04, simCancelRate: 0.05, rating: 4.2, feedbackCount: 53, color: "#ec4899" },
];

export const SUBJECTS: DemoSubject[] = [
  { id: "CD", code: "CS301", name: "Compiler Design", short: "CD", type: "theory", credits: 4, facultyId: "f1", color: "#6366f1", room: "LH-204", simDifficulty: -0.03 },
  { id: "CN", code: "CS302", name: "Computer Networks", short: "CN", type: "theory", credits: 4, facultyId: "f2", color: "#0ea5e9", room: "LH-204", simDifficulty: -0.01 },
  { id: "AI", code: "CS303", name: "Artificial Intelligence", short: "AI", type: "theory", credits: 3, facultyId: "f3", color: "#a855f7", room: "LH-206", simDifficulty: 0.03 },
  { id: "SE", code: "CS304", name: "Software Engineering", short: "SE", type: "theory", credits: 3, facultyId: "f4", color: "#f59e0b", room: "LH-206", simDifficulty: 0.02 },
  { id: "DAA", code: "CS305", name: "Design & Analysis of Algorithms", short: "DAA", type: "theory", credits: 4, facultyId: "f5", color: "#10b981", room: "LH-204", simDifficulty: -0.06 },
  { id: "PE", code: "HS301", name: "Professional Ethics", short: "PE", type: "theory", credits: 2, facultyId: "f6", color: "#ec4899", room: "LH-110", simDifficulty: 0.06 },
  { id: "CNL", code: "CS302L", name: "Computer Networks Lab", short: "CN Lab", type: "lab", credits: 1, facultyId: "f2", color: "#06b6d4", room: "Lab-3", simDifficulty: 0.05 },
  { id: "AIL", code: "CS303L", name: "AI Lab", short: "AI Lab", type: "lab", credits: 1, facultyId: "f3", color: "#8b5cf6", room: "Lab-5", simDifficulty: 0.07 },
];

/** Weekday (1 = Mon … 5 = Fri) -> subject per period (index 0 = period 1). */
export const TIMETABLE: Record<number, (string | null)[]> = {
  1: ["DAA", "CN", "CD", "SE", "CNL", "CNL", null],
  2: ["CD", "AI", "DAA", "PE", null, "CN", null],
  3: ["CN", "SE", "AI", "DAA", "AIL", "AIL", null],
  4: ["AI", "CD", "CN", null, "SE", null, null],
  5: ["DAA", "PE", "CD", null, null, null, null],
};

/** Holidays as (week index from semester start, weekday). */
export const HOLIDAYS = [
  { week: 3, weekday: 3, label: "Institute holiday" },
  { week: 7, weekday: 1, label: "Festival break" },
  { week: 7, weekday: 2, label: "Festival break" },
  { week: 12, weekday: 5, label: "Tech fest" },
];

/** The logged-in student's own events that shape their record. */
export const STUDENT_EVENTS = {
  sick: { week: 10, weekdays: [1, 2, 3], label: "Medical (fever)" },
  onDuty: { week: 13, weekdays: [4], label: "OD — Hackathon" },
};

export const CLASS_SIZE = 60;

export const PAST_SEMESTERS = [
  { sem: "Sem 1", sgpa: 8.12, credits: 21 },
  { sem: "Sem 2", sgpa: 8.4, credits: 22 },
  { sem: "Sem 3", sgpa: 8.21, credits: 23 },
  { sem: "Sem 4", sgpa: 8.51, credits: 23 },
];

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

export const GRADES = [
  { grade: "O", min: 91, point: 10 },
  { grade: "A+", min: 81, point: 9 },
  { grade: "A", min: 71, point: 8 },
  { grade: "B+", min: 61, point: 7 },
  { grade: "B", min: 56, point: 6 },
  { grade: "C", min: 50, point: 5 },
];

// ------------------------------------------------------------ simulation knobs

export const FIRST_NAMES = [
  "Aarav", "Ishita", "Rohan", "Priya", "Aditya", "Sneha", "Vivek", "Ananya", "Karan", "Pooja",
  "Rahul", "Neha", "Arjun", "Simran", "Yash", "Tanvi", "Harsh", "Riya", "Manish", "Kriti",
  "Siddharth", "Aditi", "Varun", "Nikita", "Abhishek", "Shruti", "Kunal", "Megha", "Dev", "Sakshi",
  "Ayush", "Muskan", "Tushar", "Khushi", "Mohit", "Vanshika",
] as const;

export const LAST_NAMES = [
  "Verma", "Gupta", "Singh", "Yadav", "Agarwal", "Jain", "Mishra", "Chauhan", "Tyagi", "Saxena",
  "Rastogi", "Bansal", "Goel", "Mittal", "Rawat", "Pandey", "Tiwari", "Srivastava", "Kumar", "Bhardwaj",
] as const;

/** The logged-in student's per-subject tendency to attend. */
export const SELF_P: Record<string, number> = {
  CD: 0.9, CN: 0.77, AI: 0.96, SE: 0.88, DAA: 0.83, PE: 0.99, CNL: 0.93, AIL: 0.87,
};

/** Classmates' baseline attendance tendency is drawn from this range. */
export const STUDENT_BASE_RANGE: readonly [number, number] = [0.68, 0.99];

/** Class-wide effect of the hour: 1st hour and last hour are skipped more. */
export const PERIOD_MOD = [-0.1, -0.02, 0, 0, -0.03, -0.02, -0.04];
export const SELF_PERIOD_MOD = [-0.18, 0, 0.01, 0, -0.02, -0.02, 0];

/** Demo sign-in passwords (dev/demo only; override with env). */
export const DEMO_STUDENT_PASSWORD = process.env.DEMO_STUDENT_PASSWORD ?? "student123";
export const DEMO_FACULTY_PASSWORD = process.env.DEMO_FACULTY_PASSWORD ?? "faculty123";
export const DEMO_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "admin123";
