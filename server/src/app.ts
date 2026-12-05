/** Builds the request handler: CORS, catch-up, auth, routing, errors, static frontend. */
import "./tz.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { DB } from "./db.ts";
import { HttpError, Router, readJson, sendJson, type Ctx } from "./http.ts";
import { resolveUser } from "./guards.ts";
import { catchUp } from "./clock.ts";
import { registerCore } from "./routes/core.ts";
import { registerStudent } from "./routes/student.ts";
import { registerAnalytics } from "./routes/analytics.ts";
import { registerFaculty } from "./routes/faculty.ts";
import { registerLive, sendScanRejection } from "./routes/live.ts";
import { registerAdmin } from "./routes/admin.ts";
import { registerPersonal } from "./routes/personal.ts";

const CORS_ORIGIN = process.env.CORS_ORIGIN ?? "*";
/** The Vite build of the frontend, served when present so one process can host both. */
const DIST = process.env.STATIC_DIR ?? resolve(fileURLToPath(new URL("../../dist", import.meta.url)));

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

export function createRouter(db: DB): Router {
  const r = new Router();
  registerCore(r, db);
  registerStudent(r, db);
  registerAnalytics(r, db);
  registerFaculty(r, db);
  registerLive(r, db);
  registerPersonal(r, db);
  registerAdmin(r, db);
  return r;
}

function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): boolean {
  if (!existsSync(DIST) || (req.method !== "GET" && req.method !== "HEAD")) return false;
  let file = normalize(join(DIST, decodeURIComponent(pathname)));
  if (!file.startsWith(DIST + sep) && file !== DIST) return false;
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, "index.html"); // SPA fallback
  if (!existsSync(file)) return false;
  const ext = extname(file);
  res.writeHead(200, {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "Cache-Control": file.includes(`${sep}assets${sep}`) ? "public, max-age=31536000, immutable" : "no-cache",
  });
  if (req.method === "HEAD") res.end();
  else createReadStream(file).pipe(res);
  return true;
}

export function createHandler(db: DB, router = createRouter(db), log = true) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const started = Date.now();
    const url = new URL(req.url ?? "/", "http://localhost");
    res.setHeader("Access-Control-Allow-Origin", CORS_ORIGIN);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Max-Age", "600");
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }

    if (!url.pathname.startsWith("/api/") && url.pathname !== "/api") {
      if (serveStatic(req, res, url.pathname)) return;
      sendJson(res, 404, { error: { code: "not_found", message: "Not found. The API lives under /api" } });
      return;
    }

    try {
      const match = router.match(req.method ?? "GET", url.pathname);
      if (match === null) throw new HttpError(404, "not_found", `No route ${req.method} ${url.pathname}`);
      if (match === "method") throw new HttpError(405, "method_not_allowed", `${req.method} is not supported on ${url.pathname}`);

      catchUp(db);
      const ctx: Ctx = {
        req,
        res,
        params: match.params,
        query: url.searchParams,
        body: await readJson(req),
        user: resolveUser(db, req.headers.authorization),
      };
      const result = await match.handler(ctx);
      if (!res.headersSent) sendJson(res, 200, result ?? { ok: true });
    } catch (err) {
      if (err instanceof HttpError) {
        if (!sendScanRejection(res, err)) {
          sendJson(res, err.status, { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
        }
      } else {
        console.error(err);
        sendJson(res, 500, { error: { code: "internal", message: "Something went wrong on the server" } });
      }
    } finally {
      if (log) console.log(`${req.method} ${url.pathname}${url.search} ${res.statusCode} ${Date.now() - started}ms`);
    }
  };
}
