/** Who is asking, and what they may see. */
import type { DB } from "./db.ts";
import { getMeta } from "./db.ts";
import { AUTH_REQUIRED, verifyToken, type User } from "./auth.ts";
import { badRequest, forbidden, unauthorized, type Ctx } from "./http.ts";
import { base } from "./stats.ts";

export function resolveUser(db: DB, authorization: string | undefined): User | null {
  const m = authorization?.match(/^Bearer\s+(.+)$/i);
  if (m) {
    const t = verifyToken(db, m[1].trim());
    if (!t) throw unauthorized("Token is invalid or expired");
    if (t.role === "student" && !db.prepare("SELECT 1 FROM students WHERE idx = ?").get(Number(t.id))) throw unauthorized("Unknown student");
    if (t.role === "faculty" && !db.prepare("SELECT 1 FROM faculty WHERE id = ?").get(t.id)) throw unauthorized("Unknown faculty");
    if (t.role === "admin" && !db.prepare("SELECT 1 FROM admins WHERE id = ?").get(t.id)) throw unauthorized("Unknown admin");
    return { ...t, demo: false };
  }
  if (AUTH_REQUIRED) return null;
  return { role: "student", id: String(getMeta<number>(db, "selfIdx") ?? 0), demo: true };
}

export function requireUser(ctx: Ctx): User {
  if (!ctx.user) throw unauthorized();
  return ctx.user;
}

/** The student whose data /api/me/* returns. */
export function requireStudent(ctx: Ctx): number {
  const u = requireUser(ctx);
  if (u.role !== "student") throw forbidden("This endpoint is for students");
  return Number(u.id);
}

/** Stands in for a faculty id when an admin acts: admins may act on every subject. */
export const ADMIN = "*admin*";

/** A faculty id, or ADMIN for an admin (who can do anything a faculty can, for any subject). */
export function requireFaculty(ctx: Ctx): string {
  const u = requireUser(ctx);
  if (u.role === "admin") return ADMIN;
  if (u.role !== "faculty") throw unauthorized("Sign in as faculty (POST /api/auth/login, or /api/auth/demo in demo mode)");
  return u.id;
}

export function requireAdmin(ctx: Ctx): string {
  const u = requireUser(ctx);
  if (u.role !== "admin") throw forbidden("Admins only (POST /api/auth/login with an admin account)");
  return u.id;
}

/** Does this faculty id (or ADMIN) cover the subject's faculty? */
export function teaches(fid: string, subjectFacultyId: string): boolean {
  return fid === ADMIN || fid === subjectFacultyId;
}

/** Faculty must teach the subject they act on. */
export function requireTeaches(db: DB, facultyId: string, subjectId: string): void {
  const s = base(db).subjectById.get(subjectId);
  if (!s) throw badRequest(`Unknown subject ${subjectId}`);
  if (!teaches(facultyId, s.facultyId)) throw forbidden(`You don't teach ${s.short}`);
}

/**
 * Names and rolls of other students: open in demo mode, faculty-only when
 * auth is required. Students then get anonymised rows (their own row stays).
 */
export function anonymiseFor(ctx: Ctx): { anonymiseExcept: number } | undefined {
  if (!AUTH_REQUIRED) return undefined;
  const u = requireUser(ctx);
  return u.role === "student" ? { anonymiseExcept: Number(u.id) } : undefined;
}

export function targetParam(ctx: Ctx, fallback: number): number {
  const raw = ctx.query.get("target") ?? (ctx.body && typeof ctx.body === "object" ? (ctx.body as Record<string, unknown>).target : undefined);
  if (raw === undefined || raw === null || raw === "") return fallback;
  const t = Number(raw);
  if (!Number.isFinite(t) || t <= 0 || t > 100) throw badRequest("target must be a percentage between 1 and 100");
  return t;
}
