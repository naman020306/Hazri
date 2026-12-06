/**
 * `npm run smoke` — boots the API on an in-memory database and exercises
 * every endpoint, including the QR flow and its proxy checks. Exits 1 on
 * the first failure.
 */
import "../src/tz.ts";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db.ts";
import { seedDemo } from "../src/seed/seed.ts";
import { createHandler } from "../src/app.ts";
import { resetClock } from "../src/clock.ts";
import { advanceCrowd } from "../src/crowd.ts";
import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";

const db = openDb(":memory:");
seedDemo(db, new Date());
resetClock();
const server = createServer(createHandler(db, undefined, false));
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

let passed = 0;
function check(cond: unknown, label: string): void {
  if (!cond) {
    console.error(`FAIL  ${label}`);
    server.close();
    process.exit(1);
  }
  passed++;
  console.log(`ok    ${label}`);
}

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json()) as any;
  return { status: res.status, data };
}

// ---------------------------------------------------------------- read side (demo student, no token)

const health = await call("GET", "/api/health");
check(health.status === 200 && health.data.ok, "health");

// Class-wide snapshot (faculty view): students now get a personal snapshot instead.
const facTok = (await call("POST", "/api/auth/demo", { role: "faculty", id: "f1" })).data.token as string;
const snap = await call("GET", "/api/snapshot", undefined, facTok);
check(snap.status === 200, "class snapshot 200");
const s = snap.data;
check(s.config.subjects.length === 8 && s.config.faculty.length === 6 && s.config.periods.length === 7, "snapshot config sizes");
check(s.students.length === 60 && s.config.classSize === 60, "60 students");
check(s.sessions.length > 300, `sessions (${s.sessions.length})`);
check(Object.keys(s.classRows).length === 8 && s.classRows.CD.length === 60, "class rows per subject");
const classSum = (await call("GET", "/api/me/summary")).data;
check(classSum.subjects.every((r: any) => r.absent === r.held - r.attended), "absent = held - attended");
check((await call("GET", "/api/me/patterns")).data.byPeriod.length === 7, "hour-wise patterns");
s.self = { nextTeachingDay: (await call("GET", "/api/me/next-teaching-day")).data };

// The margin must be exact: skipping canSkip keeps you >= target, one more drops you below.
for (const row of classSum.subjects) {
  const { attended, held, margin } = row;
  const t = margin.target / 100;
  if (margin.standing === "short") {
    const n = margin.mustAttend;
    check((attended + n) / (held + n) >= t && (attended + n - 1) / (held + n - 1) < t, `${row.subject.id}: mustAttend ${n} is exact`);
  } else {
    const k = margin.canSkip;
    check(attended / (held + k) >= t && attended / (held + k + 1) < t, `${row.subject.id}: canSkip ${k} is exact`);
  }
}

// ---------------------------------------------------------------- personal subjects & timetable
const mine0 = (await call("GET", "/api/snapshot")).data;
check(mine0.personal === true && mine0.config.subjects.length === 0 && mine0.self.summary.length === 0, "student starts with no subjects (no demo subjects)");
const os = await call("POST", "/api/me/subjects", { name: "Operating Systems", short: "OS", facultyName: "Dr. Rao", heldBefore: 20, attendedBefore: 15 });
check(os.status === 200 && os.data.subject.id === "OS", "student adds a subject");
await call("POST", "/api/me/subjects", { name: "Maths", short: "M3" });
check((await call("POST", "/api/me/subjects", { name: "Bad", heldBefore: 2, attendedBefore: 5 })).status === 400, "attended <= held enforced");
check((await call("PUT", "/api/me/timetable", { slots: [1, 2, 3, 4, 5].map((d) => ({ weekday: d, period: 1, subjectId: "OS" })).concat([{ weekday: 1, period: 2, subjectId: "M3" }]), replace: true })).data.slots.length === 6, "bulk timetable");
const mine1 = (await call("GET", "/api/snapshot")).data;
const osRow = mine1.self.summary.find((r: any) => r.subject.id === "OS");
check(mine1.config.subjects.length === 2 && osRow.held === 20 && osRow.attended === 15 && osRow.remaining > 0, `own snapshot uses only own subjects (OS ${osRow.attended}/${osRow.held}, ${osRow.remaining} to go)`);
const pastMon = (() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })(); // local date, not UTC
const dayR = await call("GET", "/api/me/day?date=" + pastMon);
check(dayR.data.hours.length === 2, "day view shows the timetable hours");
check((await call("PUT", "/api/me/attendance", { date: pastMon, period: 1, mark: "P" })).status === 200, "mark present");
check((await call("PUT", "/api/me/attendance", { date: pastMon, period: 2, mark: "A" })).status === 200, "mark absent");
const mine2 = (await call("GET", "/api/snapshot")).data;
const os2 = mine2.self.summary.find((r: any) => r.subject.id === "OS");
const m3 = mine2.self.summary.find((r: any) => r.subject.id === "M3");
check(os2.held === 21 && os2.attended === 16 && m3.held === 1 && m3.attended === 0, "marks count in the 75% maths");
check((await call("PUT", "/api/me/attendance", { date: "2099-01-01", period: 1, mark: "P" })).status === 400, "future days can't be marked");
check((await call("DELETE", "/api/me/subjects/M3")).status === 200 && (await call("GET", "/api/snapshot")).data.config.subjects.length === 1, "delete subject");
await call("DELETE", "/api/me/subjects/OS");

const sum80 = await call("GET", "/api/me/summary?target=80");
check(sum80.status === 200 && sum80.data.target === 80 && sum80.data.subjects[0].margin.target === 80, "custom target");
check((await call("GET", "/api/me/summary?target=0")).status === 400, "target validation");

const sched = await call("GET", "/api/me/schedule?date=" + s.self.nextTeachingDay.date);
check(sched.status === 200 && sched.data.slots.length === 7, "schedule for next teaching day");
check((await call("GET", "/api/me/schedule?date=2026-02-30")).status === 400, "bad date rejected");

const hist = await call("GET", "/api/me/sessions?subject=CN&state=held");
check(hist.status === 200 && hist.data.every((x: any) => x.subject === "CN" && x.mark), "hour-wise history for CN");

const plan = await call("POST", "/api/me/plan", { from: s.self.nextTeachingDay.date, to: s.self.nextTeachingDay.date });
check(plan.status === 200 && plan.data.totalMissed > 0 && ["safe", "recoverable", "unsafe"].includes(plan.data.verdict), `leave planner (${plan.data.verdict}, ${plan.data.totalMissed} hours)`);

const marks = await call("GET", "/api/me/marks");
check(marks.status === 200 && marks.data.subjects.length === 8 && marks.data.projectedSgpa > 0, `marks + projected SGPA ${marks.data.projectedSgpa}`);
check(marks.data.subjects[0].endSemNeeded.length === 6, "end-sem requirement per grade");

const fac = await call("GET", "/api/faculty/summary");
check(fac.status === 200 && fac.data.length === 6, "faculty summary");
const f2 = await call("GET", "/api/faculty/f2");
check(f2.status === 200 && f2.data.subjects.length === 2 && f2.data.weeklyTrend.length > 0, "faculty detail (f2 teaches CN + CN Lab)");
check((await call("GET", "/api/analytics/class-by-period?subjects=CD,CN")).status === 200, "class by period");
check((await call("GET", "/api/analytics/correlation")).data.points.length === 60, "attendance vs marks correlation");
check((await call("GET", "/api/nope")).status === 404, "unknown route 404");
check((await call("DELETE", "/api/health")).status === 405, "wrong method 405");

// ---------------------------------------------------------------- feedback

const fb = await call("POST", "/api/faculty/f1/feedback", { rating: 5, comment: "Clear lectures" });
check(fb.status === 200 && fb.data.feedbackCount === 59, "feedback recorded");
check((await call("POST", "/api/faculty/f1/feedback", { rating: 9 })).status === 400, "rating validation");

// ---------------------------------------------------------------- QR live session

check((await call("POST", "/api/live/start", { sessionId: "x" })).status === 401, "student can't start a live class");
const facLogin = await call("POST", "/api/auth/login", { id: "f2", password: "faculty123" });
check(facLogin.status === 200 && facLogin.data.token, "faculty login");
check((await call("POST", "/api/auth/login", { id: "f2", password: "wrong" })).status === 401, "wrong password rejected");
const ft = facLogin.data.token as string;

const cands = await call("GET", "/api/live/candidates", undefined, ft);
check(cands.status === 200 && cands.data.length > 0, `live candidates (${cands.data.length})`);
const target = cands.data.find((c: any) => c.canStart);
const classLat = 28.6139;
const classLng = 77.209;
const start = await call("POST", "/api/live/start", { sessionId: target.session.id, lat: classLat, lng: classLng, radiusM: 60 }, ft);
check(start.status === 200 && start.data.token && start.data.rotateMs === 10000, `live start ${target.session.id}`);
const token = (await call("GET", `/api/live/${target.session.id}/token`, undefined, ft)).data.token;

const me = (await call("POST", "/api/auth/demo", { role: "student" })).data.token;
const other = (await call("POST", "/api/auth/demo", { role: "student", id: "24CSE001" })).data.token;

// The student tracks this subject too (same course code): a QR scan should show up in their own tracker.
const mineSub = await call("POST", "/api/me/subjects", { name: "Networks (mine)", short: "NETS", code: target.subject.code }, me);
check(mineSub.status === 200, "student adds the live class's subject to their tracker");

let r = await call("POST", "/api/live/scan", { token: token + "x", deviceId: "phone-naman-123" }, me);
check(r.status === 422 && r.data.checks[0].key === "token" && !r.data.checks[0].ok, "tampered token rejected");

r = await call("POST", "/api/live/scan", { token, deviceId: "phone-naman-123", lat: classLat + 0.01, lng: classLng }, me);
check(r.status === 422 && r.data.checks.find((c: any) => c.key === "location")?.ok === false, `outside geofence rejected (${r.data.reason})`);

r = await call("POST", "/api/live/scan", { token, deviceId: "phone-naman-123" }, me);
check(r.status === 422 && r.data.reason.includes("location"), "missing location rejected");

r = await call("POST", "/api/live/scan", { token, deviceId: "phone-naman-123", lat: classLat + 0.0002, lng: classLng, accuracy: 12 }, me);
check(r.status === 200 && r.data.ok && r.data.mark === "P" && r.data.checks.every((c: any) => c.ok), `scan accepted (${r.data.distanceM} m)`);
const myDayAfterScan = (await call("GET", `/api/me/day?date=${target.session.date}`, undefined, me)).data;
const scannedHour = myDayAfterScan.hours.find((h: any) => h.period.no === target.session.period);
check(scannedHour?.mark === "P" && scannedHour?.subject?.id === mineSub.data.subject.id, "QR scan also marks the student's own tracker");

r = await call("POST", "/api/live/scan", { token, deviceId: "phone-naman-123", lat: classLat, lng: classLng }, me);
check(r.status === 200 && r.data.already, "second scan is idempotent");

r = await call("POST", "/api/live/scan", { token, deviceId: "phone-naman-123", lat: classLat, lng: classLng }, other);
check(r.status === 422 && r.data.reason.startsWith("Proxy blocked"), "same phone for another student blocked");

r = await call("POST", "/api/live/scan", { token, deviceId: "phone-other-456", lat: classLat, lng: classLng }, me);
check(r.status === 422 && r.data.checks.find((c: any) => c.key === "device")?.ok === false, "student's account is bound to their first phone");

const stale = `${target.session.id}.${Math.floor(Date.now() / 10000) - 5}.AAAAAAAAAAAAAAAAAAAAAA`;
r = await call("POST", "/api/live/scan", { token: stale, deviceId: "phone-other-456", lat: classLat, lng: classLng }, other);
check(r.status === 422 && r.data.checks[0].ok === false, "old/forged token rejected");

const live = await call("GET", `/api/live/${target.session.id}`, undefined, ft);
check(live.status === 200 && live.data.open && live.data.present === 1 && live.data.scans[0].roll === "24CSE042", "live roster shows the scan");

const end = await call("POST", `/api/live/${target.session.id}/end`, undefined, ft);
check(end.status === 200 && end.data.present === 1 && end.data.absent === 59, "end marks the rest absent");

const after = await call("GET", "/api/me/sessions?subject=" + target.session.subject + "&state=held", undefined, me);
check(after.data.some((x: any) => x.id === target.session.id && x.mark === "P"), "scan shows up in the student's hour-wise history");

// ---------------------------------------------------------------- typed codes, demo crowd, blocked attempts

const second = cands.data.find((c: any) => c.canStart && c.session.id !== target.session.id);
const crowdStart = await call("POST", "/api/live/start", { sessionId: second.session.id, rotateSeconds: 5, simulateCrowd: true }, ft);
check(crowdStart.status === 200 && crowdStart.data.rotateMs === 5000 && /^[A-Z2-9]{6}$/.test(crowdStart.data.code), `crowd session ${second.session.id} (5 s codes)`);
check(!crowdStart.data.geofence.located, "no geofence when faculty sends no location");

const open = await call("GET", "/api/live/open", undefined, me);
check(open.status === 200 && open.data.some((o: any) => o.sessionId === second.session.id), "student sees the class in /api/live/open");

const liveRowNow = db.prepare("SELECT * FROM live_sessions WHERE session_id = ?").get(second.session.id) as any;
const arrived = advanceCrowd(db, liveRowNow, Date.now() + 120_000);
const crowdRoster = await call("GET", `/api/live/${second.session.id}`, undefined, ft);
check(arrived > 25 && crowdRoster.data.present >= 25 && crowdRoster.data.scans.every((x: any) => x.roll !== "24CSE042"), `demo crowd scanned in (${crowdRoster.data.present} present, never the real student)`);
check(crowdRoster.data.current && /^[A-Z2-9]{6}$/.test(crowdRoster.data.current.code), "roster carries the current code");

r = await call("POST", "/api/live/scan", { code: "ZZZZZZ", deviceId: "phone-naman-123" }, me);
check(r.status === 422 && r.data.checks[0].detail === "No live class has this code", "unknown typed code rejected");

r = await call("POST", "/api/live/scan", { code: crowdRoster.data.current.code.toLowerCase(), deviceId: "phone-naman-123" }, me);
check(r.status === 200 && r.data.ok && !r.data.already && r.data.sessionId === second.session.id, "typed code marks the student (case-insensitive)");

r = await call("POST", "/api/live/scan", { sessionId: second.session.id, demo: "screenshot", deviceId: "phone-other-456" }, other);
check(r.status === 422 && r.data.checks[0].key === "token" && /s old/.test(r.data.checks[0].detail), `demo screenshot rejected for real (${r.data.checks[0].detail})`);

r = await call("POST", "/api/live/scan", { sessionId: second.session.id, demo: "far", deviceId: "phone-other-456" }, other);
check(r.status === 422 && r.data.checks.at(-1).key === "location" && r.data.checks.at(-1).detail.startsWith("412 m"), `demo hostel rejected for real (${r.data.checks.at(-1).detail})`);

r = await call("POST", "/api/live/scan", { sessionId: second.session.id, demo: "camera", deviceId: "phone-other-456" }, other);
check(r.status === 200 && r.data.ok, "demo camera scan goes through the real checks");

const afterTries = await call("GET", `/api/live/${second.session.id}`, undefined, ft);
const realTries = afterTries.data.attempts.filter((a: any) => !a.simulated && a.roll === "24CSE001");
check(realTries.length === 2 && afterTries.data.blocked >= 2, `blocked attempts logged for faculty (${afterTries.data.blocked} total)`);

const crowdEnd = await call("POST", `/api/live/${second.session.id}/end`, undefined, ft);
check(crowdEnd.status === 200 && crowdEnd.data.present + crowdEnd.data.absent === 60 && crowdEnd.data.absentees.length === crowdEnd.data.absent, "end lists absentees");
r = await call("POST", "/api/live/scan", { code: crowdRoster.data.current.code, deviceId: "phone-naman-123" }, me);
check(r.status === 422, "codes stop working once the class is closed");

// ---------------------------------------------------------------- faculty marking + marks

const f1 = (await call("POST", "/api/auth/demo", { role: "faculty", id: "f1" })).data.token;
check((await call("POST", "/api/live/start", { sessionId: target.session.id }, f1)).status === 403, "faculty can't start another's class");

const heldCN = s.sessions.find((x: any) => x.subject === "CN" && x.state === "held");
const manual = await call("PUT", `/api/sessions/${heldCN.id}/attendance`, { marks: { "24CSE042": "OD" } }, ft);
check(manual.status === 200 && manual.data.updated === 1, "manual mark (OD)");
check((await call("PUT", `/api/sessions/${heldCN.id}/attendance`, { marks: { "24CSE042": "X" } }, ft)).status === 400, "bad mark rejected");

const ct = await call("PUT", "/api/subjects/CN/marks", { component: "ct2", marks: { "24CSE042": 14.5 } }, ft);
check(ct.status === 200, "marks entry");
check((await call("PUT", "/api/subjects/CN/marks", { component: "ct2", marks: { "24CSE042": 14.3 } }, ft)).status === 400, "marks must be in 0.5 steps");
check((await call("PUT", "/api/subjects/CN/marks", { component: "att", marks: { "24CSE042": 5 } }, ft)).status === 400, "attendance marks are derived");
const cnMarks = (await call("GET", "/api/me/marks", undefined, me)).data.subjects.find((x: any) => x.subject.id === "CN");
check(cnMarks.rows.find((x: any) => x.component.key === "ct2").mine === 14.5, "new mark visible to student");

const upcomingCD = s.sessions.find((x: any) => x.subject === "CD" && x.state === "upcoming");
const cancel = await call("PATCH", `/api/sessions/${upcomingCD.id}`, { state: "cancelled" }, f1);
check(cancel.status === 200 && cancel.data.session.state === "cancelled", "faculty cancels a class");

// ---------------------------------------------------------------- admin

check((await call("GET", "/api/admin/overview")).status === 403, "demo student can't open admin");
check((await call("GET", "/api/admin/overview", undefined, ft)).status === 403, "faculty can't open admin");
check((await call("POST", "/api/admin/students", { roll: "X1", name: "Nope" }, me)).status === 403, "students can't add students");
const adminLogin = await call("POST", "/api/auth/login", { id: "admin", password: "admin123" });
check(adminLogin.status === 200 && adminLogin.data.user.role === "admin", "admin login");
const at = adminLogin.data.token as string;

const ov = await call("GET", "/api/admin/overview", undefined, at);
check(ov.status === 200 && ov.data.counts.students === 60 && ov.data.defaulters > 0, `overview (${ov.data.defaulters} defaulters)`);

const added = await call("POST", "/api/admin/students", { roll: "24cse061", name: "Test Student" }, at);
check(added.status === 200 && added.data.student.roll === "24CSE061" && added.data.password && added.data.backfilled > 300, `add student (backfilled ${added.data.backfilled} past hours as present)`);
check((await call("POST", "/api/admin/students", { roll: "24CSE061", name: "Dup" }, at)).status === 409, "duplicate roll rejected");
const newLogin = await call("POST", "/api/auth/login", { id: "24CSE061", password: added.data.password });
check(newLogin.status === 200, "new student can sign in with the generated password");
const newSum = await call("GET", "/api/me/summary", undefined, newLogin.data.token);
check(newSum.data.total.percent === 100, "late admission starts at 100%");
check((await call("GET", "/api/snapshot", undefined, at)).data.config.classSize === 61, "class size follows the roster");
check((await call("PATCH", "/api/admin/students/24CSE061", { name: "Test Student Two" }, at)).data.student.name === "Test Student Two", "edit student");
check((await call("GET", "/api/admin/students?q=two", undefined, at)).data.length === 1, "search students");
const detail = await call("GET", "/api/admin/students/24CSE042", undefined, at);
check(detail.status === 200 && detail.data.attendance.subjects.length === 8 && detail.data.marks.length === 8, "student detail");

const fAdd = await call("POST", "/api/admin/faculty", { id: "f7", name: "Dr. Test Teacher" }, at);
check(fAdd.status === 200 && fAdd.data.faculty.initials === "TT" && fAdd.data.password, "add faculty");
const sAdd = await call("POST", "/api/admin/subjects", { id: "OS", code: "CS306", name: "Operating Systems", type: "theory", credits: 3, facultyId: "f7" }, at);
check(sAdd.status === 200 && sAdd.data.subject.id === "OS", "add subject");
const slot = await call("PUT", "/api/admin/timetable", { weekday: 4, period: 4, subjectId: "OS" }, at);
check(slot.status === 200 && slot.data.timetable[4][3] === "OS" && slot.data.upcoming.added > 0, `timetable slot -> ${slot.data.upcoming.added} future OS hours`);
const osHours = (await call("GET", "/api/sessions?subject=OS", undefined, at)).data;
check(osHours.length === slot.data.upcoming.added && osHours.every((x: any) => x.state === "upcoming" && x.weekday === 4), "OS class hours exist on Thursdays only");
check((await call("PATCH", "/api/admin/subjects/OS", { facultyId: "f1" }, at)).data.subject.facultyId === "f1", "reassign subject to another faculty");
check((await call("DELETE", "/api/admin/faculty/f1", undefined, at)).status === 409, "can't remove a faculty who still teaches");

const holidayDate = osHours[0].date;
const hol = await call("POST", "/api/admin/holidays", { date: holidayDate, label: "Test holiday" }, at);
check(hol.status === 200 && hol.data.upcoming.removed > 0, `holiday removes that day's classes (${hol.data.upcoming.removed})`);
check((await call("GET", `/api/sessions?date=${holidayDate}`, undefined, at)).data.length === 0, "no classes on the holiday");
const unhol = await call("DELETE", `/api/admin/holidays/${holidayDate}`, undefined, at);
check(unhol.status === 200 && (await call("GET", `/api/sessions?date=${holidayDate}`, undefined, at)).data.length > 0, "removing the holiday brings them back");
check((await call("PUT", "/api/admin/timetable", { weekday: 4, period: 4, subjectId: null }, at)).data.upcoming.removed > 0, "clearing the slot removes future hours");

const set80 = await call("PATCH", "/api/admin/settings", { targetDefault: 80, label: "Semester 5 (odd)" }, at);
check(set80.status === 200 && (await call("GET", "/api/me/summary", undefined, me)).data.target === 80, "target 80% applies to everyone");
await call("PATCH", "/api/admin/settings", { targetDefault: 75, label: "Semester 5" }, at);

const comp = await call("POST", "/api/admin/components", { type: "theory", key: "seminar", label: "Seminar", max: 5 }, at);
check(comp.status === 200 && comp.data.components.some((c: any) => c.key === "seminar"), "add a marks component");
check((await call("PUT", "/api/subjects/CD/marks", { component: "seminar", marks: { "24CSE042": 4.5 } }, at)).status === 200, "admin enters marks for any subject");
const grid = await call("GET", "/api/admin/marks/CD", undefined, at);
check(grid.data.rows.find((x: any) => x.roll === "24CSE042").values.seminar === 4.5, "marks grid shows it");
check((await call("PATCH", "/api/admin/components/theory/seminar", { max: 4 }, at)).status === 409, "can't shrink max below a given mark");
check((await call("DELETE", "/api/admin/components/theory/seminar", undefined, at)).data.removedMarks === 1, "remove component and its marks");

const heldCD = s.sessions.find((x: any) => x.subject === "CD" && x.state === "held");
check((await call("PUT", `/api/sessions/${heldCD.id}/attendance`, { marks: { "24CSE001": "A" } }, at)).status === 200, "admin edits attendance for any class");
const hourMarks = await call("GET", `/api/admin/sessions/${heldCD.id}`, undefined, at);
check(hourMarks.data.marks.find((x: any) => x.roll === "24CSE001").mark === "A", "per-student marks of a class hour");
const od = await call("POST", "/api/admin/leaves", { roll: "24CSE001", date: heldCD.date, kind: "od", label: "Sports meet" }, at);
check(od.status === 200 && od.data.marksChanged >= 1, `on-duty leave turns that day's absences into OD (${od.data.marksChanged})`);
check((await call("DELETE", `/api/admin/leaves/24CSE001/${heldCD.date}`, undefined, at)).data.marksChanged === od.data.marksChanged, "removing the leave reverts them");

const aud = await call("GET", "/api/admin/audit", undefined, at);
check(aud.data.length >= 15 && aud.data[0].actor === "admin", `audit log (${aud.data.length} entries)`);
check((await call("GET", "/api/admin/export", undefined, at)).data.students.length === 61, "export");

// ---------------------------------------------------------------- Google sign-in (with a stand-in for Google's keys)

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: "test-kid", alg: "RS256", use: "sig" };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) =>
  String(input).startsWith("https://www.googleapis.com/oauth2/v3/certs")
    ? new Response(JSON.stringify({ keys: [jwk] }), { headers: { "Content-Type": "application/json" } })
    : realFetch(input, init)) as typeof fetch;
process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
const googleToken = (claims: Record<string, unknown>) => {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "RS256", kid: "test-kid", typ: "JWT" });
  const body = b64({ iss: "https://accounts.google.com", aud: process.env.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, email_verified: true, sub: "1", ...claims });
  return `${head}.${body}.${cryptoSign("RSA-SHA256", Buffer.from(`${head}.${body}`), privateKey).toString("base64url")}`;
};

check((await call("GET", "/api/auth/config")).data.googleClientId === process.env.GOOGLE_CLIENT_ID, "auth config exposes the Google client id");
let g = await call("POST", "/api/auth/google", { credential: googleToken({ email: "ishita@example.com", name: "Ishita" }) });
check(g.status === 401 && /No Hazri account/.test(g.data.error.message), "unlinked Google email is refused with a hint");
check((await call("PATCH", "/api/admin/students/24CSE001", { email: "Ishita@Example.com" }, at)).status === 200, "admin links a Google email to a student");
g = await call("POST", "/api/auth/google", { credential: googleToken({ email: "ishita@example.com", name: "Ishita" }) });
check(g.status === 200 && g.data.user.role === "student" && g.data.user.roll === "24CSE001", "Google sign-in finds the student (case-insensitive)");
check((await call("GET", "/api/me", undefined, g.data.token)).data.roll === "24CSE001", "Google token works for the student's own data");
check((await call("PATCH", "/api/admin/faculty/f2", { email: "ishita@example.com" }, at)).status === 409, "an email can belong to only one account");
check((await call("PATCH", "/api/admin/faculty/f2", { email: "rao@example.com" }, at)).status === 200, "link faculty email");
g = await call("POST", "/api/auth/google", { credential: googleToken({ email: "rao@example.com" }) });
check(g.status === 200 && g.data.user.role === "faculty" && g.data.user.id === "f2", "Google sign-in as faculty");
check((await call("POST", "/api/auth/google", { credential: googleToken({ email: "rao@example.com", aud: "someone-else" }) })).status === 401, "token for another app rejected");
check((await call("POST", "/api/auth/google", { credential: googleToken({ email: "rao@example.com", exp: 1000 }) })).status === 401, "expired Google token rejected");
check((await call("POST", "/api/auth/google", { credential: googleToken({ email: "rao@example.com" }).slice(0, -4) + "AAAA" })).status === 401, "tampered Google token rejected");
check((await call("POST", "/api/auth/google", { credential: googleToken({ email: "rao@example.com", email_verified: false }) })).status === 401, "unverified email rejected");
process.env.ADMIN_EMAILS = "owner@example.com";
g = await call("POST", "/api/auth/google", { credential: googleToken({ email: "owner@example.com" }) });
check(g.status === 200 && g.data.user.role === "admin", "ADMIN_EMAILS bootstraps the first admin");
check((await call("PATCH", "/api/admin/students/24CSE001", { email: "not-an-email" }, at)).status === 400, "email format checked");
globalThis.fetch = realFetch;

// ---------------------------------------------------------------- student self sign-up

let su = await call("POST", "/api/auth/signup", { username: "newkid1", name: "New Kid", password: "secret12" });
check(su.status === 200 && su.data.username === "NEWKID1", "student signs up without permission");
check((await call("POST", "/api/auth/signup", { username: "newkid1", name: "Dup", password: "secret12" })).status === 409, "username taken");
check((await call("POST", "/api/auth/signup", { username: "x", name: "Short", password: "secret12" })).status === 400, "username validated");
su = await call("POST", "/api/auth/login", { id: "newkid1", password: "secret12" });
check(su.status === 403 && /approve/.test(su.data.error.message), "pending account told to wait for approval");
check((await call("GET", "/api/admin/signups", undefined, at)).data.some((x: any) => x.username === "NEWKID1"), "admin sees the pending sign-up");
check((await call("POST", "/api/admin/signups/NEWKID1/approve", {}, at)).status === 200, "admin approves");
su = await call("POST", "/api/auth/login", { id: "newkid1", password: "secret12" });
check(su.status === 200 && su.data.user.roll === "NEWKID1", "approved student signs in with their own password");
check((await call("GET", "/api/me/summary", undefined, su.data.token)).data.total.held > 300, "approved student is in every class");
await call("POST", "/api/auth/signup", { username: "spam1", name: "Spam", password: "secret12" });
check((await call("DELETE", "/api/admin/signups/SPAM1", undefined, at)).status === 200, "admin rejects a sign-up");
check((await call("DELETE", "/api/admin/students/NEWKID1", undefined, at)).status === 200, "cleanup");

check((await call("DELETE", "/api/admin/subjects/OS", undefined, at)).status === 200, "remove subject");
check((await call("DELETE", "/api/admin/faculty/f7", undefined, at)).status === 200, "remove faculty");
check((await call("DELETE", "/api/admin/students/24CSE061", undefined, at)).status === 200, "remove student");
check((await call("DELETE", "/api/admin/students/24CSE042", undefined, at)).status === 409, "demo student is protected");
check((await call("GET", "/api/admin/overview", undefined, at)).data.counts.students === 60, "roster back to 60");

console.log(`\n${passed} checks passed`);
server.close();
db.close();
