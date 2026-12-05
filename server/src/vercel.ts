/**
 * Vercel serverless entry: every /api request lands here (see scripts/build-vercel.mjs).
 * Each function instance keeps its own SQLite file in /tmp, seeded with the
 * demo section on a cold start, so changes last as long as the instance does.
 */
import "./vercel-env.ts";
import "./tz.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { openDb } from "./db.ts";
import { ensureAdmin, isSeeded, seedDemo } from "./seed/seed.ts";
import { catchUp } from "./clock.ts";
import { createHandler } from "./app.ts";

let handle: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | null = null;

function init() {
  const db = openDb();
  if (!isSeeded(db)) seedDemo(db);
  ensureAdmin(db);
  catchUp(db, new Date(), true);
  handle = createHandler(db, undefined, false);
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
  if (!handle) init();
  await handle!(req, res);
}
