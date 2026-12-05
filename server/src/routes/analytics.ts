/** Section-wide and per-faculty analytics (the "faculty analysis" pages). */
import type { DB } from "../db.ts";
import { badRequest, notFound, type Router, type Ctx } from "../http.ts";
import { anonymiseFor, requireUser } from "../guards.ts";
import { isIsoDate } from "../lib/dates.ts";
import { attendanceVsMarks, base, classByPeriod, classRows, classWeeklyTrend, facultySummary } from "../stats.ts";

function subjectList(ctx: Ctx, db: DB): string[] {
  const b = base(db);
  const raw = ctx.query.get("subjects");
  const ids = raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : b.subjects.map((s) => s.id);
  const unknown = ids.find((id) => !b.subjectById.has(id));
  if (unknown) throw badRequest(`Unknown subject ${unknown}`);
  return ids;
}

export function registerAnalytics(r: Router, db: DB) {
  r.get("/api/subjects", (ctx) => {
    requireUser(ctx);
    return base(db).subjects;
  });

  r.get("/api/faculty", (ctx) => {
    requireUser(ctx);
    return base(db).faculty;
  });

  /** One row per faculty: held/cancelled, class attendance, internal %, defaulters, pass rate. */
  r.get("/api/faculty/summary", (ctx) => {
    requireUser(ctx);
    return facultySummary(base(db));
  });

  /** Everything for one faculty's analysis page. */
  r.get("/api/faculty/:id", (ctx) => {
    const u = requireUser(ctx);
    const b = base(db);
    const summary = facultySummary(b).find((f) => f.faculty.id === ctx.params.id);
    if (!summary) throw notFound(`Unknown faculty ${ctx.params.id}`);
    const ids = summary.subjects.map((s) => s.id);
    const mine =
      u.role === "student"
        ? ((db.prepare("SELECT rating, comment FROM feedback WHERE faculty_id = ? AND student_idx = ?").get(ctx.params.id, Number(u.id)) as
            | { rating: number; comment: string }
            | undefined) ?? null)
        : null;
    const rank = (key: "avgAttendance" | "avgInternalPct") =>
      1 + facultySummary(b).filter((f) => f[key] > summary[key]).length;
    return {
      ...summary,
      weeklyTrend: classWeeklyTrend(b, ids),
      byPeriod: classByPeriod(b, ids),
      correlation: ids.map((id) => ({ subject: id, ...attendanceVsMarks(b, id) })),
      ranks: { attendance: rank("avgAttendance"), internal: rank("avgInternalPct"), of: b.faculty.length },
      yourFeedback: mine,
    };
  });

  /** Class list for a subject (names hidden from students when AUTH_REQUIRED=1). */
  r.get("/api/class/:subjectId", (ctx) => {
    requireUser(ctx);
    const rows = classRows(base(db), ctx.params.subjectId, anonymiseFor(ctx));
    if (!rows) throw notFound(`Unknown subject ${ctx.params.subjectId}`);
    return rows;
  });

  r.get("/api/analytics/class-weekly", (ctx) => {
    requireUser(ctx);
    return classWeeklyTrend(base(db), subjectList(ctx, db));
  });

  r.get("/api/analytics/class-by-period", (ctx) => {
    requireUser(ctx);
    return classByPeriod(base(db), subjectList(ctx, db));
  });

  r.get("/api/analytics/correlation", (ctx) => {
    requireUser(ctx);
    const subject = ctx.query.get("subject") ?? "ALL";
    if (subject !== "ALL" && !base(db).subjectById.has(subject)) throw badRequest(`Unknown subject ${subject}`);
    return attendanceVsMarks(base(db), subject);
  });

  /** Class hours (no per-student marks). Filters: date | from&to, subject, state. */
  r.get("/api/sessions", (ctx) => {
    requireUser(ctx);
    const q = ctx.query;
    const date = q.get("date");
    const from = date ?? q.get("from");
    const to = date ?? q.get("to");
    for (const d of [from, to]) if (d && !isIsoDate(d)) throw badRequest("dates must be YYYY-MM-DD");
    const subject = q.get("subject");
    const state = q.get("state");
    return base(db).sessions.filter(
      (s) => (!from || s.date >= from) && (!to || s.date <= to) && (!subject || s.subject === subject) && (!state || s.state === state),
    );
  });
}
