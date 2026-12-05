/**
 * `npm run parity` — proves the backend serves the same numbers as the
 * frontend's mock (src/data/generate.ts). It imports the mock directly,
 * seeds an in-memory database at the mock's own NOW, and compares every
 * selector the pages use. Run it after changing either side's demo data.
 */
import "../src/tz.ts";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { openDb } from "../src/db.ts";
import { seedDemo } from "../src/seed/seed.ts";
import { iso } from "../src/lib/dates.ts";
import * as S from "../src/stats.ts";

// The frontend imports without extensions ("./config"); let Node find the .ts file.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        /* fall through */
      }
    }
    return nextResolve(specifier, context);
  },
});

const frontendRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const mock: any = await import(pathToFileURL(resolve(frontendRoot, "src/data/generate.ts")).href);
const cfg: any = await import(pathToFileURL(resolve(frontendRoot, "src/data/config.ts")).href);

const NOW: Date = cfg.NOW;
const db = openDb(":memory:");
seedDemo(db, NOW);
const b = S.base(db);
const self = S.selfOf(db, b, 0);
const target = 75;

let compared = 0;
const failures: string[] = [];
function same(label: string, a: unknown, e: unknown, path = ""): void {
  compared++;
  if (typeof a === "number" && typeof e === "number") {
    if (Math.abs(a - e) > 1e-9) failures.push(`${label}${path}: backend ${a} ≠ mock ${e}`);
    return;
  }
  if (Array.isArray(a) && Array.isArray(e)) {
    if (a.length !== e.length) {
      failures.push(`${label}${path}: length ${a.length} ≠ ${e.length}`);
      return;
    }
    a.forEach((x, i) => same(label, x, e[i], `${path}[${i}]`));
    return;
  }
  if (a && e && typeof a === "object" && typeof e === "object") {
    for (const k of Object.keys(e as object)) same(label, (a as any)[k], (e as any)[k], `${path}.${k}`);
    return;
  }
  if (a !== e) failures.push(`${label}${path}: backend ${JSON.stringify(a)} ≠ mock ${JSON.stringify(e)}`);
}
const pick = (o: any, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o[k]]));

// Roster, calendar, sessions, the student's own marks
same("STUDENTS", b.students, mock.STUDENTS.map((s: any) => pick(s, ["idx", "roll", "name"])));
same("HOLIDAY_BY_DATE", Object.fromEntries(b.holidays), Object.fromEntries(mock.HOLIDAY_BY_DATE));
same("SESSIONS", b.sessions, mock.SESSIONS);
same("SELF_MARKS", Object.fromEntries(self.marks), Object.fromEntries(mock.SELF_MARKS));
same("CURRENT_WEEK", S.currentWeek(b, NOW), mock.CURRENT_WEEK);
same("SEMESTER", b.semester, {
  ...cfg.SEMESTER,
  start: iso(cfg.SEMESTER.start),
  end: iso(cfg.SEMESTER.end),
  endSemStart: iso(cfg.SEMESTER.endSemStart),
});
same("PERIODS", b.periods, cfg.PERIODS);
same("TIMETABLE", b.timetable, cfg.TIMETABLE);

// Attendance selectors
const keys = ["attended", "held", "absent", "od", "cancelled", "remaining", "percent"];
same("SELF_SUMMARY", S.selfSummary(b, self, target).map((r) => ({ id: r.subject.id, ...pick(r, keys) })), mock.SELF_SUMMARY.map((r: any) => ({ id: r.subject.id, ...pick(r, keys) })));
same("SELF_TOTAL", S.selfTotal(S.selfSummary(b, self, target), target), mock.SELF_TOTAL);
same("CLASS_AVG_ATTENDANCE", S.classAvgAttendance(b), mock.CLASS_AVG_ATTENDANCE);
same("selfWeeklyTrend", S.selfWeeklyTrend(b, self, NOW), mock.selfWeeklyTrend());
for (const sid of ["ALL", ...cfg.SUBJECTS.map((s: any) => s.id)]) same(`selfPatterns(${sid})`, S.selfPatterns(b, self, sid), mock.selfPatterns(sid));
same("selfDays", Object.fromEntries(S.selfDays(b, self).map(({ date, ...d }) => [date, d])), Object.fromEntries(mock.selfDays()));

// Marks
const markKeys = ["internal", "classAvg", "classHigh", "rank"];
same(
  "SELF_MARKS_SUMMARY",
  S.selfMarksSummary(b, self).map((m) => ({ id: m.subject.id, ...pick(m, markKeys), rows: m.rows.map((r) => pick(r, ["mine", "avg", "high"])) })),
  mock.SELF_MARKS_SUMMARY.map((m: any) => ({ id: m.subject.id, ...pick(m, markKeys), rows: m.rows.map((r: any) => pick(r, ["mine", "avg", "high"])) })),
);
same("SELF_OVERALL_RANK", S.selfOverallRank(b, self), mock.SELF_OVERALL_RANK);

// Faculty / class analytics
for (const s of cfg.SUBJECTS) same(`classRows(${s.id})`, S.classRows(b, s.id), mock.classRows(s.id));
for (const f of cfg.FACULTY) {
  const ids = cfg.SUBJECTS.filter((s: any) => s.facultyId === f.id).map((s: any) => s.id);
  same(`classWeeklyTrend(${f.id})`, S.classWeeklyTrend(b, ids, NOW), mock.classWeeklyTrend(ids));
  same(`classByPeriod(${f.id})`, S.classByPeriod(b, ids), mock.classByPeriod(ids));
}
const facKeys = ["scheduled", "held", "cancelled", "avgAttendance", "avgInternalPct", "defaulters", "passRate"];
same(
  "FACULTY_SUMMARY",
  S.facultySummary(b).map((f) => ({ id: f.faculty.id, ...pick(f, facKeys) })),
  mock.FACULTY_SUMMARY.map((f: any) => ({ id: f.faculty.id, ...pick(f, facKeys) })),
);

// Schedule
const next = mock.nextTeachingDay(cfg.TODAY);
same("nextTeachingDay", S.nextTeachingDay(b, self, NOW), { date: iso(next.date), isToday: next.isToday });
for (const d of [cfg.TODAY, next.date]) {
  same(
    `scheduleFor(${iso(d)})`,
    S.scheduleFor(b, self, iso(d)).map((s) => ({ period: s.period.no, subject: s.subject?.id ?? null, session: s.session?.id ?? null, mark: s.mark })),
    mock.scheduleFor(d).map((s: any) => ({ period: s.period.no, subject: s.subject?.id ?? null, session: s.session?.id ?? null, mark: s.mark })),
  );
}

db.close();
if (failures.length) {
  console.error(`Parity FAILED: ${failures.length} of ${compared} values differ`);
  for (const f of failures.slice(0, 40)) console.error("  " + f);
  process.exit(1);
}
console.log(`Parity OK: ${compared} values match the frontend mock (NOW = ${NOW.toString()})`);
