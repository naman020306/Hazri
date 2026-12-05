/** `npm run seed` — wipe the database and regenerate the demo section relative to today. */
import "../src/tz.ts";
import { openDb } from "../src/db.ts";
import { seedDemo } from "../src/seed/seed.ts";

const db = openDb();
const r = seedDemo(db, new Date());
console.log(
  `Seeded ${r.students} students, ${r.sessions} class hours, ${r.attendanceRows} attendance marks (semester ${r.semesterStart} → ${r.semesterEnd}).`,
);
db.close();
