/**
 * The single data-access boundary for the UI: pages and components import
 * data ONLY from this module, never from ./config or ./generate directly.
 *
 * Where the data comes from:
 *  - The Hazri API (server/), when GET /api/snapshot answers: same names and
 *    shapes, but real records (QR scans, faculty marking, marks entry).
 *  - Otherwise the deterministic mock (config.ts + generate.ts), so a static
 *    deploy with no backend (e.g. Vercel) keeps working unchanged.
 *
 * The snapshot is fetched once, with top-level await, before any page module
 * runs. The data names are `let` exports (live bindings): refreshData()
 * reassigns them after a scan or a closed session, and the next render reads
 * the new values. Call useDataVersion() in a component to re-render it when
 * that happens.
 */
import { useSyncExternalStore } from "react";
import * as cfg from "./config";
import * as gen from "./generate";
import { auth, fetchSnapshot, getSession, setSession, type AuthSession, type SignedIn, type Snapshot } from "./api";
import { addDays, fromIso, iso } from "../lib/dates";
import { pct } from "../lib/attendance";

// Types, constants and pure helpers come straight from the mock modules;
// the local exports below take precedence over these for the data names.
export * from "./config";
export * from "./generate";
export type { AuthSession, Margin, Role } from "./api";
export { getSession } from "./api";

type SubjectId = cfg.SubjectId;

// ---------------------------------------------------------------- where the data came from

export let DATA_SOURCE: "api" | "mock" = "mock";
/** Why the mock is in use (no API, VITE_DATA=mock, ...). Empty when on the API. */
export let DATA_NOTE = "";
export let DATA_LOADED_AT = new Date();
/** The API is there but nobody is signed in (or the sign-in expired). */
export let NEEDS_LOGIN = false;

// ---------------------------------------------------------------- data (live bindings)

export let NOW = cfg.NOW;
export let TODAY = cfg.TODAY;
export let SEMESTER = cfg.SEMESTER;
export let STUDENT = cfg.STUDENT;
export let PERIODS = cfg.PERIODS;
export let FACULTY = cfg.FACULTY;
export let FACULTY_BY_ID = cfg.FACULTY_BY_ID;
export let SUBJECTS = cfg.SUBJECTS;
export let SUBJECT_BY_ID = cfg.SUBJECT_BY_ID;
export let TIMETABLE = cfg.TIMETABLE;
export let CLASS_SIZE: number = cfg.CLASS_SIZE;
export let PAST_SEMESTERS = cfg.PAST_SEMESTERS;

export let STUDENTS = gen.STUDENTS;
export let SESSIONS = gen.SESSIONS;
export let SELF_MARKS = gen.SELF_MARKS;
export let HOLIDAY_BY_DATE = gen.HOLIDAY_BY_DATE;
export let CURRENT_WEEK = gen.CURRENT_WEEK;
export let SELF_SUMMARY = gen.SELF_SUMMARY;
export let SELF_TOTAL = gen.SELF_TOTAL;
export let CLASS_AVG_ATTENDANCE = gen.CLASS_AVG_ATTENDANCE;
export let SELF_MARKS_SUMMARY = gen.SELF_MARKS_SUMMARY;
export let SELF_OVERALL_RANK = gen.SELF_OVERALL_RANK;
export let FACULTY_SUMMARY = gen.FACULTY_SUMMARY;
/** The server wants real sign-ins (the live site): demo helpers such as simulated scans are off. */
export let AUTH_ON = false;

let snap: Snapshot | null = null;
let sessionById = new Map<string, gen.Session>();

function apply(s: Snapshot): void {
  const c = s.config;
  snap = s;
  NOW = new Date();
  TODAY = fromIso(s.meta.today);
  AUTH_ON = !!s.meta.authRequired;
  SEMESTER = {
    ...c.semester,
    start: fromIso(c.semester.start),
    end: fromIso(c.semester.end),
    endSemStart: fromIso(c.semester.endSemStart),
  };
  if (c.student) STUDENT = c.student;
  PERIODS = c.periods;
  FACULTY = c.faculty;
  FACULTY_BY_ID = Object.fromEntries(c.faculty.map((f) => [f.id, f]));
  SUBJECTS = c.subjects;
  SUBJECT_BY_ID = Object.fromEntries(c.subjects.map((x) => [x.id, x])) as Record<SubjectId, cfg.Subject>;
  TIMETABLE = Object.fromEntries(Object.entries(c.timetable).map(([day, row]) => [Number(day), row]));
  CLASS_SIZE = c.classSize;
  PAST_SEMESTERS = c.pastSemesters;

  STUDENTS = s.students;
  SESSIONS = s.sessions;
  sessionById = new Map(s.sessions.map((x) => [x.id, x]));
  HOLIDAY_BY_DATE = new Map(Object.entries(s.holidayByDate));
  CURRENT_WEEK = s.currentWeek;
  CLASS_AVG_ATTENDANCE = s.classAvgAttendance;
  FACULTY_SUMMARY = s.facultySummary;
  if (s.self) {
    SELF_MARKS = new Map(Object.entries(s.self.marks));
    SELF_SUMMARY = s.self.summary;
    SELF_TOTAL = s.self.total;
    SELF_MARKS_SUMMARY = s.self.marksSummary;
    SELF_OVERALL_RANK = s.self.overallRank;
  }
  DATA_SOURCE = "api";
  DATA_NOTE = "";
  DATA_LOADED_AT = new Date();
}

// ---------------------------------------------------------------- selectors
// On the API these read the snapshot (or the bindings above); on the mock
// they are exactly the mock's own functions.

export function selfWeeklyTrend() {
  return snap?.self ? snap.self.weeklyTrend : gen.selfWeeklyTrend();
}

export function selfPatterns(subjectId: SubjectId | "ALL" = "ALL") {
  if (!snap?.self) return gen.selfPatterns(subjectId);
  return snap.self.patterns[subjectId] ?? snap.self.patterns.ALL;
}

export function selfDays() {
  if (!snap?.self) return gen.selfDays();
  return new Map(snap.self.days.map(({ date, ...d }) => [date, d]));
}

export function classRows(subjectId: SubjectId): gen.ClassRow[] {
  return snap ? (snap.classRows[subjectId] ?? []) : gen.classRows(subjectId);
}

export function classWeeklyTrend(subjectIds: SubjectId[]) {
  if (!snap) return gen.classWeeklyTrend(subjectIds);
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
  if (!snap) return gen.classByPeriod(subjectIds);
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

export function scheduleFor(date: Date): gen.ScheduleSlot[] {
  if (!snap) return gen.scheduleFor(date);
  const key = iso(date);
  const row = TIMETABLE[date.getDay()];
  if (!row || HOLIDAY_BY_DATE.has(key)) return [];
  return PERIODS.map((period, i) => {
    const session = sessionById.get(`${key}-P${period.no}`) ?? null;
    const sid = session?.subject ?? row[i];
    return {
      period,
      subject: sid ? (SUBJECT_BY_ID[sid] ?? null) : null,
      session,
      mark: session ? (SELF_MARKS.get(session.id) ?? null) : null,
    };
  });
}

/** Today if it's a teaching day, otherwise the next one. */
export function nextTeachingDay(from: Date = TODAY): { date: Date; isToday: boolean } {
  if (!snap) return gen.nextTeachingDay(from);
  for (let i = 0; i < 14; i++) {
    const d = addDays(from, i);
    if (scheduleFor(d).some((s) => s.subject)) return { date: d, isToday: i === 0 };
  }
  return { date: from, isToday: true };
}

// ---------------------------------------------------------------- refresh

const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version++;
  listeners.forEach((l) => l());
}

/** Re-fetch the snapshot (after a scan, a closed session...). Resolves false on the mock or on failure. */
export async function refreshData(): Promise<boolean> {
  if (DATA_SOURCE !== "api") return false;
  const r = await fetchSnapshot();
  if (!r.snapshot) {
    if (r.needsLogin) {
      NEEDS_LOGIN = true;
      notify();
    }
    return false;
  }
  apply(r.snapshot);
  NEEDS_LOGIN = false;
  notify();
  return true;
}

/** Sign in with roll / faculty id / admin id + password, then load that person's data. */
export async function signInWithPassword(id: string, password: string): Promise<AuthSession> {
  return opened(await auth.password(id, password));
}

/** Use the snapshot that came with the sign-in; fetch it only if it didn't. */
async function opened(r: SignedIn): Promise<AuthSession> {
  if (r.snapshot) {
    apply(r.snapshot);
    NEEDS_LOGIN = false;
    notify();
  } else {
    await refreshData();
  }
  return r.session;
}

/** Sign in with the credential Google Identity Services returned. */
export async function signInWithGoogle(credential: string): Promise<AuthSession> {
  return opened(await auth.google(credential));
}

export function signOut(): void {
  setSession(null);
  notify();
}

/** Pages each role may open (the rest redirect to the role's home page). */
export const ROLE_PAGES: Record<AuthSession["role"], string[]> = {
  student: ["/", "/subjects", "/hourwise", "/planner", "/calculator", "/gpa", "/marks", "/scan"],
  faculty: ["/faculty", "/live"],
  admin: ["/admin", "/faculty", "/live"],
};
export const ROLE_HOME: Record<AuthSession["role"], string> = { student: "/", faculty: "/live", admin: "/admin" };

/** Whether the app should show the sign-in page: on the API with nobody signed in. */
export function mustSignIn(): boolean {
  return DATA_SOURCE === "api" && (NEEDS_LOGIN || !getSession());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Re-render the calling component whenever refreshData() brings new numbers. */
export function useDataVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

// Coming back to the tab after a while: pick up classes that ended meanwhile.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - DATA_LOADED_AT.getTime() > 60_000) void refreshData();
  });
}

// ---------------------------------------------------------------- initial load

// Nobody signed in (and the API is in use): go straight to the sign-in page, no request.
const first: Awaited<ReturnType<typeof fetchSnapshot>> =
  !getSession() && import.meta.env.VITE_DATA !== "mock"
    ? { snapshot: null, reason: "not signed in", needsLogin: true }
    : await fetchSnapshot();
if (first.snapshot) apply(first.snapshot);
else if (first.needsLogin) {
  DATA_SOURCE = "api";
  NEEDS_LOGIN = true;
} else {
  DATA_NOTE = first.reason;
  console.info(`[hazri] Using built-in demo data (${first.reason}).`);
}
