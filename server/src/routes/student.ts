/** The signed-in student's own attendance, margins, marks and leave planner. */
import type { DB } from "../db.ts";
import { bumpVersion } from "../db.ts";
import { badRequest, notFound, num, obj, str, type Router } from "../http.ts";
import { requireStudent, targetParam } from "../guards.ts";
import { addDays, fromIso, isIsoDate, iso } from "../lib/dates.ts";
import {
  base,
  classAvgAttendance,
  currentWeek,
  nextTeachingDay,
  planLeave,
  scheduleFor,
  selfDays,
  selfOf,
  selfPatterns,
  selfSummary,
  selfTotal,
  selfWeeklyTrend,
  studentProfile,
} from "../stats.ts";
import { marksPayload } from "./core.ts";

const MAX_PLAN_DAYS = 60;

export function registerStudent(r: Router, db: DB) {
  r.get("/api/me", (ctx) => studentProfile(db, requireStudent(ctx)));

  /** Per-subject attendance with the 75% margin: canSkip / mustAttend / semester outlook. */
  r.get("/api/me/summary", (ctx) => {
    const idx = requireStudent(ctx);
    const b = base(db);
    const target = targetParam(ctx, b.semester.targetDefault);
    const summary = selfSummary(b, selfOf(db, b, idx), target);
    return {
      target,
      subjects: summary,
      total: selfTotal(summary, target),
      classAvgAttendance: classAvgAttendance(b),
      currentWeek: currentWeek(b),
    };
  });

  r.get("/api/me/trend", (ctx) => {
    const b = base(db);
    return selfWeeklyTrend(b, selfOf(db, b, requireStudent(ctx)));
  });

  /** Hour-wise (by period) and day-wise attendance; ?subject=CD for one subject. */
  r.get("/api/me/patterns", (ctx) => {
    const b = base(db);
    const subject = ctx.query.get("subject") ?? "ALL";
    if (subject !== "ALL" && !b.subjectById.has(subject)) throw badRequest(`Unknown subject ${subject}`);
    return selfPatterns(b, selfOf(db, b, requireStudent(ctx)), subject);
  });

  r.get("/api/me/days", (ctx) => {
    const b = base(db);
    return selfDays(b, selfOf(db, b, requireStudent(ctx)));
  });

  /** One day's timetable, hour by hour, with the session state and your mark. */
  r.get("/api/me/schedule", (ctx) => {
    const b = base(db);
    const date = ctx.query.get("date") ?? iso(new Date());
    if (!isIsoDate(date)) throw badRequest("date must be YYYY-MM-DD");
    return {
      date,
      weekday: fromIso(date).getDay(),
      holiday: b.holidays.get(date) ?? null,
      slots: scheduleFor(b, selfOf(db, b, requireStudent(ctx)), date),
    };
  });

  r.get("/api/me/next-teaching-day", (ctx) => {
    const b = base(db);
    return nextTeachingDay(b, selfOf(db, b, requireStudent(ctx)));
  });

  /** Hour-wise history: every class hour with your mark. Filters: subject, from, to, state. */
  r.get("/api/me/sessions", (ctx) => {
    const b = base(db);
    const self = selfOf(db, b, requireStudent(ctx));
    const subject = ctx.query.get("subject");
    const from = ctx.query.get("from");
    const to = ctx.query.get("to");
    const state = ctx.query.get("state");
    if (from && !isIsoDate(from)) throw badRequest("from must be YYYY-MM-DD");
    if (to && !isIsoDate(to)) throw badRequest("to must be YYYY-MM-DD");
    return b.sessions
      .filter(
        (s) =>
          (!subject || s.subject === subject) && (!from || s.date >= from) && (!to || s.date <= to) && (!state || s.state === state),
      )
      .map((s) => ({ ...s, mark: self.marks.get(s.id) ?? null }));
  });

  /** Leave planner: { dates: [...] } or { from, to }, optional target. */
  r.post("/api/me/plan", (ctx) => {
    const idx = requireStudent(ctx);
    const b = base(db);
    const body = obj(ctx.body);
    const target = targetParam(ctx, b.semester.targetDefault);
    let dates: string[];
    if (Array.isArray(body.dates)) {
      dates = body.dates.map(String);
    } else {
      const from = str(body, "from");
      const to = str(body, "to", { optional: true }) || from;
      if (!isIsoDate(from) || !isIsoDate(to)) throw badRequest("from/to must be YYYY-MM-DD");
      if (to < from) throw badRequest("to is before from");
      dates = [];
      for (let d = fromIso(from); iso(d) <= to; d = addDays(d, 1)) {
        dates.push(iso(d));
        if (dates.length > MAX_PLAN_DAYS) break;
      }
    }
    if (dates.length === 0) throw badRequest("Give at least one date");
    if (dates.length > MAX_PLAN_DAYS) throw badRequest(`Plan at most ${MAX_PLAN_DAYS} days at a time`);
    const bad = dates.find((d) => !isIsoDate(d));
    if (bad) throw badRequest(`Not a date: ${bad}`);
    return planLeave(b, selfOf(db, b, idx), dates, target);
  });

  /** Internal marks per component with class average/high, rank, end-sem requirement per grade, SGPA projection. */
  r.get("/api/me/marks", (ctx) => marksPayload(db, requireStudent(ctx)));

  /** Rate a faculty 1–5 (one rating per student, re-posting replaces it). */
  r.post("/api/faculty/:id/feedback", (ctx) => {
    const idx = requireStudent(ctx);
    const b = base(db);
    if (!b.facultyById.has(ctx.params.id)) throw notFound(`Unknown faculty ${ctx.params.id}`);
    const body = obj(ctx.body);
    const rating = num(body, "rating", { min: 1, max: 5 })!;
    if (!Number.isInteger(rating)) throw badRequest("rating must be a whole number 1–5");
    const comment = str(body, "comment", { optional: true, max: 500 });
    db.prepare(
      `INSERT INTO feedback (faculty_id, student_idx, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(faculty_id, student_idx) DO UPDATE SET rating = excluded.rating, comment = excluded.comment, created_at = excluded.created_at`,
    ).run(ctx.params.id, idx, rating, comment, new Date().toISOString());
    bumpVersion();
    const f = base(db).facultyById.get(ctx.params.id)!;
    return { ok: true, faculty: f.id, rating: f.rating, feedbackCount: f.feedbackCount, yours: rating };
  });
}
