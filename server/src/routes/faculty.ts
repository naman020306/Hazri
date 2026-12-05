/** Faculty actions: mark a class by hand, cancel/restore it, enter internal marks. */
import type { DB } from "../db.ts";
import { bumpVersion, transaction } from "../db.ts";
import { AUTH_REQUIRED } from "../auth.ts";
import { badRequest, conflict, notFound, obj, str, type Router } from "../http.ts";
import { requireFaculty, requireTeaches, teaches } from "../guards.ts";
import { iso } from "../lib/dates.ts";
import { base } from "../stats.ts";

const MARKS = new Set(["P", "A", "OD"]);

function sessionRow(db: DB, id: string) {
  const s = db.prepare("SELECT id, date, period, subject_id AS subject, state FROM sessions WHERE id = ?").get(id) as
    | { id: string; date: string; period: number; subject: string; state: "held" | "cancelled" | "upcoming" }
    | undefined;
  if (!s) throw notFound(`Unknown session ${id}`);
  return s;
}

function rollMap(db: DB): Map<string, number> {
  return new Map((db.prepare("SELECT idx, roll FROM students").all() as { idx: number; roll: string }[]).map((s) => [s.roll.toUpperCase(), s.idx]));
}

export function registerFaculty(r: Router, db: DB) {
  /** The signed-in faculty's class hours for a day (default today), with present counts. */
  r.get("/api/faculty-me/sessions", (ctx) => {
    const fid = requireFaculty(ctx);
    const b = base(db);
    const date = ctx.query.get("date") ?? iso(new Date());
    const ids = new Set(b.subjects.filter((s) => teaches(fid, s.facultyId)).map((s) => s.id));
    return b.sessions.filter((s) => s.date === date && ids.has(s.subject));
  });

  /** Mark attendance by hand: { marks: { "24CSE001": "P", ... } }. Unlisted students are left as they are. */
  r.put("/api/sessions/:id/attendance", (ctx) => {
    const fid = requireFaculty(ctx);
    const s = sessionRow(db, ctx.params.id);
    requireTeaches(db, fid, s.subject);
    if (s.state === "cancelled") throw conflict("This class was cancelled; restore it first (PATCH state: held)");
    if (AUTH_REQUIRED && s.date > iso(new Date())) throw conflict("Can't mark a class that hasn't happened yet");
    const body = obj(ctx.body);
    const marks = body.marks;
    if (!marks || typeof marks !== "object" || Array.isArray(marks)) throw badRequest('"marks" must be an object of roll -> "P" | "A" | "OD"');
    const rolls = rollMap(db);
    const entries = Object.entries(marks as Record<string, unknown>).map(([roll, mark]) => {
      const idx = rolls.get(roll.toUpperCase());
      if (idx === undefined) throw badRequest(`Unknown roll ${roll}`);
      if (typeof mark !== "string" || !MARKS.has(mark)) throw badRequest(`Mark for ${roll} must be P, A or OD`);
      return [idx, mark] as const;
    });
    const stamp = new Date().toISOString();
    transaction(db, () => {
      db.prepare("UPDATE sessions SET state = 'held' WHERE id = ?").run(s.id);
      const up = db.prepare(
        `INSERT INTO attendance (session_id, student_idx, mark, source, marked_at) VALUES (?, ?, ?, 'faculty', ?)
         ON CONFLICT(session_id, student_idx) DO UPDATE SET mark = excluded.mark, source = 'faculty', marked_at = excluded.marked_at`,
      );
      for (const [idx, mark] of entries) up.run(s.id, idx, mark, stamp);
    });
    bumpVersion();
    return { ok: true, updated: entries.length, session: base(db).sessionById.get(s.id) };
  });

  /** Cancel a class (clears its marks) or restore it: { state: "cancelled" | "held" }. */
  r.patch("/api/sessions/:id", (ctx) => {
    const fid = requireFaculty(ctx);
    const s = sessionRow(db, ctx.params.id);
    requireTeaches(db, fid, s.subject);
    const state = str(obj(ctx.body), "state");
    if (state !== "cancelled" && state !== "held") throw badRequest('state must be "cancelled" or "held"');
    transaction(db, () => {
      if (state === "cancelled") {
        db.prepare("DELETE FROM attendance WHERE session_id = ?").run(s.id);
        db.prepare("DELETE FROM scans WHERE session_id = ?").run(s.id);
        db.prepare("UPDATE live_sessions SET closed_at = COALESCE(closed_at, ?) WHERE session_id = ?").run(new Date().toISOString(), s.id);
      }
      db.prepare("UPDATE sessions SET state = ? WHERE id = ?").run(state, s.id);
    });
    bumpVersion();
    return { ok: true, session: base(db).sessionById.get(s.id) };
  });

  /** Enter one component's marks: { component: "ct2", marks: { "24CSE001": 12.5, ... } }. */
  r.put("/api/subjects/:id/marks", (ctx) => {
    const fid = requireFaculty(ctx);
    const b = base(db);
    const subject = b.subjectById.get(ctx.params.id);
    if (!subject) throw notFound(`Unknown subject ${ctx.params.id}`);
    requireTeaches(db, fid, subject.id);
    const body = obj(ctx.body);
    const key = str(body, "component");
    if (key === "att") throw badRequest("Attendance marks are calculated from attendance, not entered");
    const comp = b.components[subject.type].find((c) => c.key === key);
    if (!comp) throw badRequest(`${subject.short} has no component "${key}"`);
    const marks = body.marks;
    if (!marks || typeof marks !== "object" || Array.isArray(marks)) throw badRequest('"marks" must be an object of roll -> number');
    const rolls = rollMap(db);
    const entries = Object.entries(marks as Record<string, unknown>).map(([roll, v]) => {
      const idx = rolls.get(roll.toUpperCase());
      if (idx === undefined) throw badRequest(`Unknown roll ${roll}`);
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > comp.max || Math.round(v * 2) !== v * 2) {
        throw badRequest(`Mark for ${roll} must be 0–${comp.max} in steps of 0.5`);
      }
      return [idx, v] as const;
    });
    transaction(db, () => {
      const up = db.prepare(
        `INSERT INTO marks (student_idx, subject_id, component, value) VALUES (?, ?, ?, ?)
         ON CONFLICT(student_idx, subject_id, component) DO UPDATE SET value = excluded.value`,
      );
      for (const [idx, v] of entries) up.run(idx, subject.id, comp.key, v);
    });
    bumpVersion();
    return { ok: true, updated: entries.length, subject: subject.id, component: comp };
  });
}
