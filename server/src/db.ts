/**
 * SQLite storage via Node's built-in node:sqlite (no native npm modules).
 * One file at data/hazri.db (override with DB_PATH; ":memory:" for tests).
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  idx           INTEGER PRIMARY KEY,
  roll          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  program       TEXT NOT NULL,
  section       TEXT NOT NULL,
  semester      INTEGER NOT NULL,
  password_hash TEXT,
  sim_base      REAL,
  sim_ability   REAL
);

CREATE TABLE IF NOT EXISTS faculty (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  initials        TEXT NOT NULL,
  designation     TEXT NOT NULL,
  experience      INTEGER NOT NULL,
  color           TEXT NOT NULL,
  rating_base     REAL NOT NULL DEFAULT 0,
  feedback_base   INTEGER NOT NULL DEFAULT 0,
  password_hash   TEXT,
  sim_engagement  REAL NOT NULL DEFAULT 0,
  sim_cancel_rate REAL NOT NULL DEFAULT 0,
  ord             INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS subjects (
  id             TEXT PRIMARY KEY,
  code           TEXT NOT NULL,
  name           TEXT NOT NULL,
  short          TEXT NOT NULL,
  type           TEXT NOT NULL CHECK (type IN ('theory', 'lab')),
  credits        REAL NOT NULL,
  faculty_id     TEXT NOT NULL REFERENCES faculty(id),
  color          TEXT NOT NULL,
  room           TEXT NOT NULL,
  sim_difficulty REAL NOT NULL DEFAULT 0,
  ord            INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS periods (
  no    INTEGER PRIMARY KEY,
  start TEXT NOT NULL,
  "end" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS timetable (
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 6),
  period     INTEGER NOT NULL REFERENCES periods(no),
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  PRIMARY KEY (weekday, period)
);

CREATE TABLE IF NOT EXISTS holidays (
  date  TEXT PRIMARY KEY,
  label TEXT NOT NULL
);

-- Approved absences that change how a day is marked (medical leave, on duty).
CREATE TABLE IF NOT EXISTS leaves (
  student_idx INTEGER NOT NULL REFERENCES students(idx),
  date        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('medical', 'od')),
  label       TEXT NOT NULL,
  PRIMARY KEY (student_idx, date)
);

-- One row per scheduled class hour. id = "YYYY-MM-DD-P<period>".
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  date       TEXT NOT NULL,
  weekday    INTEGER NOT NULL,
  week       INTEGER NOT NULL,
  period     INTEGER NOT NULL,
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  state      TEXT NOT NULL CHECK (state IN ('held', 'cancelled', 'upcoming'))
);
CREATE INDEX IF NOT EXISTS sessions_by_date ON sessions(date);
CREATE INDEX IF NOT EXISTS sessions_by_subject ON sessions(subject_id, state);

CREATE TABLE IF NOT EXISTS attendance (
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  student_idx INTEGER NOT NULL REFERENCES students(idx),
  mark        TEXT NOT NULL CHECK (mark IN ('P', 'A', 'OD')),
  source      TEXT NOT NULL DEFAULT 'sim' CHECK (source IN ('sim', 'qr', 'faculty', 'leave', 'auto')),
  marked_at   TEXT,
  PRIMARY KEY (session_id, student_idx)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS attendance_by_student ON attendance(student_idx);

CREATE TABLE IF NOT EXISTS components (
  type  TEXT NOT NULL CHECK (type IN ('theory', 'lab')),
  key   TEXT NOT NULL,
  label TEXT NOT NULL,
  max   REAL NOT NULL,
  ord   INTEGER NOT NULL,
  PRIMARY KEY (type, key)
);

CREATE TABLE IF NOT EXISTS marks (
  student_idx INTEGER NOT NULL REFERENCES students(idx),
  subject_id  TEXT NOT NULL REFERENCES subjects(id),
  component   TEXT NOT NULL,
  value       REAL NOT NULL,
  PRIMARY KEY (student_idx, subject_id, component)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS past_semesters (
  student_idx INTEGER NOT NULL REFERENCES students(idx),
  sem         TEXT NOT NULL,
  sgpa        REAL NOT NULL,
  credits     INTEGER NOT NULL,
  ord         INTEGER NOT NULL,
  PRIMARY KEY (student_idx, sem)
);

CREATE TABLE IF NOT EXISTS feedback (
  faculty_id  TEXT NOT NULL REFERENCES faculty(id),
  student_idx INTEGER NOT NULL REFERENCES students(idx),
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  PRIMARY KEY (faculty_id, student_idx)
);

-- A class hour opened for QR marking. Each live session has its own secret,
-- and the geofence centre is the faculty's phone location when they start.
CREATE TABLE IF NOT EXISTS live_sessions (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  faculty_id TEXT NOT NULL REFERENCES faculty(id),
  secret     TEXT NOT NULL,
  opened_at  TEXT NOT NULL,
  closed_at  TEXT,
  lat        REAL,
  lng        REAL,
  radius_m   REAL NOT NULL,
  rotate_ms  INTEGER NOT NULL DEFAULT 10000,
  -- demo only: the rest of the class "scans" over the first minute or so
  simulate   INTEGER NOT NULL DEFAULT 0
);

-- First phone a student scans with becomes theirs; one phone = one student.
CREATE TABLE IF NOT EXISTS devices (
  device_id   TEXT PRIMARY KEY,
  student_idx INTEGER NOT NULL UNIQUE REFERENCES students(idx),
  bound_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scans (
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  student_idx INTEGER NOT NULL REFERENCES students(idx),
  device_id   TEXT NOT NULL,
  lat         REAL,
  lng         REAL,
  distance_m  REAL,
  at          TEXT NOT NULL,
  PRIMARY KEY (session_id, student_idx)
);

-- Rejected scans of a live class hour (expired QR, outside geofence, wrong
-- phone...), shown to faculty as "blocked". sim_key dedupes demo-crowd rows.
CREATE TABLE IF NOT EXISTS scan_attempts (
  id          INTEGER PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  student_idx INTEGER REFERENCES students(idx),
  check_key   TEXT NOT NULL,
  reason      TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  simulated   INTEGER NOT NULL DEFAULT 0,
  sim_key     TEXT UNIQUE,
  at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS scan_attempts_by_session ON scan_attempts(session_id, at);

CREATE TABLE IF NOT EXISTS admins (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL
);

-- Every change an admin makes: who, what, when.
-- Each student's own subjects, timetable and hour-by-hour attendance (personal tracker).
CREATE TABLE IF NOT EXISTS my_subjects (
  student_idx   INTEGER NOT NULL,
  id            TEXT NOT NULL,
  name          TEXT NOT NULL,
  short         TEXT NOT NULL,
  code          TEXT NOT NULL DEFAULT '',
  type          TEXT NOT NULL DEFAULT 'theory',
  credits       REAL NOT NULL DEFAULT 3,
  faculty_name  TEXT NOT NULL DEFAULT '',
  room          TEXT NOT NULL DEFAULT '',
  color         TEXT NOT NULL,
  base_held     INTEGER NOT NULL DEFAULT 0,
  base_attended INTEGER NOT NULL DEFAULT 0,
  ord           INTEGER NOT NULL,
  PRIMARY KEY (student_idx, id)
);
CREATE TABLE IF NOT EXISTS my_timetable (
  student_idx INTEGER NOT NULL,
  weekday     INTEGER NOT NULL,
  period      INTEGER NOT NULL,
  subject_id  TEXT NOT NULL,
  PRIMARY KEY (student_idx, weekday, period)
);
CREATE TABLE IF NOT EXISTS my_scores (
  student_idx INTEGER NOT NULL,
  subject_id  TEXT NOT NULL,
  component   TEXT NOT NULL,
  value       REAL NOT NULL,
  PRIMARY KEY (student_idx, subject_id, component)
);
CREATE TABLE IF NOT EXISTS my_attendance (
  student_idx INTEGER NOT NULL,
  date        TEXT NOT NULL,
  period      INTEGER NOT NULL,
  subject_id  TEXT NOT NULL,
  mark        TEXT NOT NULL CHECK (mark IN ('P', 'A', 'OD', 'C')),
  PRIMARY KEY (student_idx, date, period)
);

-- Students who signed up themselves, waiting for an admin to approve them.
CREATE TABLE IF NOT EXISTS signups (
  username      TEXT PRIMARY KEY COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id     INTEGER PRIMARY KEY,
  at     TEXT NOT NULL,
  actor  TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
`;

/** Columns added after the first release, for databases created before them. */
const MIGRATIONS: { table: string; column: string; ddl: string }[] = [
  { table: "live_sessions", column: "rotate_ms", ddl: "ALTER TABLE live_sessions ADD COLUMN rotate_ms INTEGER NOT NULL DEFAULT 10000" },
  { table: "live_sessions", column: "simulate", ddl: "ALTER TABLE live_sessions ADD COLUMN simulate INTEGER NOT NULL DEFAULT 0" },
  // Google sign-in matches an account by its email.
  { table: "students", column: "email", ddl: "ALTER TABLE students ADD COLUMN email TEXT" },
  { table: "faculty", column: "email", ddl: "ALTER TABLE faculty ADD COLUMN email TEXT" },
  { table: "admins", column: "email", ddl: "ALTER TABLE admins ADD COLUMN email TEXT" },
];

export type DB = DatabaseSync;

export function openDb(path = process.env.DB_PATH ?? resolve(SERVER_ROOT, "data", "hazri.db")): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  for (const m of MIGRATIONS) {
    const cols = db.prepare(`PRAGMA table_info(${m.table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === m.column)) db.exec(m.ddl);
  }
  for (const t of ["students", "faculty", "admins"]) {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${t}_email ON ${t}(email COLLATE NOCASE) WHERE email IS NOT NULL`);
  }
  return db;
}

export function getMeta<T>(db: DB, key: string): T | undefined {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : undefined;
}

export function setMeta(db: DB, key: string, value: unknown): void {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    key,
    JSON.stringify(value),
  );
}

const depth = new WeakMap<DB, number>();

/** Runs fn atomically. Nested calls become savepoints, so helpers can be composed. */
export function transaction<T>(db: DB, fn: () => T): T {
  const level = depth.get(db) ?? 0;
  const sp = `sp_${level}`;
  db.exec(level === 0 ? "BEGIN" : `SAVEPOINT ${sp}`);
  depth.set(db, level + 1);
  try {
    const out = fn();
    depth.set(db, level);
    db.exec(level === 0 ? "COMMIT" : `RELEASE ${sp}`);
    return out;
  } catch (err) {
    depth.set(db, level);
    db.exec(level === 0 ? "ROLLBACK" : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
    throw err;
  }
}

/**
 * Bumped on every write. Read models cache on it so a request after a write
 * never sees stale numbers, and repeated reads stay cheap.
 */
let version = 0;
export function bumpVersion(): void {
  version++;
}
export function dataVersion(): number {
  return version;
}
