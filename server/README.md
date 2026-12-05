# Hazri API

Backend for the Hazri smart-attendance frontend in this repo. It stores the
section's class hours, hour-wise attendance, internal marks and faculty
feedback in SQLite, and serves the same shapes the frontend's mock
(`src/data/generate.ts`) produces, plus the things a mock can't do: sign-in,
proxy-proof QR attendance, faculty marking, marks entry and a leave planner.

- **Zero runtime dependencies.** Node's built-in `node:http` and `node:sqlite`,
  TypeScript run directly by Node (type stripping). Needs Node 22.18+ (built on 26).
- **Same numbers as the mock.** A fresh database is seeded by a port of the
  frontend's generator; `npm run parity` checks 10,000+ values agree.
- **Keeps itself current.** Class hours that end with nobody marking them are
  filled by the same simulation (demo only), and hours a faculty took live
  are closed with everyone who didn't scan marked absent.

## Run it

```powershell
cd server
npm run dev        # http://localhost:4000/api, restarts on file changes
```

In another terminal, `npm run dev` in the repo root starts Vite on :5173. Vite
already proxies `/api` to `:4000`.

### How the frontend uses it

`src/data/source.ts` fetches `GET /api/snapshot` once, before the first
render (top-level await). If that works, every data name the pages import
(`SELF_SUMMARY`, `SESSIONS`, `FACULTY_SUMMARY`...) comes from the API. If it
doesn't (no backend, as on a static Vercel deploy), the app quietly uses its
built-in mock, which has the same names and the same numbers.

| Frontend env | Effect |
|---|---|
| (nothing) | Same-origin `/api`: the Vite proxy in dev, or this server when it serves `dist/` |
| `VITE_API_URL=https://…` | API on another host; set `CORS_ORIGIN` here to the app's origin |
| `VITE_DATA=mock` | Never call the API |

`source.ts` also exports these:
- `DATA_SOURCE` (`"api"` or `"mock"`) and `DATA_NOTE` (why it's on the mock)
- `refreshData()` re-fetches after a scan or a closed class
- `useDataVersion()` re-renders a component when that happens

The live QR client is `live` in `src/data/api.ts`.

If the frontend has been built (`npm run build` in the root, giving `dist/`),
the API server also serves it, so `http://localhost:4000` is the whole app
from one process. That is the setup to deploy. On Render, for example, the
build command is `npm install && npm run build`, the start command is
`node server/src/index.ts`, and Node must be 22.18 or later. Free instances
have a throwaway disk, so a demo database reseeds itself on every restart.

| Script | What it does |
|---|---|
| `npm run dev` / `npm start` | API on `PORT` (default 4000); seeds `data/hazri.db` on first run |
| `npm run seed` | Wipe and regenerate the demo section relative to today |
| `npm run smoke` | Boots the API on an in-memory DB and checks 125 behaviours end to end |
| `npm run parity` | Compares the backend with the frontend mock, value by value |
| `npm run typecheck` | `tsc` over server code |

### Environment

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `4000` | |
| `DB_PATH` | `server/data/hazri.db` | `:memory:` for throwaway runs |
| `APP_TZ` | `Asia/Kolkata` | All "today", week and period logic uses this zone |
| `AUTH_REQUIRED` | off | `1` = every call needs a token, students see classmates anonymised, QR rules are strict |
| `AUTH_SECRET` | generated, kept in DB | Token signing key |
| `CORS_ORIGIN` | `*` | Set to the frontend origin in production |
| `GEOFENCE_RADIUS_M` | `60` | Default QR geofence radius |
| `CAMPUS_LAT`, `CAMPUS_LNG` | unset | Fallback geofence centre when the faculty starts a class without location |
| `QR_GRACE_S` | `20` | How long a QR code/typed code is still accepted after it leaves the screen |
| `QR_STRICT` | off | Strict QR timing without requiring auth |
| `DEMO_STUDENT_PASSWORD`, `DEMO_FACULTY_PASSWORD` | `student123`, `faculty123` | Seeded demo passwords |
| `GOOGLE_CLIENT_ID` | unset | OAuth Web client ID; enables Continue with Google |
| `ADMIN_EMAILS` | unset | Google emails that may sign in as the admin |
| `ADMIN_PASSWORD` | `admin123` | Password of the `admin` account created when no admin exists. Change it in production |

### Demo mode vs real mode

By default the server is in **demo mode**: a request with no token acts as
the demo student (Naman, `24CSE042`), like the mock. Faculty actions always
need a faculty token. Get one with `POST /api/auth/demo {"role":"faculty","id":"f2"}`,
or sign in with an ID and password. Demo IDs are the student rolls
(`24CSE001` … `24CSE060`) and faculty `f1` … `f6`; passwords are in the table above.

With `AUTH_REQUIRED=1` the demo shortcuts are off, students only see
their own records (classmates in class lists become "Student N"), and QR codes
can only be opened from 10 minutes before a period until it ends.

## Sign-in and Google

The frontend opens on a sign-in page whenever it's talking to this API: password sign-in
(student roll, faculty id or admin id), **Continue with Google**, and one-click demo accounts.
Each role only sees its own pages (students: their attendance, planner, marks and QR scan;
faculty: Live QR and analytics; admins: everything faculty see plus the Admin panel).

Google sign-in:
1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an OAuth client ID of type **Web
   application**. Add your site origins under *Authorized JavaScript origins*, e.g. `http://localhost:5173` and
   `https://hazri.vercel.app`.
2. Give the server that client ID as `GOOGLE_CLIENT_ID` (it's public, not a secret). The Google button appears
   automatically.
3. Link people to their Google email: in the Admin panel use the @ button on a student or faculty row, or
   `PATCH /api/admin/students/:roll { "email": "…" }`. Emails in `ADMIN_EMAILS` (comma-separated) sign in as
   the admin.

`POST /api/auth/google { credential }` verifies the Google ID token (RS256 signature against Google's published
keys, audience = your client ID, issuer, expiry, verified email) without any SDK.

## Deploying on Vercel

`vercel.json` runs `npm run build:vercel`, which writes Vercel's Build Output: the Vite site as static files and
the whole API bundled into one Node function serving `/api/*` (`scripts/build-vercel.mjs`,
`server/src/vercel.ts`). On Vercel, sign-in is required by default (`AUTH_REQUIRED=1`).

Know the limits of a serverless demo: each function instance keeps its own SQLite file in `/tmp`, seeded with
the demo section on a cold start. Changes (scans, marks, admin edits) last only as long as that instance does,
and two instances don't share them. For real use, run the server on a host with a disk (Render, Railway, a VPS),
or move storage to a hosted database. Set `AUTH_SECRET` in the Vercel project for anything beyond a demo.

## Conventions

- JSON in and out. Dates are `YYYY-MM-DD` local dates; timestamps are ISO.
- Errors: `{ "error": { "code", "message", "details?" } }` with 400 / 401 / 403 / 404 / 405 / 409.
  The one exception is a rejected QR scan (422), described below.
- `Authorization: Bearer <token>` (tokens last 7 days).
- `?target=80` works on any summary/snapshot/plan call; the default is the semester's `targetDefault` (75).
- `percent` fields are unrounded, as in the mock, so the UI formats them. Chart series (`weeklyTrend`, `patterns`, class trends) come rounded to one decimal, also as in the mock.

## Endpoints

### Boot: one call for the whole UI

`GET /api/snapshot` returns everything `src/data/source.ts` exports, so the
frontend can fetch once before the first render and keep its synchronous API:

| Snapshot field | `source.ts` name |
|---|---|
| `config.semester` (dates as `YYYY-MM-DD`) | `SEMESTER` |
| `config.student` | `STUDENT` |
| `config.periods`, `config.subjects`, `config.faculty`, `config.timetable` | `PERIODS`, `SUBJECTS`, `FACULTY`, `TIMETABLE` (`SUBJECT_BY_ID` / `FACULTY_BY_ID` derive from them) |
| `config.classSize`, `config.internalMax`, `config.endSemMax`, `config.grades`, `config.components.theory/lab`, `config.pastSemesters` | `CLASS_SIZE`, `INTERNAL_MAX`, `END_SEM_MAX`, `GRADES`, `THEORY_COMPONENTS` / `LAB_COMPONENTS`, `PAST_SEMESTERS` |
| `students` | `STUDENTS` (`base` = observed attendance rate, `ability` = observed internal %) |
| `sessions` | `SESSIONS` |
| `holidayByDate` | `HOLIDAY_BY_DATE` |
| `currentWeek` | `CURRENT_WEEK` |
| `classAvgAttendance` | `CLASS_AVG_ATTENDANCE` |
| `facultySummary` | `FACULTY_SUMMARY` |
| `classRows[subjectId]` | `classRows(subjectId)` |
| `self.marks` (`sessionId → "P" \| "A" \| "OD"`) | `SELF_MARKS` |
| `self.summary`, `self.total` | `SELF_SUMMARY`, `SELF_TOTAL` (each also carries `margin`, below) |
| `self.marksSummary`, `self.overallRank` | `SELF_MARKS_SUMMARY`, `SELF_OVERALL_RANK` |
| `self.weeklyTrend`, `self.patterns[ALL \| subjectId]`, `self.days` | `selfWeeklyTrend()`, `selfPatterns()`, `selfDays()` |
| `self.today`, `self.nextTeachingDay` | `scheduleFor(TODAY)`, `nextTeachingDay()` |
| `meta.generatedAt` / `meta.today` | `NOW` / `TODAY` |

`classWeeklyTrend`, `classByPeriod`, `scheduleFor`, `correlation` and
`gradeFor` are pure functions of the data above, so the frontend can keep
running them locally on the snapshot.

On `Faculty`, `engagement` and `cancelRate` are **measured** (this faculty's
attendance vs the section average; share of their hours cancelled), and on
`Subject`, `difficulty` is the subject's internal average vs the overall
average. In the mock these were simulation knobs.

**Margin object.** It is on every `self.summary[]`, `self.total` and
`/api/me/summary` row, and uses the same maths as `src/lib/attendance.ts`:

```jsonc
// Software Engineering in the demo: 30 of 39 hours = 76.9%
"margin": {
  "target": 75,
  "canSkip": 1,            // classes you can miss in a row now and stay ≥ target
  "mustAttend": 0,         // classes to attend in a row to get back to target (null if impossible)
  "standing": "edge",      // safe | edge (<3 skips left) | short
  "outlook": {             // the rest of the semester
    "remaining": 9, "needFromRemaining": 6, "canMiss": 3, "possible": true,
    "bestPossible": 81.25, "projectedAtCurrentRate": 77.08
  }
}
```

### Student (`/api/me/*`, the signed-in or demo student)

| Method | Path | Returns |
|---|---|---|
| GET | `/api/me` | Profile (`STUDENT` shape) |
| GET | `/api/me/summary?target=` | `{ target, subjects: SubjectSummary[], total, classAvgAttendance, currentWeek }` |
| GET | `/api/me/trend` | Weekly cumulative / weekly % |
| GET | `/api/me/patterns?subject=ALL\|CD` | Hour-wise (`byPeriod`) and day-wise (`byDay`) attendance |
| GET | `/api/me/days` | `[{ date, attended, held, total }]` for the heatmap |
| GET | `/api/me/schedule?date=` | `{ date, weekday, holiday, slots: ScheduleSlot[] }`: one day hour by hour, with your mark |
| GET | `/api/me/next-teaching-day` | `{ date, isToday }` |
| GET | `/api/me/sessions?subject=&from=&to=&state=` | Hour-wise history: every class hour plus your `mark` |
| POST | `/api/me/plan` | Leave planner, below |
| GET | `/api/me/marks` | `{ subjects: SubjectMarks[], overallRank, classSize, projectedSgpa, pastSemesters, cgpa: { current, projected } }` |
| POST | `/api/faculty/:id/feedback` | `{ rating: 1–5, comment? }`: one rating per student; posting again replaces it |

`SubjectMarks` matches the mock's. Each row also has `graded`, and each subject has two more fields:

- `endSemNeeded`: `[{ grade, point, need, possible }]`, the end-sem marks (out of 50) needed for each grade.
- `projected`: `{ total, grade, point }`, assuming the end-sem paper goes as well as the internals did.

**Leave planner.** `POST /api/me/plan` takes `{ "from": "2026-12-07", "to": "2026-12-08" }`
or `{ "dates": ["2026-12-07", "2026-12-11"] }`, plus an optional `target`:

```jsonc
{
  "dates": ["2026-12-07", "2026-12-08"], "noClassDates": [], "totalMissed": 11, "target": 75,
  "verdict": "unsafe",     // safe | recoverable (dips below, can climb back) | unsafe (can't finish ≥ target)
  "subjects": [{
    "subject": { "id": "CN", "short": "CN", "name": "…", "color": "#0ea5e9" },
    "missed": 2,
    "now":         { "attended": 44, "held": 61, "percent": 72.1 },
    "afterLeave":  { "attended": 44, "held": 63, "percent": 69.8, "canSkip": 0, "mustAttend": 13, "standing": "short",
                     "outlook": { "remaining": 10, "needFromRemaining": 11, "canMiss": 0, "possible": false, "bestPossible": 74.0, … } },
    "semesterEnd": { "attended": 54, "held": 73, "percent": 74.0, "safe": false }   // attending every other class
  }]
}
```

`afterLeave` assumes you attend every class before the leave. `semesterEnd`
assumes you attend every class except the leave days.

### Faculty analysis (any signed-in user)

| Method | Path | Returns |
|---|---|---|
| GET | `/api/faculty` | `Faculty[]` |
| GET | `/api/faculty/summary` | `FacultySummary[]` (mock shape) |
| GET | `/api/faculty/:id` | Summary plus `weeklyTrend`, `byPeriod`, per-subject `correlation`, `ranks` among faculty, and `yourFeedback` |
| GET | `/api/subjects` | `Subject[]` |
| GET | `/api/class/:subjectId` | `ClassRow[]` (anonymised for students when `AUTH_REQUIRED=1`) |
| GET | `/api/analytics/class-weekly?subjects=CD,CN` | `classWeeklyTrend` |
| GET | `/api/analytics/class-by-period?subjects=CD,CN` | `classByPeriod` |
| GET | `/api/analytics/correlation?subject=ALL\|CD` | `{ r, points: [{ percent, internalPct }] }` (attendance vs marks) |
| GET | `/api/sessions?date= \| from=&to=&subject=&state=` | Class hours, without per-student marks |

### Faculty actions (faculty token, and only for subjects they teach)

| Method | Path | Body |
|---|---|---|
| GET | `/api/faculty-me/sessions?date=` | Their class hours for a day |
| PUT | `/api/sessions/:id/attendance` | `{ "marks": { "24CSE001": "P", "24CSE002": "OD" } }` |
| PATCH | `/api/sessions/:id` | `{ "state": "cancelled" \| "held" }` (cancelling clears that hour's marks) |
| PUT | `/api/subjects/:id/marks` | `{ "component": "ct2", "marks": { "24CSE001": 12.5 } }`: 0 to max in 0.5 steps; `att` is computed from attendance and can't be entered |
| POST | `/api/devices/reset` | `{ "roll": "24CSE042" }`: frees a student's phone binding |

### Live QR session (proxy-proof)

1. **Faculty** `GET /api/live/candidates` lists the faculty's class hours that can go live (today, and the next 7 days in demo mode).
2. **Faculty** `POST /api/live/start` with `{ sessionId, lat?, lng?, radiusM?, rotateSeconds?, simulateCrowd? }`.
   - The faculty phone's location becomes the geofence centre (or `CAMPUS_LAT/LNG`).
   - `rotateSeconds` is 5–60 (default 10).
   - `simulateCrowd` (demo mode only): the rest of the section scans in over the next minute, using the same
     deterministic simulation as the seed. A few absentees try and get blocked. The signed-in student is never
     simulated; they scan for themselves.

   The response includes the first `token` and `code`.
3. **Faculty screen** polls `GET /api/live/:sessionId` about once a second. It returns
   `{ open, present, absent, classSize, scans, attempts, blocked, geofence, rotateMs, current, serverNow }`.
   - `current` is `{ token, code, expiresAt, acceptedUntil, … }`. Render `token` as the QR, wrapped as
     `<app origin>/scan?t=<token>` so a phone camera opens the scan page. Show `code` (6 characters, no 0/O/1/I)
     for students to type.
   - `scans` are the students marked so far (`simulated: true` for the demo crowd).
   - `attempts` are rejected scans, newest first: `{ roll, name, at, check, reason, detail, simulated }`.

   Each class hour has its own secret. A token is an HMAC of the session and the time window. It's accepted until
   `QR_GRACE_S` (20 s) after it leaves the screen: enough for camera → browser → location fix, not for a photo
   forwarded to someone at the hostel.
4. **Student** `GET /api/live/open` lists the classes taking attendance now. Then `POST /api/live/scan` with
   `{ token }` (camera) or `{ code }` (typed), plus `deviceId, lat, lng, accuracy`. `deviceId` is a random ID the app
   keeps in `localStorage`. The server runs five checks in order:
   - `token`: signed for an open class and fresh (`"QR is 49 s old"` when it isn't)
   - `session`: still live
   - `device`: one phone per student, and one student per phone (the first scan binds the phone)
   - `location`: inside the geofence, allowing up to 30 m of GPS accuracy
   - `duplicate`: not already marked

   Success returns **200** `{ ok: true, already, sessionId, subject, period, mark: "P", checks: [...], distanceM }`.
   A rejection returns **422** `{ ok: false, reason, checks: [{ key, ok, detail }] }`, where the last check is the one
   that failed. The rejection is also logged for the faculty screen.

   Demo mode can send `{ sessionId, demo: "camera" | "screenshot" | "far" }` instead of a token, to show the
   checks on one laptop:
   - `camera`: the code currently on screen
   - `screenshot`: a ~40 s old code
   - `far`: the student placed 412 m from the class

   The inputs are simulated, but the checks are the real ones.
5. **Faculty** `POST /api/live/:sessionId/end` marks everyone who didn't scan absent (approved OD/medical leave is
   respected) and returns `absentees`. A live hour also closes by itself when its period ends.

### Admin (admin token required)

Sign in with `POST /api/auth/login {"id":"admin","password":"admin123"}`, or with
`POST /api/auth/demo {"role":"admin"}` in demo mode. An admin can also use every faculty endpoint
(mark or cancel any class, enter marks for any subject, run any live QR class, reset phones). Every admin
change is written to the audit log.

| Method | Path | Does |
|---|---|---|
| GET | `/api/admin/overview` | Counts, class average, defaulters, last 10 audit entries |
| GET | `/api/admin/audit?limit=` | Who changed what, newest first |
| GET | `/api/admin/export` | Everything as JSON (no passwords or secrets) |
| GET | `/api/admin/students?q=` | Roster with attendance %, internal total, subjects below target, phone bound |
| GET | `/api/admin/students/:roll` | One student: per-subject attendance + margins, marks, leaves, phone |
| POST | `/api/admin/students` | `{ roll, name, password?, program?, section?, semester?, pastClasses?: "present" | "absent" }`. Classes already held count as present unless you say otherwise. Returns a generated password once if you didn't give one |
| PATCH | `/api/admin/students/:roll` | `{ name?, program?, section?, semester?, password?, resetPassword?: true }` |
| DELETE | `/api/admin/students/:roll` | Removes the student and all their records (the demo student is protected) |
| GET / POST | `/api/admin/faculty` | List / add `{ id, name, designation?, experience?, color?, password? }` |
| PATCH / DELETE | `/api/admin/faculty/:id` | Edit or reset password / remove (only once they teach nothing) |
| POST | `/api/admin/subjects` | `{ id, code, name, short?, type, credits, facultyId, room?, color? }` |
| PATCH / DELETE | `/api/admin/subjects/:id` | Edit or reassign faculty / remove (`?force=1` once classes were held) |
| GET / PUT | `/api/admin/timetable` | `{ weekday: 1–6, period, subjectId | null }`. Future class hours are rebuilt |
| GET / POST | `/api/admin/holidays` | `{ date, label }`. That day's classes that haven't started disappear |
| DELETE | `/api/admin/holidays/:date` | Classes come back |
| GET / PATCH | `/api/admin/settings` | `{ label?, end?, endSemStart?, targetDefault?, internalMax?, endSemMax?, autofill? }`. A new end date rebuilds future hours |
| GET | `/api/admin/marks/:subjectId` | Full grid: every student × every component. Enter marks with `PUT /api/subjects/:id/marks` |
| POST | `/api/admin/components` | `{ type, key, label, max }`: add a marks component (e.g. Seminar) |
| PATCH / DELETE | `/api/admin/components/:type/:key` | Rename / change max (not below a given mark) / remove with its marks |
| GET | `/api/admin/sessions/:id` | Every student's mark for one class hour. Edit with `PUT /api/sessions/:id/attendance` |
| GET / POST | `/api/admin/leaves` | `{ roll, date, kind: "od" | "medical", label? }`. On-duty turns that day's absences into OD |
| DELETE | `/api/admin/leaves/:roll/:date` | Removes it; the OD marks it created go back to absent |
| GET | `/api/admin/devices`, `/api/admin/feedback` | Bound phones; every rating and comment |
| GET / POST | `/api/admin/admins` | List / add `{ id, name, password }` (8+ characters) |
| PATCH / DELETE | `/api/admin/admins/:id` | Change password / remove (not yourself) |
| POST | `/api/admin/reseed` | Regenerate the demo section (open in demo mode, admin-only with `AUTH_REQUIRED=1`) |

Timetable, holiday and end-date changes only rebuild class hours that haven't started, weren't taken
live and have no marks. Past attendance is never rewritten.

### Auth

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/login` | `{ id: roll, faculty id or admin id, password }` → `{ token, expiresAt, user }` |
| POST | `/api/auth/demo` | Demo mode only: `{ role: "student" \| "faculty", id? }` → token without a password |
| GET | `/api/auth/me` | Who the token (or demo default) is |
| GET | `/api/config` | Just the `config` block of the snapshot |
| GET | `/api/health` | `{ ok, now, today, seededAt, demo, authRequired }` |
| GET | `/api/routes` | Every route the server knows |

## Layout

```
server/
  src/
    index.ts          entry: open DB, seed if empty, catch up, listen
    app.ts            CORS, routing, errors, static frontend
    http.ts           tiny router + JSON/validation helpers
    db.ts             SQLite schema (node:sqlite), meta, transactions
    auth.ts           scrypt passwords, HMAC tokens, demo mode
    guards.ts         who's asking / what they may see (student, faculty, admin)
    schedule.ts       rebuilds future class hours after timetable/holiday/semester edits
    clock.ts          catches the DB up to "now" (finalise + demo autofill)
    crowd.ts          demo crowd for live QR classes (scans + blocked attempts, lazily)
    sim.ts            deterministic demo simulation (shared with the seed)
    stats.ts          read model: every selector the UI uses, margins, marks, planner
    lib/              attendance maths, dates, seeded random: same as the frontend's
    seed/             demo section config + seeder
    routes/           core (auth, config, snapshot), student, analytics, faculty, live (QR), admin
  scripts/            seed, smoke, parity
```

When you change demo data on either side, keep `server/src/seed/demo-config.ts`
in step with `src/data/config.ts` and the knobs in `src/data/generate.ts`, then
run `npm run parity`.
