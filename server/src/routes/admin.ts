/**
 * Admin control panel API: everything under /api/admin needs an admin token.
 * (Admins can also use every faculty endpoint, for any subject.)
 *
 *  overview, audit log, export
 *  students   list / detail / add / edit / reset password / remove
 *  faculty    list / add / edit / remove
 *  subjects   add / edit (incl. reassign faculty) / remove
 *  timetable  set or clear a slot  -> future class hours are rebuilt
 *  holidays   add / remove          -> future class hours are rebuilt
 *  settings   semester label, end date, 75% target, internal/end-sem max, demo autofill
 *  marks      full grid per subject; components (CT1, quiz...) add / edit / remove
 *  sessions   per-student marks of one class hour (edit via PUT /api/sessions/:id/attendance)
 *  leaves     medical / on-duty for a student and date (rewrites that day's marks)
 *  devices, feedback, admins
 */
import { randomBytes } from "node:crypto";
import type { DB } from "../db.ts";
import { bumpVersion, getMeta, setMeta, transaction } from "../db.ts";
import { AUTH_REQUIRED, hashPassword } from "../auth.ts";
import { badRequest, conflict, forbidden, notFound, num, obj, str, type Ctx, type Router } from "../http.ts";
import { requireAdmin } from "../guards.ts";
import { isIsoDate, iso } from "../lib/dates.ts";
import { pct } from "../lib/attendance.ts";
import { base, classAvgAttendance, selfMarksSummary, selfOf, selfSummary, selfTotal, studentProfile, type Semester } from "../stats.ts";
import { rebuildUpcoming } from "../schedule.ts";
import { seedDemo } from "../seed/seed.ts";
import { resetClock } from "../clock.ts";

const COLORS = ["#6366f1", "#0ea5e9", "#a855f7", "#f59e0b", "#10b981", "#ec4899", "#06b6d4", "#8b5cf6", "#ef4444", "#84cc16"];

function audit(db: DB, actor: string, action: string, detail: unknown = ""): void {
  db.prepare("INSERT INTO audit_log (at, actor, action, detail) VALUES (?, ?, ?, ?)").run(
    new Date().toISOString(),
    actor,
    action,
    typeof detail === "string" ? detail : JSON.stringify(detail),
  );
}

function bool(o: Record<string, unknown>, key: string): boolean | undefined {
  const v = o[key];
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw badRequest(`"${key}" must be true or false`);
  return v;
}

/** Optional email for Google sign-in: undefined = leave as is, null = unlink. Must be unused by any other account. */
function emailParam(db: DB, o: Record<string, unknown>, self: { table: "students" | "faculty" | "admins"; key: string | number } | null): string | null | undefined {
  if (!("email" in o)) return undefined;
  const v = o.email;
  if (v === null || v === "") return null;
  if (typeof v !== "string" || v.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())) throw badRequest("email must be a valid address");
  const email = v.trim().toLowerCase();
  const owners = [
    ["students", "idx", "SELECT idx AS k FROM students WHERE email = ? COLLATE NOCASE"],
    ["faculty", "id", "SELECT id AS k FROM faculty WHERE email = ? COLLATE NOCASE"],
    ["admins", "id", "SELECT id AS k FROM admins WHERE email = ? COLLATE NOCASE"],
  ] as const;
  for (const [table, , sql] of owners) {
    const row = db.prepare(sql).get(email) as { k: string | number } | undefined;
    if (row && !(self && self.table === table && String(self.key) === String(row.k))) throw conflict(`${email} is already linked to another account`);
  }
  return email;
}

function newPassword(): string {
  return randomBytes(6).toString("base64url");
}

function studentByRoll(db: DB, roll: string) {
  const s = db.prepare("SELECT idx, roll, name, program, section, semester FROM students WHERE roll = ? COLLATE NOCASE").get(roll) as
    | { idx: number; roll: string; name: string; program: string; section: string; semester: number }
    | undefined;
  if (!s) throw notFound(`Unknown roll ${roll}`);
  return s;
}

function initialsOf(name: string): string {
  const parts = name.replace(/^(dr|prof|mr|ms|mrs)\.?\s+/i, "").trim().split(/\s+/);
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function registerAdmin(router: Router, db: DB) {
  // Every /api/admin route checks the role before reading its input.
  const guard = (h: (ctx: Ctx) => unknown) => (ctx: Ctx) => {
    requireAdmin(ctx);
    return h(ctx);
  };
  const r = {
    get: (p: string, h: (ctx: Ctx) => unknown) => router.get(p, guard(h)),
    post: (p: string, h: (ctx: Ctx) => unknown) => router.post(p, guard(h)),
    put: (p: string, h: (ctx: Ctx) => unknown) => router.put(p, guard(h)),
    patch: (p: string, h: (ctx: Ctx) => unknown) => router.patch(p, guard(h)),
    delete: (p: string, h: (ctx: Ctx) => unknown) => router.delete(p, guard(h)),
  };

  /** Run an admin write: check the role, do it, log it, bump the data version. */
  const write = <T>(ctx: Ctx, action: string, fn: (actor: string) => T, detail?: (out: T) => unknown): T => {
    const actor = requireAdmin(ctx);
    const out = transaction(db, () => fn(actor));
    audit(db, actor, action, detail ? detail(out) : ctx.body ?? "");
    bumpVersion();
    return out;
  };

  // ------------------------------------------------------------ overview, audit, export

  r.get("/api/admin/overview", (ctx) => {
    requireAdmin(ctx);
    const b = base(db);
    const target = b.semester.targetDefault;
    const defaulters = b.students.filter((_, p) => b.subjects.some((_s, si) => 100 * b.attended[p][si] < target * b.held[si]));
    const states = { held: 0, cancelled: 0, upcoming: 0 };
    for (const s of b.sessions) states[s.state]++;
    const count = (sql: string) => Number((db.prepare(sql).get() as { n: number }).n);
    return {
      semester: b.semester,
      today: iso(new Date()),
      counts: {
        students: b.students.length,
        faculty: b.faculty.length,
        subjects: b.subjects.length,
        sessions: states,
        holidays: b.holidays.size,
        liveNow: count("SELECT COUNT(*) AS n FROM live_sessions WHERE closed_at IS NULL"),
        devicesBound: count("SELECT COUNT(*) AS n FROM devices"),
        feedback: count("SELECT COUNT(*) AS n FROM feedback"),
      },
      classAvgAttendance: classAvgAttendance(b),
      defaulters: defaulters.length,
      recent: db.prepare("SELECT at, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT 10").all(),
    };
  });

  r.get("/api/admin/audit", (ctx) => {
    requireAdmin(ctx);
    const limit = Math.min(500, Math.max(1, Number(ctx.query.get("limit") ?? 100)));
    return db.prepare("SELECT at, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT ?").all(limit);
  });

  /** Everything, as JSON (no password hashes, secrets or live QR keys). */
  r.get("/api/admin/export", (ctx) => {
    requireAdmin(ctx);
    const all = (sql: string) => db.prepare(sql).all();
    return {
      exportedAt: new Date().toISOString(),
      settings: { semester: getMeta(db, "semester"), grades: getMeta(db, "grades"), internalMax: getMeta(db, "internalMax"), endSemMax: getMeta(db, "endSemMax") },
      students: all("SELECT idx, roll, name, program, section, semester FROM students ORDER BY idx"),
      faculty: all("SELECT id, name, initials, designation, experience, color FROM faculty ORDER BY ord"),
      subjects: all("SELECT id, code, name, short, type, credits, faculty_id, color, room FROM subjects ORDER BY ord"),
      periods: all('SELECT no, start, "end" FROM periods ORDER BY no'),
      timetable: all("SELECT weekday, period, subject_id FROM timetable ORDER BY weekday, period"),
      holidays: all("SELECT date, label FROM holidays ORDER BY date"),
      leaves: all("SELECT student_idx, date, kind, label FROM leaves ORDER BY date"),
      sessions: all("SELECT id, date, period, subject_id, state FROM sessions ORDER BY date, period"),
      attendance: all("SELECT session_id, student_idx, mark, source FROM attendance"),
      components: all("SELECT type, key, label, max FROM components ORDER BY type, ord"),
      marks: all("SELECT student_idx, subject_id, component, value FROM marks"),
      feedback: all("SELECT faculty_id, student_idx, rating, comment, created_at FROM feedback"),
    };
  });

  /** Wipe and regenerate the demo section (admins only when AUTH_REQUIRED=1). */
  router.post("/api/admin/reseed", (ctx) => {
    if (AUTH_REQUIRED) requireAdmin(ctx);
    const result = seedDemo(db, new Date());
    resetClock();
    audit(db, ctx.user?.role === "admin" ? ctx.user.id : "demo", "reseed", result);
    return { ok: true, ...result };
  });

  // ------------------------------------------------------------ students

  r.get("/api/admin/students", (ctx) => {
    requireAdmin(ctx);
    const b = base(db);
    const target = b.semester.targetDefault;
    const extra = new Map(
      (db.prepare("SELECT idx, program, section, semester, email FROM students").all() as { idx: number; program: string; section: string; semester: number; email: string | null }[]).map(
        (s) => [s.idx, s],
      ),
    );
    const bound = new Set((db.prepare("SELECT student_idx AS idx FROM devices").all() as { idx: number }[]).map((d) => d.idx));
    const q = (ctx.query.get("q") ?? "").toLowerCase();
    return b.students
      .map((st, p) => {
        const attended = b.attended[p].reduce((a, v) => a + v, 0);
        const held = b.held.reduce((a, v) => a + v, 0);
        const short = b.subjects.filter((_s, si) => 100 * b.attended[p][si] < target * b.held[si]).map((s) => s.id);
        return {
          ...st,
          ...extra.get(st.idx),
          attended,
          held,
          percent: pct(attended, held),
          internal: b.internal[p].reduce((a, v) => a + v, 0),
          shortIn: short,
          deviceBound: bound.has(st.idx),
        };
      })
      .filter((s) => !q || s.roll.toLowerCase().includes(q) || s.name.toLowerCase().includes(q));
  });

  r.get("/api/admin/students/:roll", (ctx) => {
    requireAdmin(ctx);
    const st = studentByRoll(db, ctx.params.roll);
    const b = base(db);
    const self = selfOf(db, b, st.idx);
    const summary = selfSummary(b, self, b.semester.targetDefault);
    return {
      profile: { ...studentProfile(db, st.idx), idx: st.idx },
      attendance: { subjects: summary, total: selfTotal(summary, b.semester.targetDefault) },
      marks: selfMarksSummary(b, self),
      leaves: db.prepare("SELECT date, kind, label FROM leaves WHERE student_idx = ? ORDER BY date").all(st.idx),
      device: db.prepare("SELECT device_id AS deviceId, bound_at AS boundAt FROM devices WHERE student_idx = ?").get(st.idx) ?? null,
    };
  });

  /**
   * Add a student: { roll, name, password?, program?, section?, semester?, pastClasses? }.
   * Classes already held count as "present" (late admission isn't penalised)
   * unless pastClasses: "absent". Returns the password once if one was generated.
   */
  r.post("/api/admin/students", (ctx) => {
    const body = obj(ctx.body);
    const roll = str(body, "roll", { max: 20 }).trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,20}$/.test(roll)) throw badRequest("roll must be 3–20 letters, digits or dashes");
    const name = str(body, "name", { max: 80 }).trim();
    const given = str(body, "password", { optional: true, max: 200 });
    const password = given || newPassword();
    const past = str(body, "pastClasses", { optional: true }) || "present";
    const email = emailParam(db, body, null) ?? null;
    if (past !== "present" && past !== "absent") throw badRequest('pastClasses must be "present" or "absent"');
    if (db.prepare("SELECT 1 FROM students WHERE roll = ? COLLATE NOCASE").get(roll)) throw conflict(`Roll ${roll} already exists`);
    const ref = db.prepare("SELECT program, section, semester FROM students ORDER BY idx LIMIT 1").get() as
      | { program: string; section: string; semester: number }
      | undefined;
    const program = str(body, "program", { optional: true, max: 60 }) || ref?.program || "B.Tech";
    const section = str(body, "section", { optional: true, max: 20 }) || ref?.section || "A";
    const semester = num(body, "semester", { optional: true, min: 1, max: 12 }) ?? ref?.semester ?? 1;

    const out = write(ctx, "student.add", () => {
      const idx = Number((db.prepare("SELECT COALESCE(MAX(idx), -1) + 1 AS n FROM students").get() as { n: number }).n);
      db.prepare("INSERT INTO students (idx, roll, name, program, section, semester, password_hash, email) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
        idx,
        roll,
        name,
        program,
        section,
        semester,
        hashPassword(password),
        email,
      );
      const backfilled = db
        .prepare(
          `INSERT INTO attendance (session_id, student_idx, mark, source, marked_at)
           SELECT id, ?, ?, 'faculty', ? FROM sessions WHERE state = 'held'`,
        )
        .run(idx, past === "present" ? "P" : "A", new Date().toISOString()).changes;
      return { idx, backfilled: Number(backfilled) };
    }, (o) => ({ roll, name, pastClasses: past, backfilled: o.backfilled }));
    return { ok: true, student: { ...studentProfile(db, out.idx), idx: out.idx }, pastClasses: past, backfilled: out.backfilled, ...(given ? {} : { password }) };
  });

  /** Students who signed up and wait for approval. */
  r.get("/api/admin/signups", () => db.prepare("SELECT username, name, created_at AS createdAt FROM signups ORDER BY created_at").all());

  /** Approve: they become a full student (roll = username, their own password). { pastClasses?: "present" | "absent" } */
  r.post("/api/admin/signups/:username/approve", (ctx) => {
    const s = db.prepare("SELECT username, name, password_hash AS hash FROM signups WHERE username = ?").get(ctx.params.username) as
      | { username: string; name: string; hash: string }
      | undefined;
    if (!s) throw notFound(`No pending sign-up ${ctx.params.username}`);
    if (db.prepare("SELECT 1 FROM students WHERE roll = ? COLLATE NOCASE").get(s.username)) throw conflict(`Roll ${s.username} already exists`);
    const past = (ctx.body && typeof ctx.body === "object" ? (ctx.body as Record<string, unknown>).pastClasses : undefined) ?? "present";
    if (past !== "present" && past !== "absent") throw badRequest('pastClasses must be "present" or "absent"');
    const ref = db.prepare("SELECT program, section, semester FROM students ORDER BY idx LIMIT 1").get() as
      | { program: string; section: string; semester: number }
      | undefined;
    const out = write(ctx, "signup.approve", () => {
      const idx = Number((db.prepare("SELECT COALESCE(MAX(idx), -1) + 1 AS n FROM students").get() as { n: number }).n);
      db.prepare("INSERT INTO students (idx, roll, name, program, section, semester, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        idx, s.username, s.name, ref?.program ?? "B.Tech", ref?.section ?? "A", ref?.semester ?? 1, s.hash,
      );
      db.prepare(
        `INSERT INTO attendance (session_id, student_idx, mark, source, marked_at)
         SELECT id, ?, ?, 'faculty', ? FROM sessions WHERE state = 'held'`,
      ).run(idx, past === "present" ? "P" : "A", new Date().toISOString());
      db.prepare("DELETE FROM signups WHERE username = ?").run(s.username);
      return idx;
    }, () => ({ username: s.username, name: s.name }));
    return { ok: true, student: { ...studentProfile(db, out), idx: out } };
  });

  r.delete("/api/admin/signups/:username", (ctx) => {
    const s = db.prepare("SELECT username FROM signups WHERE username = ?").get(ctx.params.username);
    if (!s) throw notFound(`No pending sign-up ${ctx.params.username}`);
    write(ctx, "signup.reject", () => {
      db.prepare("DELETE FROM signups WHERE username = ?").run(ctx.params.username);
    }, () => ({ username: ctx.params.username }));
    return { ok: true };
  });

  /** Edit: { name?, program?, section?, semester?, password?, resetPassword?: true }. */
  r.patch("/api/admin/students/:roll", (ctx) => {
    const st = studentByRoll(db, ctx.params.roll);
    const body = obj(ctx.body);
    const name = str(body, "name", { optional: true, max: 80 }).trim();
    const program = str(body, "program", { optional: true, max: 60 });
    const section = str(body, "section", { optional: true, max: 20 });
    const semester = num(body, "semester", { optional: true, min: 1, max: 12 });
    let password = str(body, "password", { optional: true, max: 200 });
    if (bool(body, "resetPassword")) password = newPassword();
    const email = emailParam(db, body, { table: "students", key: st.idx });
    write(ctx, "student.edit", () => {
      if (email !== undefined) db.prepare("UPDATE students SET email = ? WHERE idx = ?").run(email, st.idx);
      db.prepare(
        `UPDATE students SET name = COALESCE(?, name), program = COALESCE(?, program), section = COALESCE(?, section),
         semester = COALESCE(?, semester), password_hash = COALESCE(?, password_hash) WHERE idx = ?`,
      ).run(name || null, program || null, section || null, semester ?? null, password ? hashPassword(password) : null, st.idx);
    }, () => ({ roll: st.roll, changed: Object.keys(body).filter((k) => k !== "password") }));
    return { ok: true, student: studentProfile(db, st.idx), ...(bool(body, "resetPassword") ? { password } : {}) };
  });

  r.delete("/api/admin/students/:roll", (ctx) => {
    const st = studentByRoll(db, ctx.params.roll);
    if (st.idx === (getMeta<number>(db, "selfIdx") ?? 0)) throw conflict("That's the demo student the app signs in as; it can't be removed");
    write(ctx, "student.remove", () => {
      for (const t of ["scans", "scan_attempts", "devices", "feedback", "leaves", "past_semesters", "marks", "attendance"]) {
        db.prepare(`DELETE FROM ${t} WHERE student_idx = ?`).run(st.idx);
      }
      db.prepare("DELETE FROM students WHERE idx = ?").run(st.idx);
    }, () => ({ roll: st.roll, name: st.name }));
    return { ok: true, removed: st.roll };
  });

  // ------------------------------------------------------------ faculty

  r.get("/api/admin/faculty", (ctx) => {
    requireAdmin(ctx);
    const b = base(db);
    const emails = new Map((db.prepare("SELECT id, email FROM faculty").all() as { id: string; email: string | null }[]).map((f) => [f.id, f.email]));
    return b.faculty.map((f) => ({ ...f, email: emails.get(f.id) ?? null, subjects: b.subjects.filter((s) => s.facultyId === f.id).map((s) => s.id) }));
  });

  /** { id, name, designation?, experience?, color?, password? } */
  r.post("/api/admin/faculty", (ctx) => {
    const body = obj(ctx.body);
    const id = str(body, "id", { max: 20 }).trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,20}$/.test(id)) throw badRequest("id must be 2–20 lowercase letters, digits, _ or -");
    const name = str(body, "name", { max: 80 }).trim();
    const given = str(body, "password", { optional: true, max: 200 });
    const password = given || newPassword();
    if (db.prepare("SELECT 1 FROM faculty WHERE id = ?").get(id)) throw conflict(`Faculty ${id} already exists`);
    const email = emailParam(db, body, null) ?? null;
    write(ctx, "faculty.add", () => {
      const ord = Number((db.prepare("SELECT COALESCE(MAX(ord), -1) + 1 AS n FROM faculty").get() as { n: number }).n);
      db.prepare(
        `INSERT INTO faculty (id, name, initials, designation, experience, color, rating_base, feedback_base, password_hash, ord)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      ).run(
        id,
        name,
        initialsOf(name),
        str(body, "designation", { optional: true, max: 60 }) || "Assistant Professor",
        num(body, "experience", { optional: true, min: 0, max: 60 }) ?? 0,
        str(body, "color", { optional: true, max: 20 }) || COLORS[ord % COLORS.length],
        hashPassword(password),
        ord,
      );
      if (email) db.prepare("UPDATE faculty SET email = ? WHERE id = ?").run(email, id);
    }, () => ({ id, name }));
    return { ok: true, faculty: base(db).facultyById.get(id), ...(given ? {} : { password }) };
  });

  /** { name?, designation?, experience?, color?, password?, resetPassword? } */
  r.patch("/api/admin/faculty/:id", (ctx) => {
    const id = ctx.params.id;
    if (!db.prepare("SELECT 1 FROM faculty WHERE id = ?").get(id)) throw notFound(`Unknown faculty ${id}`);
    const body = obj(ctx.body);
    const name = str(body, "name", { optional: true, max: 80 }).trim();
    let password = str(body, "password", { optional: true, max: 200 });
    if (bool(body, "resetPassword")) password = newPassword();
    const email = emailParam(db, body, { table: "faculty", key: id });
    write(ctx, "faculty.edit", () => {
      if (email !== undefined) db.prepare("UPDATE faculty SET email = ? WHERE id = ?").run(email, id);
      db.prepare(
        `UPDATE faculty SET name = COALESCE(?, name), initials = COALESCE(?, initials), designation = COALESCE(?, designation),
         experience = COALESCE(?, experience), color = COALESCE(?, color), password_hash = COALESCE(?, password_hash) WHERE id = ?`,
      ).run(
        name || null,
        name ? initialsOf(name) : null,
        str(body, "designation", { optional: true, max: 60 }) || null,
        num(body, "experience", { optional: true, min: 0, max: 60 }) ?? null,
        str(body, "color", { optional: true, max: 20 }) || null,
        password ? hashPassword(password) : null,
        id,
      );
    }, () => ({ id, changed: Object.keys(body).filter((k) => k !== "password") }));
    return { ok: true, faculty: base(db).facultyById.get(id), ...(bool(body, "resetPassword") ? { password } : {}) };
  });

  r.delete("/api/admin/faculty/:id", (ctx) => {
    const id = ctx.params.id;
    if (!db.prepare("SELECT 1 FROM faculty WHERE id = ?").get(id)) throw notFound(`Unknown faculty ${id}`);
    const subjects = db.prepare("SELECT id FROM subjects WHERE faculty_id = ?").all(id) as { id: string }[];
    if (subjects.length) throw conflict(`Reassign or remove their subjects first: ${subjects.map((s) => s.id).join(", ")}`);
    write(ctx, "faculty.remove", () => {
      db.prepare("DELETE FROM feedback WHERE faculty_id = ?").run(id);
      db.prepare("DELETE FROM live_sessions WHERE faculty_id = ?").run(id);
      db.prepare("DELETE FROM faculty WHERE id = ?").run(id);
    }, () => ({ id }));
    return { ok: true, removed: id };
  });

  // ------------------------------------------------------------ subjects

  /** { id, code, name, short?, type: "theory" | "lab", credits, facultyId, room?, color? } */
  r.post("/api/admin/subjects", (ctx) => {
    const body = obj(ctx.body);
    const id = str(body, "id", { max: 8 }).trim().toUpperCase();
    if (!/^[A-Z0-9]{2,8}$/.test(id)) throw badRequest("id must be 2–8 letters or digits (e.g. OS, CNL)");
    if (db.prepare("SELECT 1 FROM subjects WHERE id = ?").get(id)) throw conflict(`Subject ${id} already exists`);
    const type = str(body, "type");
    if (type !== "theory" && type !== "lab") throw badRequest('type must be "theory" or "lab"');
    const facultyId = str(body, "facultyId");
    if (!db.prepare("SELECT 1 FROM faculty WHERE id = ?").get(facultyId)) throw badRequest(`Unknown faculty ${facultyId}`);
    write(ctx, "subject.add", () => {
      const ord = Number((db.prepare("SELECT COALESCE(MAX(ord), -1) + 1 AS n FROM subjects").get() as { n: number }).n);
      db.prepare(
        `INSERT INTO subjects (id, code, name, short, type, credits, faculty_id, color, room, sim_difficulty, ord)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      ).run(
        id,
        str(body, "code", { max: 20 }),
        str(body, "name", { max: 80 }),
        str(body, "short", { optional: true, max: 12 }) || id,
        type,
        num(body, "credits", { min: 0, max: 10 })!,
        facultyId,
        str(body, "color", { optional: true, max: 20 }) || COLORS[ord % COLORS.length],
        str(body, "room", { optional: true, max: 20 }) || "TBA",
        ord,
      );
    }, () => ({ id }));
    return { ok: true, subject: base(db).subjectById.get(id), next: "Give it timetable slots with PUT /api/admin/timetable" };
  });

  /** { code?, name?, short?, credits?, facultyId?, room?, color? } (type can't change) */
  r.patch("/api/admin/subjects/:id", (ctx) => {
    const id = ctx.params.id;
    if (!db.prepare("SELECT 1 FROM subjects WHERE id = ?").get(id)) throw notFound(`Unknown subject ${id}`);
    const body = obj(ctx.body);
    if (body.type !== undefined) throw badRequest("A subject's type can't change (its marks components differ); add a new subject instead");
    const facultyId = str(body, "facultyId", { optional: true });
    if (facultyId && !db.prepare("SELECT 1 FROM faculty WHERE id = ?").get(facultyId)) throw badRequest(`Unknown faculty ${facultyId}`);
    write(ctx, "subject.edit", () => {
      db.prepare(
        `UPDATE subjects SET code = COALESCE(?, code), name = COALESCE(?, name), short = COALESCE(?, short),
         credits = COALESCE(?, credits), faculty_id = COALESCE(?, faculty_id), room = COALESCE(?, room), color = COALESCE(?, color)
         WHERE id = ?`,
      ).run(
        str(body, "code", { optional: true, max: 20 }) || null,
        str(body, "name", { optional: true, max: 80 }) || null,
        str(body, "short", { optional: true, max: 12 }) || null,
        num(body, "credits", { optional: true, min: 0, max: 10 }) ?? null,
        facultyId || null,
        str(body, "room", { optional: true, max: 20 }) || null,
        str(body, "color", { optional: true, max: 20 }) || null,
        id,
      );
    }, () => ({ id, changed: Object.keys(body) }));
    return { ok: true, subject: base(db).subjectById.get(id) };
  });

  /** Removes the subject with its timetable slots, class hours, attendance and marks. ?force=1 once classes were held. */
  r.delete("/api/admin/subjects/:id", (ctx) => {
    const id = ctx.params.id;
    if (!db.prepare("SELECT 1 FROM subjects WHERE id = ?").get(id)) throw notFound(`Unknown subject ${id}`);
    const held = Number((db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE subject_id = ? AND state = 'held'").get(id) as { n: number }).n);
    if (held && ctx.query.get("force") !== "1") throw conflict(`${id} has ${held} held class hours with attendance; repeat with ?force=1 to delete them all`);
    write(ctx, "subject.remove", () => {
      db.prepare("DELETE FROM timetable WHERE subject_id = ?").run(id);
      db.prepare("DELETE FROM sessions WHERE subject_id = ?").run(id);
      db.prepare("DELETE FROM marks WHERE subject_id = ?").run(id);
      db.prepare("DELETE FROM subjects WHERE id = ?").run(id);
    }, () => ({ id, heldHoursDeleted: held }));
    return { ok: true, removed: id, heldHoursDeleted: held };
  });

  // ------------------------------------------------------------ timetable + holidays

  r.get("/api/admin/timetable", (ctx) => {
    requireAdmin(ctx);
    const b = base(db);
    return { periods: b.periods, timetable: b.timetable };
  });

  /** Set or clear one slot: { weekday: 1–6, period, subjectId | null }. Future class hours follow. */
  r.put("/api/admin/timetable", (ctx) => {
    const body = obj(ctx.body);
    const weekday = num(body, "weekday", { min: 1, max: 6 })!;
    const period = num(body, "period", { min: 1 })!;
    if (!db.prepare("SELECT 1 FROM periods WHERE no = ?").get(period)) throw badRequest(`Unknown period ${period}`);
    const subjectId = body.subjectId === null ? null : str(body, "subjectId");
    if (subjectId && !db.prepare("SELECT 1 FROM subjects WHERE id = ?").get(subjectId)) throw badRequest(`Unknown subject ${subjectId}`);
    let rebuilt = { removed: 0, added: 0 };
    write(ctx, "timetable.set", () => {
      if (subjectId) {
        db.prepare(
          "INSERT INTO timetable (weekday, period, subject_id) VALUES (?, ?, ?) ON CONFLICT(weekday, period) DO UPDATE SET subject_id = excluded.subject_id",
        ).run(weekday, period, subjectId);
      } else {
        db.prepare("DELETE FROM timetable WHERE weekday = ? AND period = ?").run(weekday, period);
      }
      rebuilt = rebuildUpcoming(db);
    });
    return { ok: true, timetable: base(db).timetable, upcoming: rebuilt };
  });

  r.get("/api/admin/holidays", (ctx) => {
    requireAdmin(ctx);
    return db.prepare("SELECT date, label FROM holidays ORDER BY date").all();
  });

  /** { date, label }: classes that day (not yet started) disappear. */
  r.post("/api/admin/holidays", (ctx) => {
    const body = obj(ctx.body);
    const date = str(body, "date");
    if (!isIsoDate(date)) throw badRequest("date must be YYYY-MM-DD");
    const label = str(body, "label", { max: 60 });
    let rebuilt = { removed: 0, added: 0 };
    write(ctx, "holiday.add", () => {
      db.prepare("INSERT INTO holidays (date, label) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET label = excluded.label").run(date, label);
      rebuilt = rebuildUpcoming(db);
    });
    return { ok: true, date, label, upcoming: rebuilt, note: date < iso(new Date()) ? "Past classes on that date were already taken and are kept" : undefined };
  });

  r.delete("/api/admin/holidays/:date", (ctx) => {
    const date = ctx.params.date;
    if (!db.prepare("SELECT 1 FROM holidays WHERE date = ?").get(date)) throw notFound(`No holiday on ${date}`);
    let rebuilt = { removed: 0, added: 0 };
    write(ctx, "holiday.remove", () => {
      db.prepare("DELETE FROM holidays WHERE date = ?").run(date);
      rebuilt = rebuildUpcoming(db);
    });
    return { ok: true, removed: date, upcoming: rebuilt };
  });

  // ------------------------------------------------------------ settings

  r.get("/api/admin/settings", (ctx) => {
    requireAdmin(ctx);
    return {
      semester: getMeta(db, "semester"),
      internalMax: getMeta(db, "internalMax"),
      endSemMax: getMeta(db, "endSemMax"),
      grades: getMeta(db, "grades"),
      autofill: getMeta<boolean>(db, "autofill") === true,
    };
  });

  /** { label?, end?, endSemStart?, targetDefault?, internalMax?, endSemMax?, autofill? } */
  r.patch("/api/admin/settings", (ctx) => {
    const body = obj(ctx.body);
    const sem = { ...getMeta<Semester>(db, "semester")! };
    const label = str(body, "label", { optional: true, max: 40 });
    const end = str(body, "end", { optional: true });
    const endSemStart = str(body, "endSemStart", { optional: true });
    for (const [k, v] of [["end", end], ["endSemStart", endSemStart]] as const) if (v && !isIsoDate(v)) throw badRequest(`${k} must be YYYY-MM-DD`);
    if (end && end <= sem.start) throw badRequest("end must be after the semester start");
    const target = num(body, "targetDefault", { optional: true, min: 1, max: 100 });
    const internalMax = num(body, "internalMax", { optional: true, min: 1, max: 1000 });
    const endSemMax = num(body, "endSemMax", { optional: true, min: 0, max: 1000 });
    const autofill = bool(body, "autofill");
    let rebuilt: { removed: number; added: number } | null = null;
    write(ctx, "settings.edit", () => {
      if (label) sem.label = label;
      if (endSemStart) sem.endSemStart = endSemStart;
      if (target !== undefined) sem.targetDefault = target;
      if (end) {
        sem.end = end;
        const days = Math.round((Date.parse(end) - Date.parse(sem.start)) / 86_400_000) + 1;
        sem.totalWeeks = Math.ceil(days / 7);
      }
      setMeta(db, "semester", sem);
      if (internalMax !== undefined) setMeta(db, "internalMax", internalMax);
      if (endSemMax !== undefined) setMeta(db, "endSemMax", endSemMax);
      if (autofill !== undefined) setMeta(db, "autofill", autofill);
      if (end) rebuilt = rebuildUpcoming(db);
    });
    return { ok: true, semester: sem, upcoming: rebuilt };
  });

  // ------------------------------------------------------------ marks + components

  /** Full marks grid for one subject: every student x every component. */
  r.get("/api/admin/marks/:subjectId", (ctx) => {
    requireAdmin(ctx);
    const b = base(db);
    const si = b.subjectIndex.get(ctx.params.subjectId);
    if (si === undefined) throw notFound(`Unknown subject ${ctx.params.subjectId}`);
    const subject = b.subjects[si];
    const components = b.components[subject.type];
    return {
      subject,
      components,
      internalMax: b.internalMax,
      rows: b.students.map((st, p) => ({
        roll: st.roll,
        name: st.name,
        values: Object.fromEntries(components.map((c) => [c.key, b.marks[p][si].get(c.key) ?? null])),
        internal: b.internal[p][si],
      })),
      edit: "PUT /api/subjects/:id/marks { component, marks: { roll: value } }",
    };
  });

  /** { type: "theory" | "lab", key, label, max } */
  r.post("/api/admin/components", (ctx) => {
    const body = obj(ctx.body);
    const type = str(body, "type");
    if (type !== "theory" && type !== "lab") throw badRequest('type must be "theory" or "lab"');
    const key = str(body, "key", { max: 12 }).trim().toLowerCase();
    if (!/^[a-z0-9]{2,12}$/.test(key)) throw badRequest("key must be 2–12 lowercase letters or digits");
    if (db.prepare("SELECT 1 FROM components WHERE type = ? AND key = ?").get(type, key)) throw conflict(`${type} already has "${key}"`);
    const label = str(body, "label", { max: 40 });
    const max = num(body, "max", { min: 0.5, max: 1000 })!;
    write(ctx, "component.add", () => {
      const ord = Number((db.prepare("SELECT COALESCE(MAX(ord), -1) + 1 AS n FROM components WHERE type = ?").get(type) as { n: number }).n);
      db.prepare("INSERT INTO components (type, key, label, max, ord) VALUES (?, ?, ?, ?, ?)").run(type, key, label, max, ord);
    }, () => ({ type, key, label, max }));
    return { ok: true, components: base(db).components[type] };
  });

  /** { label?, max? } — max can't drop below a mark already given. */
  r.patch("/api/admin/components/:type/:key", (ctx) => {
    const { type, key } = ctx.params;
    if (!db.prepare("SELECT 1 FROM components WHERE type = ? AND key = ?").get(type, key)) throw notFound(`No ${type} component "${key}"`);
    const body = obj(ctx.body);
    const max = num(body, "max", { optional: true, min: 0.5, max: 1000 });
    if (max !== undefined) {
      const top = (db
        .prepare("SELECT MAX(m.value) AS top FROM marks m JOIN subjects s ON s.id = m.subject_id WHERE s.type = ? AND m.component = ?")
        .get(type, key) as { top: number | null }).top;
      if (top !== null && top > max) throw conflict(`Someone already has ${top}; max can't go below that`);
    }
    write(ctx, "component.edit", () => {
      db.prepare("UPDATE components SET label = COALESCE(?, label), max = COALESCE(?, max) WHERE type = ? AND key = ?").run(
        str(body, "label", { optional: true, max: 40 }) || null,
        max ?? null,
        type,
        key,
      );
    }, () => ({ type, key, ...body }));
    return { ok: true, components: base(db).components[type as "theory" | "lab"] };
  });

  /** Removes the component and every mark given for it. */
  r.delete("/api/admin/components/:type/:key", (ctx) => {
    const { type, key } = ctx.params;
    if (!db.prepare("SELECT 1 FROM components WHERE type = ? AND key = ?").get(type, key)) throw notFound(`No ${type} component "${key}"`);
    let removedMarks = 0;
    write(ctx, "component.remove", () => {
      removedMarks = Number(
        db.prepare("DELETE FROM marks WHERE component = ? AND subject_id IN (SELECT id FROM subjects WHERE type = ?)").run(key, type).changes,
      );
      db.prepare("DELETE FROM components WHERE type = ? AND key = ?").run(type, key);
    }, () => ({ type, key }));
    return { ok: true, removedMarks };
  });

  // ------------------------------------------------------------ class hours, leaves

  /** Every student's mark for one class hour (edit with PUT /api/sessions/:id/attendance, cancel with PATCH /api/sessions/:id). */
  r.get("/api/admin/sessions/:id", (ctx) => {
    requireAdmin(ctx);
    const s = base(db).sessionById.get(ctx.params.id);
    if (!s) throw notFound(`Unknown session ${ctx.params.id}`);
    return {
      session: s,
      marks: db
        .prepare(
          `SELECT st.roll, st.name, a.mark, a.source FROM students st
           LEFT JOIN attendance a ON a.student_idx = st.idx AND a.session_id = ? ORDER BY st.roll`,
        )
        .all(s.id),
    };
  });

  r.get("/api/admin/leaves", (ctx) => {
    requireAdmin(ctx);
    return db
      .prepare("SELECT st.roll, st.name, l.date, l.kind, l.label FROM leaves l JOIN students st ON st.idx = l.student_idx ORDER BY l.date DESC")
      .all();
  });

  /** { roll, date, kind: "od" | "medical", label }. On-duty turns that day's absences into OD. */
  r.post("/api/admin/leaves", (ctx) => {
    const body = obj(ctx.body);
    const st = studentByRoll(db, str(body, "roll"));
    const date = str(body, "date");
    if (!isIsoDate(date)) throw badRequest("date must be YYYY-MM-DD");
    const kind = str(body, "kind");
    if (kind !== "od" && kind !== "medical") throw badRequest('kind must be "od" or "medical"');
    const label = str(body, "label", { optional: true, max: 60 }) || (kind === "od" ? "On duty" : "Medical leave");
    let changed = 0;
    write(ctx, "leave.add", () => {
      db.prepare(
        "INSERT INTO leaves (student_idx, date, kind, label) VALUES (?, ?, ?, ?) ON CONFLICT(student_idx, date) DO UPDATE SET kind = excluded.kind, label = excluded.label",
      ).run(st.idx, date, kind, label);
      if (kind === "od") {
        changed = Number(
          db
            .prepare(
              `UPDATE attendance SET mark = 'OD', source = 'leave' WHERE student_idx = ? AND mark = 'A'
               AND session_id IN (SELECT id FROM sessions WHERE date = ? AND state = 'held')`,
            )
            .run(st.idx, date).changes,
        );
      }
    }, () => ({ roll: st.roll, date, kind }));
    return { ok: true, roll: st.roll, date, kind, label, marksChanged: changed };
  });

  /** Removes the leave; OD marks it created go back to absent. */
  r.delete("/api/admin/leaves/:roll/:date", (ctx) => {
    const st = studentByRoll(db, ctx.params.roll);
    const date = ctx.params.date;
    const leave = db.prepare("SELECT kind FROM leaves WHERE student_idx = ? AND date = ?").get(st.idx, date) as { kind: string } | undefined;
    if (!leave) throw notFound(`${st.roll} has no leave on ${date}`);
    let changed = 0;
    write(ctx, "leave.remove", () => {
      db.prepare("DELETE FROM leaves WHERE student_idx = ? AND date = ?").run(st.idx, date);
      changed = Number(
        db
          .prepare(
            `UPDATE attendance SET mark = 'A', source = 'faculty' WHERE student_idx = ? AND mark = 'OD' AND source = 'leave'
             AND session_id IN (SELECT id FROM sessions WHERE date = ?)`,
          )
          .run(st.idx, date).changes,
      );
    }, () => ({ roll: st.roll, date }));
    return { ok: true, marksChanged: changed };
  });

  // ------------------------------------------------------------ devices, feedback, admins

  r.get("/api/admin/devices", (ctx) => {
    requireAdmin(ctx);
    return db
      .prepare("SELECT st.roll, st.name, d.device_id AS deviceId, d.bound_at AS boundAt FROM devices d JOIN students st ON st.idx = d.student_idx ORDER BY d.bound_at DESC")
      .all();
  });

  r.get("/api/admin/feedback", (ctx) => {
    requireAdmin(ctx);
    return db
      .prepare(
        `SELECT f.faculty_id AS facultyId, fa.name AS faculty, st.roll, f.rating, f.comment, f.created_at AS at
         FROM feedback f JOIN faculty fa ON fa.id = f.faculty_id JOIN students st ON st.idx = f.student_idx ORDER BY f.created_at DESC`,
      )
      .all();
  });

  r.get("/api/admin/admins", (ctx) => {
    requireAdmin(ctx);
    return db.prepare("SELECT id, name, email FROM admins ORDER BY id").all();
  });

  /** { id, name, password } */
  r.post("/api/admin/admins", (ctx) => {
    const body = obj(ctx.body);
    const id = str(body, "id", { max: 30 }).trim().toLowerCase();
    if (!/^[a-z0-9_.-]{3,30}$/.test(id)) throw badRequest("id must be 3–30 lowercase letters, digits, _ . or -");
    if (db.prepare("SELECT 1 FROM admins WHERE id = ?").get(id)) throw conflict(`Admin ${id} already exists`);
    const password = str(body, "password", { max: 200 });
    if (password.length < 8) throw badRequest("Admin passwords need at least 8 characters");
    const email = emailParam(db, body, null) ?? null;
    write(ctx, "admin.add", () => {
      db.prepare("INSERT INTO admins (id, name, password_hash, email) VALUES (?, ?, ?, ?)").run(id, str(body, "name", { max: 60 }), hashPassword(password), email);
    }, () => ({ id }));
    return { ok: true, id };
  });

  /** Change a password and/or the linked Google email: { password?, email? }. */
  r.patch("/api/admin/admins/:id", (ctx) => {
    const id = ctx.params.id;
    if (!db.prepare("SELECT 1 FROM admins WHERE id = ?").get(id)) throw notFound(`Unknown admin ${id}`);
    const body = obj(ctx.body);
    const password = str(body, "password", { optional: true, max: 200 });
    if (password && password.length < 8) throw badRequest("Admin passwords need at least 8 characters");
    const email = emailParam(db, body, { table: "admins", key: id });
    if (!password && email === undefined) throw badRequest("Send a password and/or an email");
    write(ctx, "admin.edit", () => {
      if (password) db.prepare("UPDATE admins SET password_hash = ? WHERE id = ?").run(hashPassword(password), id);
      if (email !== undefined) db.prepare("UPDATE admins SET email = ? WHERE id = ?").run(email, id);
    }, () => ({ id, email: email ?? undefined }));
    return { ok: true };
  });

  r.delete("/api/admin/admins/:id", (ctx) => {
    const me = requireAdmin(ctx);
    const id = ctx.params.id;
    if (id === me) throw forbidden("You can't remove yourself");
    if (!db.prepare("SELECT 1 FROM admins WHERE id = ?").get(id)) throw notFound(`Unknown admin ${id}`);
    write(ctx, "admin.remove", () => {
      db.prepare("DELETE FROM admins WHERE id = ?").run(id);
    }, () => ({ id }));
    return { ok: true, removed: id };
  });
}
