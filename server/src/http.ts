/** A ~100-line router on node:http: path params, JSON bodies, typed errors. */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { User } from "./auth.ts";

export class HttpError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, "bad_request", message, details);
export const notFound = (message = "Not found") => new HttpError(404, "not_found", message);
export const forbidden = (message = "Not allowed") => new HttpError(403, "forbidden", message);
export const unauthorized = (message = "Sign in first") => new HttpError(401, "unauthorized", message);
export const conflict = (message: string, details?: unknown) => new HttpError(409, "conflict", message, details);

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  user: User | null;
}

export type Handler = (ctx: Ctx) => unknown;

interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  handler: Handler;
}

export class Router {
  private routes: Route[] = [];

  add(method: string, path: string, handler: Handler): this {
    const keys: string[] = [];
    const pattern = new RegExp(
      "^" +
        path.replace(/\/:([A-Za-z]+)/g, (_, key: string) => {
          keys.push(key);
          return "/([^/]+)";
        }) +
        "/?$",
    );
    this.routes.push({ method, pattern, keys, handler });
    return this;
  }

  get(path: string, h: Handler) {
    return this.add("GET", path, h);
  }
  post(path: string, h: Handler) {
    return this.add("POST", path, h);
  }
  put(path: string, h: Handler) {
    return this.add("PUT", path, h);
  }
  patch(path: string, h: Handler) {
    return this.add("PATCH", path, h);
  }
  delete(path: string, h: Handler) {
    return this.add("DELETE", path, h);
  }

  match(method: string, pathname: string): { handler: Handler; params: Record<string, string> } | "method" | null {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.pattern.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      return { handler: r.handler, params };
    }
    return pathMatched ? "method" : null;
  }

  list(): { method: string; path: string }[] {
    return this.routes.map((r) => ({
      method: r.method,
      path: r.pattern.source.replace(/^\^/, "").replace(/\/\?\$$/, "").replace(/\\\//g, "/").replace(/\(\[\^\/\]\+\)/g, ":param"),
    }));
  }
}

const MAX_BODY = 4_000_000; // room for one timetable photo (/api/me/timetable/read)

export async function readJson(req: IncomingMessage): Promise<unknown> {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, "too_large", "Request body is too large");
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw badRequest("Body must be valid JSON");
  }
}

export function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

// ---------------------------------------------------------------- body validation helpers

export function obj(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("Expected a JSON object body");
  return body as Record<string, unknown>;
}

export function str(o: Record<string, unknown>, key: string, opts: { optional?: boolean; max?: number } = {}): string {
  const v = o[key];
  if (v === undefined || v === null || v === "") {
    if (opts.optional) return "";
    throw badRequest(`"${key}" is required`);
  }
  if (typeof v !== "string") throw badRequest(`"${key}" must be a string`);
  if (opts.max && v.length > opts.max) throw badRequest(`"${key}" is longer than ${opts.max} characters`);
  return v;
}

export function num(o: Record<string, unknown>, key: string, opts: { optional?: boolean; min?: number; max?: number } = {}): number | undefined {
  const v = o[key];
  if (v === undefined || v === null) {
    if (opts.optional) return undefined;
    throw badRequest(`"${key}" is required`);
  }
  if (typeof v !== "number" || !Number.isFinite(v)) throw badRequest(`"${key}" must be a number`);
  if (opts.min !== undefined && v < opts.min) throw badRequest(`"${key}" must be at least ${opts.min}`);
  if (opts.max !== undefined && v > opts.max) throw badRequest(`"${key}" must be at most ${opts.max}`);
  return v;
}
