/** Entry point: `node src/index.ts` (dev: `node --watch src/index.ts`). */
import "./tz.ts";
import { createServer } from "node:http";
import { openDb } from "./db.ts";
import { ensureAdmin, isSeeded, seedDemo } from "./seed/seed.ts";
import { catchUp } from "./clock.ts";
import { createHandler } from "./app.ts";
import { AUTH_REQUIRED } from "./auth.ts";

const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? "0.0.0.0";

const db = openDb();
if (!isSeeded(db)) {
  const r = seedDemo(db);
  console.log(`Seeded demo section: ${r.students} students, ${r.sessions} class hours (${r.semesterStart} → ${r.semesterEnd})`);
}
ensureAdmin(db);
const advanced = catchUp(db, new Date(), true);
if (advanced) console.log(`Caught up ${advanced} class hours since the last run`);

const server = createServer(createHandler(db, undefined, process.env.LOG !== "0"));
server.listen(PORT, HOST, () => {
  console.log(`Hazri API on http://localhost:${PORT}/api  (TZ ${process.env.TZ}, auth ${AUTH_REQUIRED ? "required" : "demo mode"})`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
