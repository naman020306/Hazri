/**
 * Vercel serverless entry: every /api request lands here (see scripts/build-vercel.mjs).
 *
 * The SQLite file lives in /tmp, which Vercel throws away. With a Blob store
 * connected (BLOB_READ_WRITE_TOKEN), the file is loaded from it on a cold
 * start, re-checked every few seconds (always before a change), and saved,
 * compressed, before the reply to a change goes out.
 * Without one, each instance starts from a fresh seed (the old demo behaviour).
 */
import "./vercel-env.ts";
import "./tz.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { rmSync, writeFileSync } from "node:fs";
import { bumpVersion, openDb, type DB } from "./db.ts";
import { ensureAdmin, isSeeded, removeDemoStudents, seedDemo } from "./seed/seed.ts";
import { catchUp } from "./clock.ts";
import { createHandler } from "./app.ts";
import { authSecret, hashPassword } from "./auth.ts";
import { randomBytes } from "node:crypto";
import { persistent, pull, push, sinceCheck } from "./persist.ts";
import { sendJson } from "./http.ts";

const FILE = process.env.DB_PATH!;
/** How stale a read may be when another instance saved meanwhile. */
const RECHECK_MS = 3_000;

/** SQLite's count of rows changed on this connection: if it moved, the request wrote something. */
const changes = (): number => Number((db!.prepare("SELECT total_changes() AS n").get() as { n: number }).n);

let db: DB | null = null;
let handle: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | null = null;

/** Open the DB file, first replacing it with `bytes` (a saved copy) when given. */
function open(bytes?: Buffer | null) {
  db?.close();
  db = null;
  if (bytes) {
    for (const f of [FILE, `${FILE}-wal`, `${FILE}-shm`]) rmSync(f, { force: true });
    writeFileSync(FILE, bytes);
  }
  db = openDb(FILE);
  bumpVersion(); // cached stats belong to the old file
  handle = createHandler(db, undefined, false);
}

/**
 * First start ever: the class, faculty and an admin, with no demo students.
 * With saved storage the data is real, so the published demo passwords
 * (admin123, faculty123) are replaced with random ones: admins sign in with
 * Google (ADMIN_EMAILS) and set passwords in the Admin panel.
 */
function freshStart(d: DB) {
  const first = !isSeeded(d);
  if (first) seedDemo(d);
  ensureAdmin(d);
  if (first && persistent()) {
    removeDemoStudents(d);
    for (const t of ["admins", "faculty"]) {
      for (const { id } of d.prepare(`SELECT id FROM ${t}`).all() as { id: string }[]) {
        d.prepare(`UPDATE ${t} SET password_hash = ? WHERE id = ?`).run(hashPassword(randomBytes(18).toString("base64url")), id);
      }
    }
  }
  authSecret(d); // a random signing secret, kept in the (saved) DB
}

async function init() {
  const saved = persistent() ? await pull() : null;
  if (saved) {
    open(saved);
    return;
  }
  open();
  freshStart(db!);
  catchUp(db!, new Date(), true);
  if (persistent()) await push(db!);
}

/** One request at a time per instance: a reload or save never overlaps a query. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => {});
  return run;
}

/** Which copy of the function answered, and when it started: shown in Server-Timing. */
const INSTANCE = Math.random().toString(36).slice(2, 8);
let served = 0;

async function serve(req: IncomingMessage, res: ServerResponse) {
  const t0 = Date.now();
  const cold = !handle;
  if (!handle) await init();
  const t1 = Date.now();
  const writes = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
  // Vercel may run several copies of this function. A change always starts from the latest
  // saved copy; reads use one at most a few seconds old. An unchanged check costs ~30 ms.
  if (persistent() && sinceCheck() > (writes ? 0 : RECHECK_MS)) {
    const newer = await pull();
    if (newer) open(newer);
  }
  res.setHeader("Server-Timing", `inst;desc="${INSTANCE}#${++served}${cold ? " cold" : ""}", init;dur=${t1 - t0}, sync;dur=${Date.now() - t1}`);
  if (!persistent()) return handle!(req, res);
  if (!writes) return handle!(req, res);

  // Hold the reply until the change is saved, so any copy that answers next already sees it.
  let head: Parameters<ServerResponse["writeHead"]> | null = null;
  let body: unknown;
  const realHead = res.writeHead.bind(res);
  const realEnd = res.end.bind(res);
  res.writeHead = ((...x: Parameters<ServerResponse["writeHead"]>) => ((head = x), res)) as ServerResponse["writeHead"];
  res.end = ((chunk?: unknown) => ((body = chunk), res)) as ServerResponse["end"];
  const before = changes();
  try {
    await handle!(req, res);
  } finally {
    res.writeHead = realHead;
    res.end = realEnd;
  }
  const h = head as Parameters<ServerResponse["writeHead"]> | null;
  if (Number(h?.[0] ?? res.statusCode) < 400 && changes() !== before) {
    try {
      await push(db!);
    } catch (e) {
      console.error("save failed, retrying", e);
      try {
        await push(db!);
      } catch (e2) {
        console.error("save failed again", e2);
        const saved = await pull(true).catch(() => null);
        if (saved) open(saved); // drop the unsaved change so copies don't drift apart
        sendJson(res, 503, { error: { code: "save_failed", message: "Couldn't save that. Please try again." } });
        return;
      }
    }
  }
  if (h) realHead(...h);
  realEnd(body as string);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // The route rewrite passes the original path as ?__p=...; put it back.
  const url = new URL(req.url ?? "/", "http://x");
  const p = url.searchParams.get("__p");
  if (p !== null) {
    url.searchParams.delete("__p");
    const q = url.searchParams.toString();
    req.url = `/api/${p}${q ? `?${q}` : ""}`;
  }
  try {
    if ((req.url ?? "").startsWith("/api/me/timetable/read")) {
      // Slow (an AI call) and touches the DB only to check the sign-in: don't make
      // everyone else's requests queue behind it.
      await serial(async () => {
        if (!handle) await init();
      });
      await handle!(req, res);
      return;
    }
    await serial(() => serve(req, res));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 503, { error: { code: "unavailable", message: "The server is waking up. Please try again." } });
  }
}
