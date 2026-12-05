/**
 * Password hashing (scrypt) and stateless signed tokens (HMAC-SHA256).
 *
 * Two modes:
 *  - demo (default): requests without a token act as the demo student, so
 *    the frontend works with no login screen, like the mock does.
 *  - AUTH_REQUIRED=1: every /api call except login needs a token, and
 *    students only see their own data plus anonymised class figures.
 */
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { DB } from "./db.ts";
import { getMeta, setMeta } from "./db.ts";

export type Role = "student" | "faculty" | "admin";

export interface User {
  role: Role;
  /** student idx or faculty id */
  id: string;
  /** true when no token was sent and demo mode filled in the demo student */
  demo: boolean;
}

export const AUTH_REQUIRED = process.env.AUTH_REQUIRED === "1";
const TOKEN_TTL_S = 60 * 60 * 24 * 7;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 32);
  return `scrypt$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [scheme, saltB64, keyB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64url");
  const actual = scryptSync(password, Buffer.from(saltB64, "base64url"), expected.length);
  return timingSafeEqual(actual, expected);
}

let secretCache: Buffer | null = null;

/** AUTH_SECRET from the environment, else one generated once and kept in the DB. */
export function authSecret(db: DB): Buffer {
  if (secretCache) return secretCache;
  if (process.env.AUTH_SECRET) {
    secretCache = Buffer.from(process.env.AUTH_SECRET);
    return secretCache;
  }
  if (process.env.VERCEL && !process.env.BLOB_READ_WRITE_TOKEN) {
    // Without saved storage each serverless instance has its own throwaway DB, so a per-DB secret
    // would log people out whenever Vercel switches instance. With Blob storage the DB (and the
    // random secret in it) is shared, so that path below is used instead.
    secretCache = createHash("sha256").update(`hazri-demo:${process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "hazri"}`).digest();
    return secretCache;
  }
  let stored = getMeta<string>(db, "authSecret");
  if (!stored) {
    stored = randomBytes(32).toString("base64url");
    setMeta(db, "authSecret", stored);
  }
  secretCache = Buffer.from(stored, "base64url");
  return secretCache;
}

export function signToken(db: DB, role: Role, id: string): { token: string; expiresAt: string } {
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_S;
  const payload = Buffer.from(JSON.stringify({ r: role, s: id, e: exp })).toString("base64url");
  const sig = createHmac("sha256", authSecret(db)).update(payload).digest("base64url");
  return { token: `${payload}.${sig}`, expiresAt: new Date(exp * 1000).toISOString() };
}

export function verifyToken(db: DB, token: string): { role: Role; id: string } | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", authSecret(db)).update(payload).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { r: Role; s: string; e: number };
    if (data.e < Date.now() / 1000) return null;
    if (data.r !== "student" && data.r !== "faculty" && data.r !== "admin") return null;
    return { role: data.r, id: String(data.s) };
  } catch {
    return null;
  }
}

/** Forget the cached secret (used when a test swaps databases). */
export function resetAuthCache(): void {
  secretCache = null;
}
