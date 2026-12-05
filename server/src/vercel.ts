/**
 * Vercel serverless entry: every /api request lands here (see scripts/build-vercel.mjs).
 *
 * The SQLite file lives in /tmp, which Vercel throws away. With a Blob store
 * connected (BLOB_READ_WRITE_TOKEN), the file is loaded from it on a cold
 * start, re-checked every few seconds, and saved right after every change (the
 * reply goes out first, so nobody waits on the upload).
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
import { waitUntil } from "@vercel/functions";

const FILE = process.env.DB_PATH!;
/** How stale a read may be when another instance saved meanwhile. */
const RECHECK_MS = 15_000;
const WRITE_RECHECK_MS = 5_000;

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

/** Saves after the reply has gone out; the next request on this instance waits for it. */
let saving: Promise<void> = Promise.resolve();
let checking = false;
function saveInBackground() {
  saving = push(db!).catch(async (e) => {
    // Lost the race with another instance (or the network failed): take the saved copy.
    console.error("save failed", e instanceof StaleWrite ? "(stale)" : e);
    const saved = await pull(true).catch(() => null);
    if (saved) open(saved);
  });
  waitUntil(saving);
}

async function serve(req: IncomingMessage, res: ServerResponse) {
  if (!handle) await init();
  await saving;
  // Signing in only reads, so it never waits for the freshness check either.
  const signIn = (req.url ?? "").startsWith("/api/auth/login") || (req.url ?? "").startsWith("/api/auth/google");
  const writes = !signIn && req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
  if (persistent() && sinceCheck() > (writes ? WRITE_RECHECK_MS : RECHECK_MS)) {
    if (writes) {
      // Before a change, be sure we hold the latest copy (another instance may have saved).
      const newer = await pull();
      if (newer) open(newer);
    } else if (!checking) {
      // Reads never wait for the check: it runs after this reply.
      checking = true;
      waitUntil(serial(async () => {
        const newer = await pull().catch(() => null);
        if (newer) open(newer);
      }).finally(() => (checking = false)));
    }
  }
  if (!persistent() || (!writes && !signIn)) return handle!(req, res);
  const before = changes();
  await handle!(req, res);
  if (res.statusCode < 400 && changes() !== before) saveInBackground();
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
