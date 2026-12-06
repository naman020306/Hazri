/**
 * Proxy-proof QR attendance.
 *
 *  Faculty  POST /api/live/start  -> the class hour goes live. The faculty
 *           phone's location becomes the geofence centre. Each hour gets its
 *           own secret.
 *           GET  /api/live/:id    -> live roster + the current QR token/code
 *           (poll it; the code rotates every rotateSeconds).
 *           POST /api/live/:id/end -> everyone who didn't scan is absent.
 *  Student  GET  /api/live/open   -> classes taking attendance right now.
 *           POST /api/live/scan   -> { token } from the QR, or { code } typed
 *           from the projector, plus deviceId and location. Five checks run in
 *           order (token fresh, class open, phone bound to this student, inside
 *           the geofence, not already marked) and the response lists each, so
 *           the UI can show exactly which one failed. Rejections are logged
 *           and shown to faculty as "blocked".
 *
 * A QR token is `<sessionId>.<window>.<hmac>`; the typed code is 6 characters
 * from the same HMAC. A code is accepted until GRACE after it leaves the
 * screen, which leaves time for camera -> browser -> location fix but not
 * for a photo forwarded to someone at the hostel.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { DB } from "../db.ts";
import { bumpVersion, transaction } from "../db.ts";
import { HttpError, badRequest, conflict, notFound, num, obj, sendJson, str, type Router } from "../http.ts";
import { requireFaculty, requireStudent, requireTeaches, requireUser, teaches } from "../guards.ts";
import { addDays, iso, minutesNow, toMinutes } from "../lib/dates.ts";
import { base } from "../stats.ts";
import { advanceCrowd, type LiveRow } from "../crowd.ts";
import { mySubjects } from "../personal.ts";
import { AUTH_REQUIRED } from "../auth.ts";

const DEFAULT_ROTATE_S = 10;
/** A code still counts this long after it leaves the screen. */
const GRACE_MS = Number(process.env.QR_GRACE_S ?? 20) * 1000;
/** Typed codes are recognised this far back, so an old one reads "expired", not "unknown". */
const LOOKBACK_MS = 5 * 60_000;
const STRICT = process.env.QR_STRICT === "1";
/**
 * Demo helpers (simulated scans, a simulated class crowd) only exist in demo mode.
 * With real sign-ins (AUTH_REQUIRED=1) attendance needs a real QR or projector code,
 * and no simulated students are ever marked.
 */
const DEMO_SCANS = !STRICT && !AUTH_REQUIRED;
const DEFAULT_RADIUS_M = Number(process.env.GEOFENCE_RADIUS_M ?? 60);
const CAMPUS =
  process.env.CAMPUS_LAT && process.env.CAMPUS_LNG ? { lat: Number(process.env.CAMPUS_LAT), lng: Number(process.env.CAMPUS_LNG) } : null;
/** GPS error we give the benefit of the doubt for. */
const MAX_ACCURACY_ALLOWANCE_M = 30;
const OPEN_EARLY_MIN = 10;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
/** Demo "try from the hostel": this far north of the class. */
const DEMO_FAR_M = 412;
const DEMO_POINT = { lat: 28.6139, lng: 77.209 };

type CheckKey = "token" | "session" | "device" | "location" | "duplicate";
type Check = { key: CheckKey; ok: boolean; detail: string };

function hmac(live: LiveRow, msg: string): Buffer {
  return createHmac("sha256", Buffer.from(live.secret, "base64url")).update(msg).digest();
}

function sign(live: LiveRow, window: number): string {
  return hmac(live, `${live.session_id}.${window}`).toString("base64url").slice(0, 22);
}

function codeFor(live: LiveRow, window: number): string {
  const h = hmac(live, `code.${live.session_id}.${window}`);
  let out = "";
  for (let i = 0; i < 6; i++) out += CODE_ALPHABET[h[i] % CODE_ALPHABET.length];
  return out;
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function tokenFor(live: LiveRow, nowMs = Date.now()) {
  const window = Math.floor(nowMs / live.rotate_ms);
  return {
    token: `${live.session_id}.${window}.${sign(live, window)}`,
    code: codeFor(live, window),
    window,
    rotateMs: live.rotate_ms,
    /** when this code leaves the screen */
    expiresAt: new Date((window + 1) * live.rotate_ms).toISOString(),
    /** last moment a scan of this code is accepted */
    acceptedUntil: new Date((window + 1) * live.rotate_ms + GRACE_MS).toISOString(),
    serverNow: new Date(nowMs).toISOString(),
  };
}

function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function liveRow(db: DB, sessionId: string): LiveRow | undefined {
  return db.prepare("SELECT * FROM live_sessions WHERE session_id = ?").get(sessionId) as LiveRow | undefined;
}

function sessionWithPeriod(db: DB, id: string) {
  const s = db
    .prepare(
      `SELECT s.id, s.date, s.period, s.subject_id AS subject, s.state, p.start, p."end" AS "end"
       FROM sessions s JOIN periods p ON p.no = s.period WHERE s.id = ?`,
    )
    .get(id) as { id: string; date: string; period: number; subject: string; state: string; start: string; end: string } | undefined;
  if (!s) throw notFound(`Unknown session ${id}`);
  return s;
}

function isOpen(live: LiveRow | undefined, s: { date: string; end: string }, now: Date): boolean {
  if (!live || live.closed_at) return false;
  const today = iso(now);
  // A live hour closes by itself when its period ends.
  return s.date > today || (s.date === today && minutesNow(now) < toMinutes(s.end));
}

function geofence(live: LiveRow) {
  return { lat: live.lat, lng: live.lng, radiusM: live.radius_m, located: live.lat !== null };
}

function roster(db: DB, sessionId: string) {
  const scans = (
    db
      .prepare(
        `SELECT sc.student_idx AS idx, st.roll, st.name, sc.at, sc.distance_m AS distanceM, sc.device_id AS device
         FROM scans sc JOIN students st ON st.idx = sc.student_idx
         WHERE sc.session_id = ? ORDER BY sc.at`,
      )
      .all(sessionId) as { idx: number; roll: string; name: string; at: string; distanceM: number | null; device: string }[]
  ).map(({ device, ...s }) => ({ ...s, simulated: device.startsWith("sim-") }));
  const attempts = (
    db
      .prepare(
        `SELECT a.student_idx AS idx, st.roll, st.name, a.at, a.check_key AS checkKey, a.reason, a.detail, a.simulated
         FROM scan_attempts a LEFT JOIN students st ON st.idx = a.student_idx
         WHERE a.session_id = ? ORDER BY a.at DESC LIMIT 200`,
      )
      .all(sessionId) as {
      idx: number | null;
      roll: string | null;
      name: string | null;
      at: string;
      checkKey: CheckKey;
      reason: string;
      detail: string;
      simulated: number;
    }[]
  ).map(({ checkKey, simulated, ...a }) => ({ ...a, check: checkKey, simulated: simulated === 1 }));
  const blocked = (db.prepare("SELECT COUNT(*) AS n FROM scan_attempts WHERE session_id = ?").get(sessionId) as { n: number }).n;
  return { scans, attempts, blocked: Number(blocked) };
}

function logAttempt(db: DB, sessionId: string, idx: number, check: CheckKey, reason: string, detail: string): void {
  db.prepare(
    "INSERT INTO scan_attempts (session_id, student_idx, check_key, reason, detail, simulated, sim_key, at) VALUES (?, ?, ?, ?, ?, 0, NULL, ?)",
  ).run(sessionId, idx, check, reason, detail, new Date().toISOString());
}

/** Which open live class a typed code belongs to, and for which time window. */
function matchCode(db: DB, code: string, nowMs: number): { live: LiveRow; window: number } | null {
  for (const live of db.prepare("SELECT * FROM live_sessions WHERE closed_at IS NULL").all() as unknown as LiveRow[]) {
    const current = Math.floor(nowMs / live.rotate_ms);
    const back = Math.ceil(LOOKBACK_MS / live.rotate_ms);
    for (let w = current; w >= current - back; w--) if (codeFor(live, w) === code) return { live, window: w };
  }
  return null;
}

export function registerLive(r: Router, db: DB) {
  // Specific paths first: "/api/live/:id" would otherwise swallow them.

  /** Classes taking attendance right now (for the student's scan screen). */
  r.get("/api/live/open", (ctx) => {
    requireUser(ctx);
    const b = base(db);
    const now = new Date();
    return (
      db
        .prepare(
          `SELECT l.*, s.date, s.period, s.subject_id AS subject, p.start, p."end" AS "end"
           FROM live_sessions l JOIN sessions s ON s.id = l.session_id JOIN periods p ON p.no = s.period
           WHERE l.closed_at IS NULL ORDER BY l.opened_at DESC`,
        )
        .all() as unknown as (LiveRow & { date: string; period: number; subject: string; start: string; end: string })[]
    )
      .filter((l) => isOpen(l, l, now))
      .map((l) => ({
        sessionId: l.session_id,
        date: l.date,
        subject: b.subjectById.get(l.subject),
        period: { no: l.period, start: l.start, end: l.end },
        openedAt: l.opened_at,
        rotateMs: l.rotate_ms,
        geofence: { radiusM: l.radius_m, located: l.lat !== null },
      }));
  });

  /** Class hours the signed-in faculty can take live: today's, plus the next 7 days in demo mode. */
  r.get("/api/live/candidates", (ctx) => {
    const fid = requireFaculty(ctx);
    const b = base(db);
    const now = new Date();
    const today = iso(now);
    const until = iso(addDays(now, STRICT ? 0 : 7));
    const ids = new Set(b.subjects.filter((s) => teaches(fid, s.facultyId)).map((s) => s.id));
    return b.sessions
      .filter((s) => ids.has(s.subject) && s.date >= today && s.date <= until && s.state !== "cancelled")
      .map((s) => {
        const p = b.periods.find((x) => x.no === s.period)!;
        const live = liveRow(db, s.id);
        return {
          session: s,
          subject: b.subjectById.get(s.subject),
          period: p,
          live: isOpen(live, { date: s.date, end: p.end }, now),
          canStart: s.state === "upcoming" || (s.state === "held" && !!live),
        };
      })
      .filter((c) => !(c.session.date === today && toMinutes(c.period.end) <= minutesNow(now)));
  });

  r.post("/api/live/start", (ctx) => {
    const fid = requireFaculty(ctx);
    const body = obj(ctx.body);
    const sessionId = str(body, "sessionId");
    const lat = num(body, "lat", { optional: true, min: -90, max: 90 });
    const lng = num(body, "lng", { optional: true, min: -180, max: 180 });
    const radiusM = num(body, "radiusM", { optional: true, min: 10, max: 1000 }) ?? DEFAULT_RADIUS_M;
    const rotateS = num(body, "rotateSeconds", { optional: true, min: 5, max: 60 }) ?? DEFAULT_ROTATE_S;
    // Ignored outside demo mode, so a real class never gets simulated attendance.
    const simulate = body.simulateCrowd === true && DEMO_SCANS;
    if ((lat === undefined) !== (lng === undefined)) throw badRequest("Send both lat and lng, or neither");

    const s = sessionWithPeriod(db, sessionId);
    requireTeaches(db, fid, s.subject);
    if (s.state === "cancelled") throw conflict("This class is cancelled");
    const now = new Date();
    const today = iso(now);
    const existing = liveRow(db, s.id);
    if (s.state === "held" && !existing) throw conflict("This class is already marked");
    if (STRICT) {
      const m = minutesNow(now);
      if (s.date !== today || m < toMinutes(s.start) - OPEN_EARLY_MIN || m >= toMinutes(s.end)) {
        throw conflict(`QR can be opened from ${OPEN_EARLY_MIN} min before the period until it ends`);
      }
    } else if (s.date < today || s.date > iso(addDays(now, 7))) {
      throw conflict("Pick a class from today or the next 7 days");
    } else if (s.date === today && minutesNow(now) >= toMinutes(s.end)) {
      throw conflict("This period has already ended");
    }

    const centre = lat !== undefined && lng !== undefined ? { lat, lng } : CAMPUS;
    transaction(db, () => {
      db.prepare("UPDATE sessions SET state = 'held' WHERE id = ?").run(s.id);
      db.prepare(
        `INSERT INTO live_sessions (session_id, faculty_id, secret, opened_at, closed_at, lat, lng, radius_m, rotate_ms, simulate)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET closed_at = NULL, opened_at = excluded.opened_at, lat = excluded.lat,
           lng = excluded.lng, radius_m = excluded.radius_m, rotate_ms = excluded.rotate_ms, simulate = excluded.simulate`,
      ).run(
        s.id,
        // an admin starts it on behalf of the subject's faculty
        base(db).subjectById.get(s.subject)!.facultyId,
        randomBytes(24).toString("base64url"),
        now.toISOString(),
        centre?.lat ?? null,
        centre?.lng ?? null,
        radiusM,
        Math.round(rotateS * 1000),
        simulate ? 1 : 0,
      );
    });
    bumpVersion();
    const live = liveRow(db, s.id)!;
    return {
      ok: true,
      sessionId: s.id,
      date: s.date,
      subject: base(db).subjectById.get(s.subject),
      period: { no: s.period, start: s.start, end: s.end },
      geofence: geofence(live),
      simulate,
      ...tokenFor(live),
    };
  });

  /** Just the current QR token/code (the roster below also carries it). */
  r.get("/api/live/:id/token", (ctx) => {
    const fid = requireFaculty(ctx);
    const s = sessionWithPeriod(db, ctx.params.id);
    requireTeaches(db, fid, s.subject);
    const live = liveRow(db, s.id);
    if (!isOpen(live, s, new Date())) throw conflict("This class is not live");
    return tokenFor(live!);
  });

  /** Live roster for the faculty screen, with the current code so one poll does both. */
  r.get("/api/live/:id", (ctx) => {
    const fid = requireFaculty(ctx);
    const s = sessionWithPeriod(db, ctx.params.id);
    requireTeaches(db, fid, s.subject);
    let live = liveRow(db, s.id);
    if (!live) throw notFound("This class was never taken live");
    const now = new Date();
    advanceCrowd(db, live, now.getTime());
    live = liveRow(db, s.id)!;
    const b = base(db);
    const counts = db.prepare("SELECT mark, COUNT(*) AS n FROM attendance WHERE session_id = ? GROUP BY mark").all(s.id) as {
      mark: string;
      n: number;
    }[];
    const count = (m: string) => Number(counts.find((c) => c.mark === m)?.n ?? 0);
    const open = isOpen(live, s, now);
    return {
      sessionId: s.id,
      date: s.date,
      subject: b.subjectById.get(s.subject),
      period: { no: s.period, start: s.start, end: s.end },
      open,
      openedAt: live.opened_at,
      closedAt: live.closed_at,
      geofence: geofence(live),
      rotateMs: live.rotate_ms,
      simulate: live.simulate === 1,
      classSize: b.students.length,
      present: count("P") + count("OD"),
      absent: count("A"),
      ...roster(db, s.id),
      current: open ? tokenFor(live, now.getTime()) : null,
      serverNow: now.toISOString(),
    };
  });

  /** Close the hour: everyone who didn't scan is marked absent (approved leave respected). */
  r.post("/api/live/:id/end", (ctx) => {
    const fid = requireFaculty(ctx);
    const s = sessionWithPeriod(db, ctx.params.id);
    requireTeaches(db, fid, s.subject);
    const live = liveRow(db, s.id);
    if (!live) throw notFound("This class was never taken live");
    advanceCrowd(db, live, Date.now());
    const stamp = new Date().toISOString();
    transaction(db, () => {
      db.prepare(
        `INSERT OR IGNORE INTO attendance (session_id, student_idx, mark, source, marked_at)
         SELECT ?, st.idx,
                CASE l.kind WHEN 'od' THEN 'OD' ELSE 'A' END,
                CASE WHEN l.kind IS NULL THEN 'auto' ELSE 'leave' END, ?
         FROM students st LEFT JOIN leaves l ON l.student_idx = st.idx AND l.date = ?`,
      ).run(s.id, stamp, s.date);
      db.prepare("UPDATE live_sessions SET closed_at = COALESCE(closed_at, ?) WHERE session_id = ?").run(stamp, s.id);
    });
    bumpVersion();
    const b = base(db);
    const session = b.sessionById.get(s.id)!;
    const absentees = db
      .prepare(
        `SELECT st.idx, st.roll, st.name FROM attendance a JOIN students st ON st.idx = a.student_idx
         WHERE a.session_id = ? AND a.mark = 'A' ORDER BY st.roll`,
      )
      .all(s.id) as { idx: number; roll: string; name: string }[];
    return {
      ok: true,
      session,
      present: session.present,
      absent: absentees.length,
      classSize: b.students.length,
      absentees,
      ...roster(db, s.id),
    };
  });

  /**
   * Student scan: { token } (camera) or { code } (typed), plus deviceId,
   * lat/lng/accuracy. In demo mode, { sessionId, demo: "camera" | "screenshot"
   * | "far" } stands in for a real camera, a forwarded photo, or a phone at
   * the hostel. Those inputs are simulated, but the checks are the real ones.
   */
  r.post("/api/live/scan", (ctx) => {
    const idx = requireStudent(ctx);
    const body = obj(ctx.body);
    const deviceId = str(body, "deviceId", { max: 128 }).trim();
    if (deviceId.length < 8) throw badRequest("deviceId must be a stable random id of at least 8 characters");
    let lat = num(body, "lat", { optional: true, min: -90, max: 90 });
    let lng = num(body, "lng", { optional: true, min: -180, max: 180 });
    let accuracy = num(body, "accuracy", { optional: true, min: 0 }) ?? 0;
    const nowMs = Date.now();
    const now = new Date(nowMs);

    const checks: Check[] = [];
    let live: LiveRow | undefined;
    const fail: (key: CheckKey, detail: string, reason: string) => never = (key, detail, reason) => {
      checks.push({ key, ok: false, detail });
      if (live) logAttempt(db, live.session_id, idx, key, reason, detail);
      throw Object.assign(new HttpError(422, "scan_rejected", reason), {
        body: { ok: false, reason, checks, sessionId: live?.session_id ?? null },
      });
    };

    // 1. Token / code: signed for an open class and fresh.
    let win: number;
    let demo: "camera" | "screenshot" | "far" | null = null;
    if (typeof body.token === "string" && body.token.trim()) {
      const [sessionId, windowStr, sig] = body.token.trim().split(".");
      live = sessionId ? liveRow(db, sessionId) : undefined;
      if (!live || !sig || !/^\d+$/.test(windowStr ?? "")) {
        live = undefined;
        return fail("token", "Not a Hazri QR code", "Invalid QR code");
      }
      win = Number(windowStr);
      if (!safeEqual(sign(live, win), sig)) return fail("token", "QR signature doesn't match", "Invalid QR code");
    } else if (typeof body.code === "string" && body.code.trim()) {
      const code = body.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
      const match = code.length === 6 ? matchCode(db, code, nowMs) : null;
      if (!match) return fail("token", "No live class has this code", "Wrong or expired code");
      live = match.live;
      win = match.window;
    } else if (DEMO_SCANS && typeof body.sessionId === "string" && typeof body.demo === "string") {
      if (body.demo !== "camera" && body.demo !== "screenshot" && body.demo !== "far") throw badRequest('demo must be "camera", "screenshot" or "far"');
      demo = body.demo;
      live = liveRow(db, body.sessionId);
      if (!live) throw notFound("That class isn't live");
      const current = Math.floor(nowMs / live.rotate_ms);
      // A photo forwarded to a friend: the code they finally scan is ~40 s old.
      win = demo === "screenshot" ? current - Math.ceil((GRACE_MS + 20_000) / live.rotate_ms) - 1 : current;
    } else {
      throw badRequest('Send "token" (from the QR) or "code" (typed from the projector)');
    }
    const current = Math.floor(nowMs / live.rotate_ms);
    const ageS = Math.max(0, Math.round((nowMs - win * live.rotate_ms) / 1000));
    if (win > current) return fail("token", "QR isn't valid yet", "Invalid QR code");
    if (nowMs - (win + 1) * live.rotate_ms > GRACE_MS) {
      return fail("token", `QR is ${ageS} s old; it changes every ${live.rotate_ms / 1000} s`, "QR code expired — scan the one on screen now");
    }
    checks.push({ key: "token", ok: true, detail: `Fresh (${ageS} s old)` });

    // 2. The class is still taking attendance.
    const s = sessionWithPeriod(db, live.session_id);
    advanceCrowd(db, live, nowMs);
    const b = base(db);
    const subj = b.subjectById.get(s.subject)!;
    if (!isOpen(live, s, now)) return fail("session", `${subj.short} · hour ${s.period} is closed`, "This class is no longer taking attendance");
    checks.push({ key: "session", ok: true, detail: `${subj.short} · hour ${s.period} is live` });

    // 3. Device binding: one phone per student, one student per phone.
    const byDevice = db.prepare("SELECT student_idx AS idx FROM devices WHERE device_id = ?").get(deviceId) as { idx: number } | undefined;
    const byStudent = db.prepare("SELECT device_id AS id FROM devices WHERE student_idx = ?").get(idx) as { id: string } | undefined;
    if (byDevice && byDevice.idx !== idx) {
      return fail("device", "This phone is registered to another student", "Proxy blocked: this phone already marks attendance for someone else");
    }
    if (byStudent && byStudent.id !== deviceId) {
      return fail("device", "Your account is bound to a different phone", "Use the phone you registered with (ask faculty to reset it)");
    }
    const firstBind = !byStudent;
    checks.push({ key: "device", ok: true, detail: firstBind ? "Phone registered to you on this scan" : "Your registered phone" });

    // 4. Geofence around the faculty's phone (or campus).
    let centre = live.lat !== null && live.lng !== null ? { lat: live.lat, lng: live.lng } : null;
    if (demo === "far") {
      centre = centre ?? (lat !== undefined && lng !== undefined ? { lat, lng } : DEMO_POINT);
      lat = centre.lat + DEMO_FAR_M / 111_320;
      lng = centre.lng;
      accuracy = 8;
    }
    let distanceM: number | null = null;
    if (centre) {
      if (lat === undefined || lng === undefined) return fail("location", "Location permission is needed", "Turn on location and scan again");
      distanceM = Math.round(haversineM(centre, { lat, lng }));
      const allowance = Math.min(accuracy, MAX_ACCURACY_ALLOWANCE_M);
      const detail = `${distanceM} m from class (limit ${live.radius_m} m)`;
      if (distanceM - allowance > live.radius_m) return fail("location", detail, "You're outside the classroom");
      checks.push({ key: "location", ok: true, detail });
    } else if (STRICT) {
      return fail("location", "Class has no location set", "Faculty must start the class with location on");
    } else {
      checks.push({ key: "location", ok: true, detail: "Not required for this class" });
    }

    // 5. Not already marked.
    const existing = db.prepare("SELECT mark FROM attendance WHERE session_id = ? AND student_idx = ?").get(s.id, idx) as
      | { mark: string }
      | undefined;
    const info = { sessionId: s.id, date: s.date, subject: subj, period: { no: s.period, start: s.start, end: s.end }, distanceM, demo };
    if (existing && existing.mark !== "A") {
      checks.push({ key: "duplicate", ok: true, detail: "Already marked present" });
      return { ok: true, already: true, mark: existing.mark, checks, ...info };
    }
    checks.push({ key: "duplicate", ok: true, detail: "First scan for this class" });

    const stamp = now.toISOString();
    transaction(db, () => {
      if (firstBind) db.prepare("INSERT INTO devices (device_id, student_idx, bound_at) VALUES (?, ?, ?)").run(deviceId, idx, stamp);
      db.prepare(
        `INSERT INTO attendance (session_id, student_idx, mark, source, marked_at) VALUES (?, ?, 'P', 'qr', ?)
         ON CONFLICT(session_id, student_idx) DO UPDATE SET mark = 'P', source = 'qr', marked_at = excluded.marked_at`,
      ).run(s.id, idx, stamp);
      db.prepare(
        `INSERT INTO scans (session_id, student_idx, device_id, lat, lng, distance_m, at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, student_idx) DO NOTHING`,
      ).run(s.id, idx, deviceId, lat ?? null, lng ?? null, distanceM, stamp);
      // The student's own tracker counts it too, when they have this subject.
      const mine = personalSubjectFor(db, idx, subj);
      if (mine) {
        db.prepare(
          `INSERT INTO my_attendance (student_idx, date, period, subject_id, mark) VALUES (?, ?, ?, ?, 'P')
           ON CONFLICT(student_idx, date, period) DO UPDATE SET mark = 'P', subject_id = excluded.subject_id`,
        ).run(idx, s.date, s.period, mine);
      }
    });
    bumpVersion();
    return { ok: true, already: false, mark: "P", markedAt: stamp, checks, ...info };
  });

  /** Faculty: free a student's phone binding (lost/changed phone). */
  r.post("/api/devices/reset", (ctx) => {
    requireFaculty(ctx);
    const roll = str(obj(ctx.body), "roll");
    const st = db.prepare("SELECT idx FROM students WHERE roll = ? COLLATE NOCASE").get(roll) as { idx: number } | undefined;
    if (!st) throw notFound(`Unknown roll ${roll}`);
    const res = db.prepare("DELETE FROM devices WHERE student_idx = ?").run(st.idx);
    return { ok: true, removed: Number(res.changes) };
  });
}

const normKey = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The student's own subject for a class subject: same code, else same name, else same short name. */
function personalSubjectFor(db: DB, idx: number, subj: { code: string; name: string; short: string; type: string }): string | null {
  const list = mySubjects(db, idx);
  const byType = (xs: typeof list) => xs.find((x) => x.type === subj.type) ?? xs[0];
  const code = normKey(subj.code ?? "");
  const hit =
    (code && byType(list.filter((x) => x.code && normKey(x.code) === code))) ||
    list.find((x) => normKey(x.name) === normKey(subj.name)) ||
    list.find((x) => normKey(x.short) === normKey(subj.short));
  return hit ? hit.id : null;
}

/** Lets app.ts send the 422 body that a rejected scan attaches. */
export function sendScanRejection(res: Parameters<typeof sendJson>[0], err: HttpError & { body?: unknown }): boolean {
  if (err.code !== "scan_rejected" || !err.body) return false;
  sendJson(res, 422, err.body);
  return true;
}
