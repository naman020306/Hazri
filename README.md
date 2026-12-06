# Hazri — Smart Attendance

A frontend for college attendance. It shows students their attendance hour by hour, how many classes they can skip or must attend to stay at 75%, and their internal marks. It gives faculty a proxy-proof QR attendance flow and analytics for every faculty member.

> Frontend only. It runs on realistic generated data (a 60-student section and a full semester of classes), so it works with no backend.

**Stack:** React 19 · TypeScript · Vite · Tailwind CSS v4 · Recharts · React Router · qrcode.react

## Features

| Page | What it does |
|---|---|
| **Dashboard** | Overall and subject-wise attendance, the margin to 75% for each subject, today's timeline, and a weekly trend |
| **Hour-wise** | Week grid (hour × day) with Present / Absent / OD / Cancelled, a semester heatmap, attendance by hour and by weekday, and an automatic insight (e.g. "you skip the 9 AM hour most") |
| **75% Planner** | Classes you can skip now, classes you must attend to recover, what you need from the remaining classes by semester end, a what-if simulator, and a 75 / 80 / 85% target switch |
| **Marks & Grades** | Internal assessment vs class average and topper, subject rank, projected SGPA, and the end-sem marks needed for each grade |
| **Mark Attendance** | Student scan flow. It checks geofence, device binding and QR token age, and demos rejections for a forwarded screenshot or a scan from the hostel |
| **Faculty Analysis** | Per-faculty turnout, cancellations, marks, ratings and students at risk. It also plots attendance against marks for each student (with Pearson *r*) and has a "notify" button for students below 75% |
| **Live QR Session** | Faculty starts a session. The QR rotates every 5/10/15 s, a live check-in feed shows blocked proxy attempts, and a CSV export runs when the session ends |

Includes dark and light themes and a responsive layout (phone to desktop).

### Animations & interactions (built with [motion](https://motion.dev))

- Page transitions, a sliding nav highlight, a swipe-to-close mobile drawer, and a theme switch that grows out of the toggle as a circle (View Transitions API)
- Cards stagger in as you scroll; numbers count up; progress rings and bars draw themselves
- Subject and faculty cards tilt in 3D with a cursor spotlight
- Hour-wise: tap any class for a pop-up showing how it moved your %; swipe or ←/→ between weeks; click legend items to highlight a status; heatmap tooltip
- 75% Planner: tap remaining classes to plan skips, with a live end-of-semester % and trajectory chart, plus "Safe bunks" auto-planning
- Marks: SGPA predictor with sliders marked at grade boundaries (confetti past 9.0)
- Scan: animated verification, a drawn check mark and confetti on success, a shake on rejection
- Live session: 3D-flipping QR codes, rolling counters and a live check-in feed
- Respects the "reduce motion" setting

## The 75% math

`a` = classes attended (OD counts), `t` = classes held, `T` = target %, `R` = classes remaining

- **Can skip now:** `⌊(100a − T·t) / T⌋`, the largest *k* with `a / (t + k) ≥ T%`
- **Must attend now:** `⌈(T·t − 100a) / (100 − T)⌉`, the smallest *x* with `(a + x) / (t + x) ≥ T%`
- **Must attend from the remaining classes:** `⌈T·(t + R) / 100⌉ − a`. If this is more than `R`, 75% can't be reached this semester.

All the math is in `src/lib/attendance.ts` and uses integer arithmetic, so results don't drift with floating point.

## Run locally

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build
```

## Project structure

```
src/
  data/
    config.ts     subjects, faculty, timetable, periods, semester calendar
    generate.ts   deterministic mock data + selectors (sessions, marks, analytics)
    source.ts     the ONLY module pages import data from (swap for an API here)
  lib/            attendance math, dates, seeded random, theme, toasts
  components/     layout (sidebar/drawer), cards, rings, charts tooltip
  pages/          one file per screen
```

The mock data is seeded, so every reload shows the same numbers. Semester dates are relative to today, so the demo always looks current.

## Deploy

Vercel works out of the box. `vercel.json` rewrites all routes to `index.html` for client-side routing.

## Android app (APK)

`android/` is a [Capacitor](https://capacitorjs.com) project that ships the built site inside the
app (screens open instantly) and talks to the live API set in `.env.android`.

Needs Java 21+ and the Android SDK (platform 37, build-tools 37; `ANDROID_HOME` set, or
`android/local.properties` with `sdk.dir=`).

```bash
npm run build:android            # build the site for the app + copy it into android/
cd android && gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

In the app, sign in with roll number / ID and password (Google blocks its sign-in inside
apps). QR attendance asks for camera and location permission the first time.
