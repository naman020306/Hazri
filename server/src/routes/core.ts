/** Health, sign-in, config and the one-call snapshot the frontend boots from. */
import type { DB } from "../db.ts";
import { getMeta } from "../db.ts";
import { AUTH_REQUIRED, hashPassword, signToken, verifyPassword, verifyToken } from "../auth.ts";
import { badRequest, conflict, forbidden, obj, str, unauthorized, type Router, type Ctx } from "../http.ts";
import { anonymiseFor, requireUser, targetParam } from "../guards.ts";
import { iso } from "../lib/dates.ts";
import { personalSnapshot } from "../personal.ts";
import { bootstrapAdminEmails, googleClientId, verifyGoogleIdToken } from "../google.ts";
import {
  base,
  classAvgAttendance,
  classRows,
  currentWeek,
  facultySummary,
  pastSemesters,
  projectedSgpa,
  selfMarksSummary,
  selfOf,
  selfOverallRank,
  studentProfile,
} from "../stats.ts";

export function buildConfig(db: DB, studentIdx: number | null) {
  const b = base(db);
  return {
    semester: b.semester,
    student: studentIdx === null ? null : studentProfile(db, studentIdx),
    periods: b.periods,
    faculty: b.faculty,
    subjects: b.subjects,
    timetable: b.timetable,
    holidays: [...b.holidays].map(([date, label]) => ({ date, label })),
    classSize: b.students.length,
    pastSemesters: studentIdx === null ? [] : pastSemesters(db, studentIdx),
    components: b.components,
    internalMax: b.internalMax,
    endSemMax: b.endSemMax,
    grades: b.grades,
  };
}

function cgpa(past: { sgpa: number; credits: number }[], current?: { sgpa: number; credits: number }) {
  const all = current ? [...past, current] : past;
  const credits = all.reduce((a, s) => a + s.credits, 0);
  return credits ? +(all.reduce((a, s) => a + s.sgpa * s.credits, 0) / credits).toFixed(2) : 0;
}

export function marksPayload(db: DB, idx: number) {
  const b = base(db);
  const self = selfOf(db, b, idx);
  const subjects = selfMarksSummary(b, self);
  const sgpa = projectedSgpa(subjects);
  const past = pastSemesters(db, idx);
  const credits = b.subjects.reduce((a, s) => a + s.credits, 0);
  return {
    subjects,
    overallRank: selfOverallRank(b, self),
    classSize: b.students.length,
    projectedSgpa: sgpa,
    pastSemesters: past,
    cgpa: { current: cgpa(past), projected: cgpa(past, { sgpa, credits }) },
  };
}

export function registerCore(r: Router, db: DB) {
  r.get("/api/health", () => ({
    ok: true,
    now: new Date().toISOString(),
    today: iso(new Date()),
    seededAt: getMeta<string>(db, "seededAt") ?? null,
    demo: getMeta<boolean>(db, "autofill") === true,
    authRequired: AUTH_REQUIRED,
  }));

  r.get("/api/routes", () => r.list());

  // ------------------------------------------------------------ auth

  /** What the sign-in screen can offer: Google (if configured) and whether demo shortcuts exist. */
  r.get("/api/auth/config", () => ({
    googleClientId: googleClientId() || null,
    authRequired: AUTH_REQUIRED,
    demoLogins: true,
  }));

  /**
   * Sign in with a Google ID token: { credential }. The verified email must be linked
   * to a student, faculty or admin (admins link emails in the Admin panel), or be in
   * ADMIN_EMAILS, which signs in as the first admin.
   */
  /**
   * Sign-in routes: with { withSnapshot: true } the reply also carries the
   * signed-in person's snapshot, so the app opens without a second request.
   */
  const authPost = (path: string, h: (ctx: Ctx) => unknown) =>
    r.post(path, async (ctx) => {
      const out = (await h(ctx)) as { token?: string } & Record<string, unknown>;
      const wants = !!ctx.body && typeof ctx.body === "object" && (ctx.body as Record<string, unknown>).withSnapshot === true;
      const t = wants && out?.token ? verifyToken(db, out.token) : null;
      return t ? { ...out, snapshot: snapshotFor({ ...ctx, user: { ...t, demo: false } }) } : out;
    });

  authPost("/api/auth/google", async (ctx) => {
    const credential = str(obj(ctx.body), "credential", { max: 4096 });
    let who;
    try {
      who = await verifyGoogleIdToken(credential);
    } catch (e) {
      throw unauthorized(e instanceof Error ? e.message : "Google sign-in failed");
    }
    const admin = db.prepare("SELECT id, name FROM admins WHERE email = ? COLLATE NOCASE").get(who.email) as { id: string; name: string } | undefined;
    if (admin) return { ...signToken(db, "admin", admin.id), user: { role: "admin", id: admin.id, name: admin.name, email: who.email } };
    const fac = db.prepare("SELECT id, name FROM faculty WHERE email = ? COLLATE NOCASE").get(who.email) as { id: string; name: string } | undefined;
    if (fac) return { ...signToken(db, "faculty", fac.id), user: { role: "faculty", id: fac.id, name: fac.name, email: who.email } };
    const st = db.prepare("SELECT idx FROM students WHERE email = ? COLLATE NOCASE").get(who.email) as { idx: number } | undefined;
    if (st) return { ...signToken(db, "student", String(st.idx)), user: { role: "student", ...studentProfile(db, st.idx), email: who.email } };
    if (bootstrapAdminEmails().has(who.email)) {
      const a = db.prepare("SELECT id, name FROM admins ORDER BY id LIMIT 1").get() as { id: string; name: string };
      return { ...signToken(db, "admin", a.id), user: { role: "admin", id: a.id, name: a.name, email: who.email } };
    }
    throw unauthorized(`No Hazri account is linked to ${who.email}. Ask your admin to add this email to your profile.`);
  });

  /**
   * Student self sign-up: { username, name, password }. No permission needed; the account
   * waits in /api/admin/signups until an admin approves it (it then becomes a full student
   * whose roll is the username).
   */
  r.post("/api/auth/signup", (ctx) => {
    const body = obj(ctx.body);
    const username = str(body, "username", { max: 20 }).trim().toUpperCase();
    if (!/^[A-Z0-9_.-]{3,20}$/.test(username)) throw badRequest("Username must be 3–20 letters, digits, . _ or -");
    const name = str(body, "name", { max: 80 }).trim();
    if (name.length < 2) throw badRequest("Enter your full name");
    const password = str(body, "password", { max: 200 });
    if (password.length < 6) throw badRequest("Password needs at least 6 characters");
    const taken =
      db.prepare("SELECT 1 FROM students WHERE roll = ? COLLATE NOCASE").get(username) ||
      db.prepare("SELECT 1 FROM faculty WHERE id = ? COLLATE NOCASE").get(username) ||
      db.prepare("SELECT 1 FROM admins WHERE id = ? COLLATE NOCASE").get(username) ||
      db.prepare("SELECT 1 FROM signups WHERE username = ?").get(username);
    if (taken) throw conflict("That username is taken");
    db.prepare("INSERT INTO signups (username, name, password_hash, created_at) VALUES (?, ?, ?, ?)").run(
      username,
      name,
      hashPassword(password),
      new Date().toISOString(),
    );
    return { ok: true, username, status: "pending", message: "Account created. An admin will approve it soon." };
  });

  authPost("/api/auth/login", (ctx) => {
    const body = obj(ctx.body);
    const id = str(body, "id", { max: 64 }).trim();
    const password = str(body, "password", { max: 200 });
    const student = db.prepare("SELECT idx, password_hash AS hash FROM students WHERE roll = ? COLLATE NOCASE").get(id) as
      | { idx: number; hash: string | null }
      | undefined;
    if (student && verifyPassword(password, student.hash)) {
      return { ...signToken(db, "student", String(student.idx)), user: { role: "student", ...studentProfile(db, student.idx) } };
    }
    const fac = db.prepare("SELECT id, name, password_hash AS hash FROM faculty WHERE id = ? COLLATE NOCASE").get(id) as
      | { id: string; name: string; hash: string | null }
      | undefined;
    if (fac && verifyPassword(password, fac.hash)) {
      return { ...signToken(db, "faculty", fac.id), user: { role: "faculty", id: fac.id, name: fac.name } };
    }
    const admin = db.prepare("SELECT id, name, password_hash AS hash FROM admins WHERE id = ? COLLATE NOCASE").get(id) as
      | { id: string; name: string; hash: string }
      | undefined;
    if (admin && verifyPassword(password, admin.hash)) {
      return { ...signToken(db, "admin", admin.id), user: { role: "admin", id: admin.id, name: admin.name } };
    }
    const pending = db.prepare("SELECT password_hash AS hash FROM signups WHERE username = ?").get(id) as { hash: string } | undefined;
    if (pending && verifyPassword(password, pending.hash)) throw forbidden("Your account is waiting for an admin to approve it");
    throw unauthorized("Wrong ID or password");
  });

  /** Demo mode only: a token for any student/faculty without a password. */
  r.post("/api/auth/demo", (ctx) => {
    if (AUTH_REQUIRED) throw forbidden("Demo sign-in is off (AUTH_REQUIRED=1)");
    const body = obj(ctx.body ?? {});
    const role = str(body, "role", { optional: true }) || "student";
    if (role === "admin") {
      const a = db.prepare("SELECT id, name FROM admins ORDER BY id LIMIT 1").get() as { id: string; name: string };
      return { ...signToken(db, "admin", a.id), user: { role: "admin", id: a.id, name: a.name } };
    }
    if (role === "faculty") {
      const id = str(body, "id", { optional: true }) || "f1";
      const fac = db.prepare("SELECT id, name FROM faculty WHERE id = ?").get(id) as { id: string; name: string } | undefined;
      if (!fac) throw unauthorized(`Unknown faculty ${id}`);
      return { ...signToken(db, "faculty", fac.id), user: { role: "faculty", id: fac.id, name: fac.name } };
    }
    const roll = str(body, "id", { optional: true });
    const row = (roll
      ? db.prepare("SELECT idx FROM students WHERE roll = ? COLLATE NOCASE").get(roll)
      : db.prepare("SELECT idx FROM students WHERE idx = ?").get(getMeta<number>(db, "selfIdx") ?? 0)) as { idx: number } | undefined;
    if (!row) throw unauthorized(`Unknown student ${roll}`);
    return { ...signToken(db, "student", String(row.idx)), user: { role: "student", ...studentProfile(db, row.idx) } };
  });

  r.get("/api/auth/me", (ctx) => {
    const u = requireUser(ctx);
    if (u.role === "student") return { role: u.role, demo: u.demo, profile: studentProfile(db, Number(u.id)) };
    if (u.role === "admin") return { role: u.role, demo: false, profile: db.prepare("SELECT id, name FROM admins WHERE id = ?").get(u.id) };
    const fac = base(db).facultyById.get(u.id);
    return { role: u.role, demo: false, profile: fac, subjects: base(db).subjects.filter((s) => s.facultyId === u.id) };
  });

  // ------------------------------------------------------------ config + snapshot

  r.get("/api/config", (ctx) => {
    const u = requireUser(ctx);
    return buildConfig(db, u.role === "student" ? Number(u.id) : null);
  });

  /**
   * Everything src/data/source.ts exports, in one response, so the frontend
   * can fetch once before its first render and keep its synchronous API.
   */
  r.get("/api/snapshot", (ctx: Ctx) => snapshotFor(ctx));

  function snapshotFor(ctx: Ctx) {
    const u = requireUser(ctx);
    const b = base(db);
    const target = targetParam(ctx, b.semester.targetDefault);
    const now = new Date();
    const todayIso = iso(now);
    const anon = anonymiseFor(ctx);
    // Students see only their own subjects and timetable (personal tracker).
    if (u.role === "student") {
      return personalSnapshot(db, Number(u.id), target, {
        generatedAt: now.toISOString(),
        today: todayIso,
        target,
        demo: getMeta<boolean>(db, "autofill") === true,
        authRequired: AUTH_REQUIRED,
        role: u.role,
      }, now);
    }
    const shared = {
      meta: {
        generatedAt: now.toISOString(),
        today: todayIso,
        target,
        demo: getMeta<boolean>(db, "autofill") === true,
        authRequired: AUTH_REQUIRED,
        role: u.role,
      },
      config: buildConfig(db, null),
      students: b.students.map((st, p) => {
        const hide = anon && st.idx !== anon.anonymiseExcept;
        const a = b.attended[p].reduce((x, y) => x + y, 0);
        const h = b.held.reduce((x, y) => x + y, 0);
        const internal = b.internal[p].reduce((x, y) => x + y, 0);
        return {
          idx: st.idx,
          roll: hide ? "" : st.roll,
          name: hide ? `Student ${p + 1}` : st.name,
          base: h ? +(a / h).toFixed(3) : 1,
          ability: b.subjects.length ? +(internal / (b.subjects.length * b.internalMax)).toFixed(3) : 0,
        };
      }),
      sessions: b.sessions,
      holidayByDate: Object.fromEntries(b.holidays),
      currentWeek: currentWeek(b, now),
      classAvgAttendance: classAvgAttendance(b),
      facultySummary: facultySummary(b),
      classRows: Object.fromEntries(b.subjects.map((s) => [s.id, classRows(b, s.id, anon)])),
    };
    return { ...shared, self: null };
  }

}
