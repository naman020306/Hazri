/**
 * Vercel serverless entry: every /api request lands here (see scripts/build-vercel.mjs).
 *
 * The SQLite file lives in /tmp, which Vercel throws away. With a Blob store
 * connected (BLOB_READ_WRITE_TOKEN), the file is loaded from it on a cold
 * start, re-checked every few seconds, and saved after every change before the
 * reply goes out, so sign-ups, approvals and marks are kept for good.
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
import { StaleWrite, persistent, pull, push, sinceCheck } from "./persist.ts";
import { sendJson } from "./http.ts";

const FILE = process.env.DB_PATH!;
/** How stale a read may be when another instance saved meanwhile. */
const RECHECK_MS = 10_000;
const WRITE_RECHECK_MS = 2_000;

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

async function serve(req: IncomingMessage, res: ServerResponse) {
  if (!handle) await init();
  const writes = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
  // Before a change, be sure we hold the latest copy (another instance may have saved).
  if (persistent() && sinceCheck() > (writes ? WRITE_RECHECK_MS : RECHECK_MS)) {
    const newer = await pull();
    if (newer) open(newer);
  }
  if (!persistent() || !writes) return handle!(req, res);

  // Hold the reply until the change is saved, so "approved" means saved.
  let head: Parameters<ServerResponse["writeHead"]> | null = null;
  let body: unknown;
  const realHead = res.writeHead.bind(res);
  const realEnd = res.end.bind(res);
  res.writeHead = ((...a: Parameters<ServerResponse["writeHead"]>) => ((head = a), res)) as ServerResponse["writeHead"];
  res.end = ((chunk?: unknown) => ((body = chunk), res)) as ServerResponse["end"];
  const before = changes();
  await handle!(req, res);
  const changed = changes() !== before;
  res.writeHead = realHead;
  res.end = realEnd;

  const h = head as Parameters<ServerResponse["writeHead"]> | null;
  const status = Number(h?.[0] ?? res.statusCode);
  if (status < 400 && changed) {
    try {
      await push(db!);
    } catch (e) {
      // Not saved: drop the local change (take the saved copy again) and ask for a retry.
      const saved = await pull(true).catch(() => null);
      if (saved) open(saved);
      const msg = e instanceof StaleWrite ? "Someone else saved at the same moment. Please try again." : "Couldn't save the change. Please try again.";
      if (!(e instanceof StaleWrite)) console.error(e);
      sendJson(res, 409, { error: { code: "save_conflict", message: msg } });
      return;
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
    await serial(() => serve(req, res));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 503, { error: { code: "unavailable", message: "The server is waking up. Please try again." } });
  }
}
