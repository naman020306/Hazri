/**
 * Fresh-start check (what the live site does with saved storage): no demo
 * students; sign up → admin approves → the student signs in with their own
 * roll and gets an empty personal workspace. Faculty and admin pages still work.
 * Run: node scripts/fresh.ts
 */
import "./auth-on.ts"; // must be the first import: modules read AUTH_REQUIRED as they load
import "../src/tz.ts";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db.ts";
import { ensureAdmin, isSeeded, removeDemoStudents, seedDemo } from "../src/seed/seed.ts";
import { createHandler } from "../src/app.ts";

const db = openDb(":memory:");
seedDemo(db);
ensureAdmin(db);
const removed = removeDemoStudents(db);
const server = createServer(createHandler(db, undefined, false));
await new Promise<void>((r) => server.listen(0, r));
const BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
let failed = 0;
const check = (name: string, ok: boolean, info?: unknown) => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : ` ${JSON.stringify(info)}`}`);
  if (!ok) failed++;
};
async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
}

check("demo students removed", removed > 0 && (db.prepare("SELECT COUNT(*) n FROM students").get() as any).n === 0, removed);
check("still counts as seeded (no re-seed on restart)", isSeeded(db));
check("old demo student can't sign in", (await call("POST", "/api/auth/login", { id: "24CSE042", password: "student123" })).status === 401);

const admin = (await call("POST", "/api/auth/login", { id: "admin", password: "admin123" })).json.token;
for (const p of ["/api/snapshot", "/api/admin/students", "/api/admin/signups"]) {
  const r = await call("GET", p, undefined, admin);
  check(`admin ${p} with no students`, r.status === 200, r.json);
}
const fac = (await call("POST", "/api/auth/login", { id: "f2", password: "faculty123" })).json.token;
const fs = await call("GET", "/api/snapshot", undefined, fac);
check("faculty snapshot with no students", fs.status === 200, fs.json);

const roll = "ra2411003030346";
const su = await call("POST", "/api/auth/signup", { username: roll, name: "Naman Sharma", password: "secret12" });
check("sign-up accepted, roll upper-cased", su.status === 200 && su.json.username === roll.toUpperCase(), su.json);
check("same roll can't sign up twice", (await call("POST", "/api/auth/signup", { username: roll, name: "X Y", password: "secret12" })).status === 409);
const pend = await call("POST", "/api/auth/login", { id: roll, password: "secret12" });
check("pending student is told to wait", pend.status === 403, pend.json);
const list = await call("GET", "/api/admin/signups", undefined, admin);
check("admin sees the sign-up", list.json.some?.((s: any) => s.username === roll.toUpperCase()), list.json);
const ap = await call("POST", `/api/admin/signups/${roll.toUpperCase()}/approve`, {}, admin);
check("admin approves", ap.status === 200 && ap.json.student?.roll === roll.toUpperCase(), ap.json);
const first = (db.prepare("SELECT idx FROM students").get() as any)?.idx;
check("first real student gets idx 0", first === 0, first);

const login = await call("POST", "/api/auth/login", { id: roll, password: "secret12", withSnapshot: true });
check("approved student signs in (any case)", login.status === 200 && login.json.user?.role === "student", login.json);
check("their workspace starts empty", login.json.snapshot?.personal === true && login.json.snapshot.config.subjects.length === 0, login.json.snapshot?.config?.subjects);
const st = login.json.token;
const add = await call("POST", "/api/me/subjects", { name: "Computer Networks", short: "CN" }, st);
check("student adds a subject", add.status === 200, add.json);
const roster = await call("GET", "/api/admin/students", undefined, admin);
check("student shows in admin roster", JSON.stringify(roster.json).includes(roll.toUpperCase()), roster.json);
const fs2 = await call("GET", "/api/snapshot", undefined, fac);
check("faculty snapshot with one student", fs2.status === 200 && fs2.json.students.length === 1, fs2.json.students);

// Timetable photo by AI: off without GEMINI_API_KEY (the app then reads the photo itself).
const aiOff = await call("POST", "/api/me/timetable/read", { image: "data:image/jpeg;base64,AAAA" }, st);
check("AI photo reading answers 501 when no key is set", aiOff.status === 501, aiOff.json);
check("AI photo reading needs a student sign-in", (await call("POST", "/api/me/timetable/read", { image: "AAAA" })).status === 401);

// Live QR class with real sign-ins: no simulated scans or crowd; a real QR token works.
const cand = (await call("GET", "/api/live/candidates", undefined, fac)).json.find((c: any) => c.canStart);
if (cand) {
  const started = await call("POST", "/api/live/start", { sessionId: cand.session.id, simulateCrowd: true }, fac);
  check("faculty starts a live class", started.status === 200 && !!started.json.token, started.json);
  const fake = await call("POST", "/api/live/scan", { sessionId: cand.session.id, demo: "camera", deviceId: "phone-test-0001" }, st);
  check("simulated scan refused with real sign-ins", fake.status === 400, fake.json);
  const real = await call("POST", "/api/live/scan", { token: started.json.token, deviceId: "phone-test-0001" }, st);
  check("real QR token scan accepted", real.status === 200 && real.json.ok, real.json);
  const byCode = await call("POST", "/api/live/scan", { code: started.json.code, deviceId: "phone-test-0001" }, st);
  check("projector code works too (already marked)", byCode.status === 200 && byCode.json.already, byCode.json);
  const present = (db.prepare("SELECT COUNT(*) AS n FROM attendance WHERE session_id = ? AND mark = 'P'").get(cand.session.id) as any).n;
  check("no simulated students marked", present === 1, present);
} else check("a class can be started", false, "no candidates");

server.close();
console.log(failed ? `\n${failed} failed` : "\nall fresh-start checks passed");
process.exit(failed ? 1 : 0);
