/** A student's own subjects, timetable and hour-by-hour attendance. */
import type { DB } from "../db.ts";
import { bumpVersion, transaction } from "../db.ts";
import { HttpError, badRequest, conflict, notFound, num, obj, str, type Router } from "../http.ts";
import { aiEnabled, readTimetableAi } from "../ai.ts";
import { requireStudent } from "../guards.ts";
import { isIsoDate, iso } from "../lib/dates.ts";
import { PALETTE, myDay, mySubjects, myTimetable } from "../personal.ts";

const MARKS = new Set(["P", "A", "OD", "C"]);

function subjectId(short: string): string {
  return short.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) || "SUB";
}

export function registerPersonal(r: Router, db: DB) {
  const periods = () => (db.prepare('SELECT no, start, "end" AS "end" FROM periods ORDER BY no').all() as { no: number }[]);

  r.get("/api/me/subjects", (ctx) => mySubjects(db, requireStudent(ctx)));

  /** { name, short?, code?, type?, credits?, facultyName?, room?, color?, heldBefore?, attendedBefore? } */
  r.post("/api/me/subjects", (ctx) => {
    const idx = requireStudent(ctx);
    const body = obj(ctx.body);
    const name = str(body, "name", { max: 80 }).trim();
    if (name.length < 2) throw badRequest("Enter the subject name");
    const short = (str(body, "short", { optional: true, max: 12 }).trim() || name.split(/\s+/).map((w) => w[0]).join("").slice(0, 6)).toUpperCase();
    const type = str(body, "type", { optional: true }) || "theory";
    if (type !== "theory" && type !== "lab") throw badRequest('type must be "theory" or "lab"');
    const held = num(body, "heldBefore", { optional: true, min: 0, max: 1000 }) ?? 0;
    const att = num(body, "attendedBefore", { optional: true, min: 0, max: 1000 }) ?? 0;
    if (att > held) throw badRequest("Attended can't be more than held");
    const existing = mySubjects(db, idx);
    if (existing.length >= 20) throw conflict("That's 20 subjects already");
    let id = subjectId(short);
    for (let n = 2; existing.some((s) => s.id === id); n++) id = `${subjectId(short)}${n}`;
    db.prepare(
      `INSERT INTO my_subjects (student_idx, id, name, short, code, type, credits, faculty_name, room, color, base_held, base_attended, ord)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      idx,
      id,
      name,
      short,
      str(body, "code", { optional: true, max: 20 }).trim(),
      type,
      num(body, "credits", { optional: true, min: 0, max: 10 }) ?? 3,
      str(body, "facultyName", { optional: true, max: 80 }).trim(),
      str(body, "room", { optional: true, max: 20 }).trim(),
      str(body, "color", { optional: true, max: 20 }) || PALETTE[existing.length % PALETTE.length],
      held,
      att,
      existing.length,
    );
    bumpVersion();
    return { ok: true, subject: mySubjects(db, idx).find((s) => s.id === id) };
  });

  /** Same fields as POST. */
  r.patch("/api/me/subjects/:id", (ctx) => {
    const idx = requireStudent(ctx);
    const cur = mySubjects(db, idx).find((s) => s.id === ctx.params.id);
    if (!cur) throw notFound("No such subject");
    const body = obj(ctx.body);
    const held = num(body, "heldBefore", { optional: true, min: 0, max: 1000 }) ?? cur.baseHeld;
    const att = num(body, "attendedBefore", { optional: true, min: 0, max: 1000 }) ?? cur.baseAttended;
    if (att > held) throw badRequest("Attended can't be more than held");
    db.prepare(
      `UPDATE my_subjects SET name = ?, short = ?, code = ?, faculty_name = ?, room = ?, color = ?, credits = ?, base_held = ?, base_attended = ?
       WHERE student_idx = ? AND id = ?`,
    ).run(
      str(body, "name", { optional: true, max: 80 }).trim() || cur.name,
      (str(body, "short", { optional: true, max: 12 }).trim() || cur.short).toUpperCase(),
      "code" in body ? str(body, "code", { optional: true, max: 20 }).trim() : cur.code,
      "facultyName" in body ? str(body, "facultyName", { optional: true, max: 80 }).trim() : cur.facultyName,
      "room" in body ? str(body, "room", { optional: true, max: 20 }).trim() : cur.room,
      str(body, "color", { optional: true, max: 20 }) || cur.color,
      num(body, "credits", { optional: true, min: 0, max: 10 }) ?? cur.credits,
      held,
      att,
      idx,
      cur.id,
    );
    bumpVersion();
    return { ok: true, subject: mySubjects(db, idx).find((s) => s.id === cur.id) };
  });

  /** Removes the subject with its timetable slots and marks. */
  r.delete("/api/me/subjects/:id", (ctx) => {
    const idx = requireStudent(ctx);
    if (!mySubjects(db, idx).some((s) => s.id === ctx.params.id)) throw notFound("No such subject");
    transaction(db, () => {
      for (const t of ["my_timetable", "my_attendance", "my_scores"]) db.prepare(`DELETE FROM ${t} WHERE student_idx = ? AND subject_id = ?`).run(idx, ctx.params.id);
      db.prepare("DELETE FROM my_subjects WHERE student_idx = ? AND id = ?").run(idx, ctx.params.id);
    });
    bumpVersion();
    return { ok: true };
  });

  /** Your own marks: { subjectId, component, value | null } (e.g. ct1 = 12.5). */
  r.put("/api/me/scores", (ctx) => {
    const idx = requireStudent(ctx);
    const body = obj(ctx.body);
    const sub = mySubjects(db, idx).find((s) => s.id === str(body, "subjectId"));
    if (!sub) throw notFound("No such subject");
    const key = str(body, "component");
    if (key === "att") throw badRequest("Attendance marks are calculated from your attendance");
    const comp = db.prepare("SELECT max FROM components WHERE type = ? AND key = ?").get(sub.type, key) as { max: number } | undefined;
    if (!comp) throw badRequest(`No component "${key}" for ${sub.type} subjects`);
    if (body.value === null) {
      db.prepare("DELETE FROM my_scores WHERE student_idx = ? AND subject_id = ? AND component = ?").run(idx, sub.id, key);
    } else {
      const v = num(body, "value", { min: 0, max: comp.max })!;
      db.prepare(
        "INSERT INTO my_scores (student_idx, subject_id, component, value) VALUES (?, ?, ?, ?) ON CONFLICT(student_idx, subject_id, component) DO UPDATE SET value = excluded.value",
      ).run(idx, sub.id, key, v);
    }
    bumpVersion();
    return { ok: true };
  });

  r.get("/api/me/scores", (ctx) => {
    const idx = requireStudent(ctx);
    return {
      components: {
        theory: db.prepare("SELECT key, label, max FROM components WHERE type = 'theory' ORDER BY ord").all(),
        lab: db.prepare("SELECT key, label, max FROM components WHERE type = 'lab' ORDER BY ord").all(),
      },
      scores: db.prepare("SELECT subject_id AS subjectId, component, value FROM my_scores WHERE student_idx = ?").all(idx),
    };
  });

  r.get("/api/me/timetable", (ctx) => ({ periods: periods(), slots: myTimetable(db, requireStudent(ctx)) }));

  /**
   * Read a timetable photo with AI: { image: base64 (or data: URL), mime? }.
   * Returns periods, the subject list and each class slot, for the student to
   * check before saving. 501 when no AI key is set (the app then reads it itself).
   */
  const aiUse = new Map<number, number[]>();
  r.post("/api/me/timetable/read", async (ctx) => {
    const idx = requireStudent(ctx);
    if (!aiEnabled()) throw new HttpError(501, "ai_off", "Photo reading by AI isn't set up on this server");
    const now = Date.now();
    const recent = (aiUse.get(idx) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= 20) throw new HttpError(429, "too_many", "That's 20 photos this hour. Try again later.");
    aiUse.set(idx, [...recent, now]);
    const body = obj(ctx.body);
    let image = str(body, "image", { max: 3_900_000 });
    let mime = str(body, "mime", { optional: true }) || "image/jpeg";
    const m = image.match(/^data:([\w/+.-]+);base64,/);
    if (m) {
      mime = m[1];
      image = image.slice(m[0].length);
    }
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) throw badRequest("Send a JPEG, PNG or WebP photo");
    try {
      return { ok: true, ...(await readTimetableAi(image, mime)) };
    } catch (e) {
      console.error("AI timetable read failed:", e instanceof Error ? e.message : e);
      throw new HttpError(502, "ai_failed", "Couldn't read that photo. Try a clearer, straight photo, or fill the grid by hand.");
    }
  });

  /** One slot: { weekday: 1–6, period, subjectId | null }, or many: { slots: [...], replace?: true }. */
  r.put("/api/me/timetable", (ctx) => {
    const idx = requireStudent(ctx);
    const body = obj(ctx.body);
    const ids = new Set(mySubjects(db, idx).map((s) => s.id));
    const nos = new Set(periods().map((p) => p.no));
    const list = Array.isArray(body.slots) ? (body.slots as Record<string, unknown>[]) : [body];
    const clean = list.map((s) => {
      const weekday = Number(s.weekday);
      const period = Number(s.period);
      const sid = s.subjectId === null || s.subjectId === "" ? null : String(s.subjectId);
      if (!(weekday >= 1 && weekday <= 6) || !nos.has(period)) throw badRequest(`Bad slot day ${s.weekday} hour ${s.period}`);
      if (sid && !ids.has(sid)) throw badRequest(`Unknown subject ${sid}`);
      return { weekday, period, sid };
    });
    transaction(db, () => {
      if (body.replace === true) db.prepare("DELETE FROM my_timetable WHERE student_idx = ?").run(idx);
      const up = db.prepare(
        "INSERT INTO my_timetable (student_idx, weekday, period, subject_id) VALUES (?, ?, ?, ?) ON CONFLICT(student_idx, weekday, period) DO UPDATE SET subject_id = excluded.subject_id",
      );
      const del = db.prepare("DELETE FROM my_timetable WHERE student_idx = ? AND weekday = ? AND period = ?");
      for (const s of clean) {
        if (s.sid) up.run(idx, s.weekday, s.period, s.sid);
        else del.run(idx, s.weekday, s.period);
      }
    });
    bumpVersion();
    return { ok: true, slots: myTimetable(db, idx) };
  });

  /** A day's hours to mark: ?date=YYYY-MM-DD (default today). */
  r.get("/api/me/day", (ctx) => {
    const date = ctx.query.get("date") ?? iso(new Date());
    if (!isIsoDate(date)) throw badRequest("date must be YYYY-MM-DD");
    return myDay(db, requireStudent(ctx), date);
  });

  /** Mark an hour: { date, period, mark: "P" | "A" | "OD" | "C" | null } (C = no class; null clears). */
  r.put("/api/me/attendance", (ctx) => {
    const idx = requireStudent(ctx);
    const body = obj(ctx.body);
    const date = str(body, "date");
    if (!isIsoDate(date)) throw badRequest("date must be YYYY-MM-DD");
    if (date > iso(new Date())) throw badRequest("You can't mark a day that hasn't happened yet");
    const period = num(body, "period", { min: 1 })!;
    const day = myDay(db, idx, date);
    const hour = day.hours.find((h) => h.period.no === period);
    if (!hour?.subject) throw badRequest("No class in your timetable at that hour");
    if (body.mark === null) {
      db.prepare("DELETE FROM my_attendance WHERE student_idx = ? AND date = ? AND period = ?").run(idx, date, period);
    } else {
      const mark = str(body, "mark");
      if (!MARKS.has(mark)) throw badRequest('mark must be "P", "A", "OD" or "C"');
      db.prepare(
        `INSERT INTO my_attendance (student_idx, date, period, subject_id, mark) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(student_idx, date, period) DO UPDATE SET mark = excluded.mark, subject_id = excluded.subject_id`,
      ).run(idx, date, period, hour.subject.id, mark);
    }
    bumpVersion();
    return { ok: true, day: myDay(db, idx, date) };
  });
}
