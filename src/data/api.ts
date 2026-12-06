/**
 * Client for the Hazri API (server/).
 *
 *  - fetchSnapshot(): one GET /api/snapshot, which source.ts turns into the
 *    same exports the mock provides. Returns no snapshot when there is no API
 *    (for example the static Vercel demo), and the app keeps using the mock.
 *  - live.*: the real QR attendance calls for the faculty and student screens.
 *
 * Where the API lives: VITE_API_URL when set (e.g. a Render URL). Otherwise
 * the same origin: Vite proxies /api to :4000 in dev, and the API server
 * serves the built app in production. VITE_DATA=mock skips the API entirely.
 */
import type { Faculty, Period, STUDENT, Subject, SubjectId } from "./config";
import type {
  ClassRow,
  FacultySummary,
  Mark,
  Session,
  Student,
  SubjectMarks,
  SubjectSummary,
  selfPatterns,
  selfWeeklyTrend,
} from "./generate";

const env = import.meta.env;
export const API_BASE: string = String(env.VITE_API_URL ?? "").replace(/\/+$/, "");
const USE_MOCK = env.VITE_DATA === "mock";
/** A sleeping free-tier host can take a while to wake; a same-origin API answers fast or not at all. */
const SNAPSHOT_TIMEOUT_MS = API_BASE ? 45_000 : 8_000;

// ---------------------------------------------------------------- session (who is signed in)

export type Role = "student" | "faculty" | "admin";
export interface AuthSession {
  token: string;
  role: Role;
  /** student roll, faculty id or admin id */
  id: string;
  name: string;
  email?: string;
}

const SESSION_KEY = "hazri-session";
let session: AuthSession | null = (() => {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as AuthSession) : null;
  } catch {
    return null;
  }
})();

export function getSession(): AuthSession | null {
  return session;
}

export function setSession(s: AuthSession | null): void {
  session = s;
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // private mode: keep it in memory
  }
}

interface AuthReply {
  token: string;
  user: { role: Role; id?: string; roll?: string; name: string; email?: string };
  /** Sent when the request asked { withSnapshot: true }: saves a second round trip. */
  snapshot?: Snapshot;
}

/** A sign-in's session, plus the person's snapshot when the server sent it along. */
export type SignedIn = { session: AuthSession; snapshot?: Snapshot };

function sessionFrom(r: AuthReply): AuthSession {
  return { token: r.token, role: r.user.role, id: r.user.roll ?? r.user.id ?? "", name: r.user.name, email: r.user.email };
}

export const auth = {
  /** What the sign-in screen can offer (Google only when the server has a client ID). */
  config: () => api<{ googleClientId: string | null; authRequired: boolean; demoLogins: boolean }>("/api/auth/config", { token: "" }),
  async password(id: string, password: string): Promise<SignedIn> {
    const r = await api<AuthReply>("/api/auth/login", { body: { id, password, withSnapshot: true }, token: "" });
    setSession(sessionFrom(r));
    return { session: sessionFrom(r), snapshot: r.snapshot };
  },
  /** Student self sign-up; the account waits for an admin's approval. */
  signup: (username: string, name: string, password: string) =>
    api<{ ok: true; username: string; message: string }>("/api/auth/signup", { body: { username, name, password }, token: "" }),
  async google(credential: string): Promise<SignedIn> {
    const r = await api<AuthReply>("/api/auth/google", { body: { credential, withSnapshot: true }, token: "" });
    setSession(sessionFrom(r));
    return { session: sessionFrom(r), snapshot: r.snapshot };
  },
};

// ---------------------------------------------------------------- shapes

/** The 75% line for one subject (or overall). Same maths as lib/attendance.ts. */
export interface Margin {
  target: number;
  canSkip: number;
  mustAttend: number | null;
  standing: "safe" | "edge" | "short";
  outlook: {
    remaining: number;
    needFromRemaining: number;
    canMiss: number;
    possible: boolean;
    bestPossible: number;
    projectedAtCurrentRate: number;
  };
}

export interface Snapshot {
  meta: { generatedAt: string; today: string; target: number; demo: boolean; authRequired: boolean; role: "student" | "faculty" };
  config: {
    semester: { label: string; start: string; end: string; endSemStart: string; totalWeeks: number; targetDefault: number };
    student: typeof STUDENT | null;
    periods: Period[];
    faculty: Faculty[];
    subjects: Subject[];
    timetable: Record<string, (SubjectId | null)[]>;
    holidays: { date: string; label: string }[];
    classSize: number;
    pastSemesters: { sem: string; sgpa: number; credits: number }[];
  };
  students: Student[];
  sessions: Session[];
  holidayByDate: Record<string, string>;
  currentWeek: number;
  classAvgAttendance: number;
  facultySummary: FacultySummary[];
  classRows: Record<string, ClassRow[]>;
  /** students: built from their own subjects/timetable */
  personal?: boolean;
  self: null | {
    idx: number;
    marks: Record<string, Mark>;
    summary: (SubjectSummary & { margin: Margin })[];
    total: { attended: number; held: number; remaining: number; od: number; percent: number; margin: Margin };
    weeklyTrend: ReturnType<typeof selfWeeklyTrend>;
    patterns: Record<string, ReturnType<typeof selfPatterns>>;
    days: { date: string; attended: number; held: number; total: number }[];
    nextTeachingDay: { date: string; isToday: boolean };
    marksSummary: SubjectMarks[];
    overallRank: number;
    projectedSgpa: number;
    cgpa: { current: number; projected: number };
  };
}

export type ScanCheckKey = "token" | "session" | "device" | "location" | "duplicate";
export interface ScanCheck {
  key: ScanCheckKey;
  ok: boolean;
  detail: string;
}

export interface LiveToken {
  /** what the QR encodes (wrap it with scanUrl) */
  token: string;
  /** 6 characters students can type instead of scanning */
  code: string;
  window: number;
  rotateMs: number;
  /** when this code leaves the screen */
  expiresAt: string;
  acceptedUntil: string;
  serverNow: string;
}

export interface Geofence {
  lat: number | null;
  lng: number | null;
  radiusM: number;
  located: boolean;
}

export interface LiveScan {
  idx: number;
  roll: string;
  name: string;
  at: string;
  distanceM: number | null;
  /** from the demo crowd rather than a real phone */
  simulated: boolean;
}

export interface LiveAttempt {
  idx: number | null;
  roll: string | null;
  name: string | null;
  at: string;
  check: ScanCheckKey;
  reason: string;
  detail: string;
  simulated: boolean;
}

export interface LiveStart extends LiveToken {
  ok: true;
  sessionId: string;
  date: string;
  subject: Subject;
  period: Period;
  geofence: Geofence;
  simulate: boolean;
}

export interface LiveRoster {
  sessionId: string;
  date: string;
  subject: Subject;
  period: Period;
  open: boolean;
  openedAt: string;
  closedAt: string | null;
  geofence: Geofence;
  rotateMs: number;
  simulate: boolean;
  classSize: number;
  present: number;
  absent: number;
  scans: LiveScan[];
  attempts: LiveAttempt[];
  blocked: number;
  current: LiveToken | null;
  serverNow: string;
}

export interface LiveEnd {
  ok: true;
  session: Session;
  present: number;
  absent: number;
  classSize: number;
  absentees: { idx: number; roll: string; name: string }[];
  scans: LiveScan[];
  attempts: LiveAttempt[];
  blocked: number;
}

export interface OpenClass {
  sessionId: string;
  date: string;
  subject: Subject;
  period: Period;
  openedAt: string;
  rotateMs: number;
  geofence: { radiusM: number; located: boolean };
}

export interface ScanResult {
  ok: boolean;
  /** already marked before this scan */
  already?: boolean;
  /** why it was rejected */
  reason?: string;
  mark?: Mark;
  markedAt?: string;
  /** every check that ran, in order; on rejection the last one is the one that failed */
  checks: ScanCheck[];
  sessionId: string | null;
  subject?: Subject;
  period?: Period;
  distanceM?: number | null;
  demo?: string | null;
}

// ---------------------------------------------------------------- fetch

export class ApiError extends Error {
  status: number;
  code: string;
  body: unknown;
  constructor(status: number, code: string, message: string, body: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; token?: string; timeoutMs?: number } = {},
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 15_000);
  try {
    const res = await fetch(API_BASE + path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...((init.token ?? session?.token) ? { Authorization: `Bearer ${init.token ?? session?.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: ctrl.signal,
    });
    const isJson = (res.headers.get("content-type") ?? "").includes("application/json");
    const data = isJson ? await res.json() : null;
    if (!res.ok || !isJson) {
      const err = data?.error as { code?: string; message?: string } | undefined;
      throw new ApiError(res.status, err?.code ?? (isJson ? "error" : "not_json"), err?.message ?? data?.reason ?? `HTTP ${res.status}`, data);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchSnapshot(): Promise<
  { snapshot: Snapshot; reason?: undefined; needsLogin?: false } | { snapshot: null; reason: string; needsLogin: boolean }
> {
  if (USE_MOCK) return { snapshot: null, reason: "VITE_DATA=mock", needsLogin: false };
  try {
    const s = await api<Snapshot>("/api/snapshot", { timeoutMs: SNAPSHOT_TIMEOUT_MS });
    if (!s?.config || !Array.isArray(s.sessions)) return { snapshot: null, reason: "unexpected response from /api/snapshot", needsLogin: false };
    return { snapshot: s };
  } catch (e) {
    // The API is there but wants a (fresh) sign-in.
    if (e instanceof ApiError && e.status === 401) {
      setSession(null);
      return { snapshot: null, reason: e.message, needsLogin: true };
    }
    const reason =
      e instanceof ApiError ? (e.code === "not_json" ? "no API at /api" : e.message) : e instanceof DOMException ? "API timed out" : String(e);
    return { snapshot: null, reason, needsLogin: false };
  }
}

// ---------------------------------------------------------------- live QR

/** A random id kept in this browser: the server binds it to the first student who scans with it. */
export function deviceId(): string {
  const KEY = "hazri-device-id";
  const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = fresh();
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return (memoryDeviceId ??= fresh());
  }
}
let memoryDeviceId: string | undefined;

/** Phone location, or null when unavailable/denied (needs https or localhost). */
export function getPosition(timeoutMs = 8000): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}

/** What the projector QR should encode: a phone camera opens the scan page with the token. */
export function scanUrl(token: string): string {
  // The public site, also when the class is run from the app (whose own origin is https://localhost).
  return `${API_BASE || window.location.origin}/scan?t=${encodeURIComponent(token)}`;
}

const facultyTokens = new Map<string, string>();

/** Demo mode has no faculty login screen: sign in as the subject's faculty behind the scenes. */
async function facultyToken(facultyId: string): Promise<string> {
  if (session && (session.role === "admin" || (session.role === "faculty" && session.id === facultyId))) return session.token;
  const cached = facultyTokens.get(facultyId);
  if (cached) return cached;
  const r = await api<{ token: string }>("/api/auth/demo", { body: { role: "faculty", id: facultyId } });
  facultyTokens.set(facultyId, r.token);
  return r.token;
}

export const live = {
  start: async (
    facultyId: string,
    body: { sessionId: string; lat?: number; lng?: number; radiusM?: number; rotateSeconds?: number; simulateCrowd?: boolean },
  ) => api<LiveStart>("/api/live/start", { body, token: await facultyToken(facultyId) }),

  /** Poll this while live: roster, blocked attempts and the current code in one call. */
  roster: async (facultyId: string, sessionId: string) =>
    api<LiveRoster>(`/api/live/${encodeURIComponent(sessionId)}`, { token: await facultyToken(facultyId) }),

  end: async (facultyId: string, sessionId: string) =>
    api<LiveEnd>(`/api/live/${encodeURIComponent(sessionId)}/end`, { method: "POST", token: await facultyToken(facultyId) }),

  /** Classes taking attendance right now. */
  open: () => api<OpenClass[]>("/api/live/open"),

  /**
   * Scan as the signed-in (demo) student: { token } from the QR, { code }
   * typed from the projector, or in demo mode { sessionId, demo }. A rejected
   * scan resolves (it doesn't throw) with ok: false and the failed check.
   */
  scan: async (body: {
    token?: string;
    code?: string;
    sessionId?: string;
    demo?: "camera" | "screenshot" | "far";
    lat?: number;
    lng?: number;
    accuracy?: number;
  }): Promise<ScanResult> => {
    try {
      return await api<ScanResult>("/api/live/scan", { body: { ...body, deviceId: deviceId() } });
    } catch (e) {
      if (e instanceof ApiError && e.status === 422 && e.body) return e.body as ScanResult;
      throw e;
    }
  },
};

// ---------------------------------------------------------------- admin

const ADMIN_KEY = "hazri-admin-token";
let adminToken: string | null = (() => {
  try {
    return sessionStorage.getItem(ADMIN_KEY);
  } catch {
    return null;
  }
})();

function keepAdminToken(token: string | null) {
  adminToken = token;
  try {
    if (token) sessionStorage.setItem(ADMIN_KEY, token);
    else sessionStorage.removeItem(ADMIN_KEY);
  } catch {
    // private mode: keep it in memory only
  }
}

/** The signed-in admin's token, else one from the admin panel's own (demo) sign-in. */
function adminAuth(): string | undefined {
  return session?.role === "admin" ? session.token : (adminToken ?? undefined);
}

export const admin = {
  /** Already signed in (token still valid)? Resolves the admin's name, or null. */
  async whoami(): Promise<string | null> {
    if (!adminToken) return null;
    try {
      const me = await api<{ role: string; profile: { name: string } }>("/api/auth/me", { token: adminToken });
      if (me.role === "admin") return me.profile.name;
    } catch {
      // expired or wrong server
    }
    keepAdminToken(null);
    return null;
  },
  /** Demo mode: become admin without a password. Throws ApiError 403 when the server requires sign-in. */
  async demoSignIn(): Promise<string> {
    const r = await api<{ token: string; user: { name: string } }>("/api/auth/demo", { body: { role: "admin" } });
    keepAdminToken(r.token);
    return r.user.name;
  },
  async signIn(id: string, password: string): Promise<string> {
    const r = await api<{ token: string; user: { role: string; name: string } }>("/api/auth/login", { body: { id, password } });
    if (r.user.role !== "admin") throw new ApiError(403, "forbidden", "That account isn't an admin", null);
    keepAdminToken(r.token);
    return r.user.name;
  },
  signOut() {
    keepAdminToken(null);
  },
  get<T>(path: string) {
    return api<T>(path, { token: adminAuth() });
  },
  send<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) {
    return api<T>(path, { method, body, token: adminAuth() });
  },
};

// ---------------------------------------------------------------- my subjects (personal tracker)

export interface MySubject {
  id: string;
  name: string;
  short: string;
  code: string;
  type: "theory" | "lab";
  credits: number;
  facultyName: string;
  room: string;
  color: string;
  baseHeld: number;
  baseAttended: number;
}

export interface MyDay {
  date: string;
  weekday: number;
  holiday: string | null;
  hours: { period: Period; subject: { id: string; short: string; name: string; color: string }; mark: "P" | "A" | "OD" | "C" | null }[];
}

/** What the server's AI read off a timetable photo (see server/src/ai.ts). */
export interface AiTimetable {
  periods: { no: number; start: string; end: string }[];
  subjects: { code: string; name: string; faculty: string; lab: boolean }[];
  slots: { day: number; period: number; codes: string[]; lab: boolean; text: string }[];
}

export const mine = {
  /** Read a timetable photo with AI (a data: URL). ApiError 501 = AI not set up on this server. */
  readTimetablePhoto: (image: string) => api<AiTimetable & { ok: true }>("/api/me/timetable/read", { body: { image } }),
  subjects: () => api<MySubject[]>("/api/me/subjects"),
  addSubject: (s: Partial<MySubject> & { name: string; heldBefore?: number; attendedBefore?: number }) =>
    api<{ subject: MySubject }>("/api/me/subjects", { body: s }),
  editSubject: (id: string, s: Partial<MySubject> & { heldBefore?: number; attendedBefore?: number }) =>
    api<{ subject: MySubject }>(`/api/me/subjects/${encodeURIComponent(id)}`, { method: "PATCH", body: s }),
  deleteSubject: (id: string) => api<{ ok: true }>(`/api/me/subjects/${encodeURIComponent(id)}`, { method: "DELETE" }),
  timetable: () => api<{ periods: Period[]; slots: { weekday: number; period: number; subject: string }[] }>("/api/me/timetable"),
  setSlot: (weekday: number, period: number, subjectId: string | null) =>
    api<{ ok: true }>("/api/me/timetable", { method: "PUT", body: { weekday, period, subjectId } }),
  setTimetable: (slots: { weekday: number; period: number; subjectId: string | null }[], replace = false) =>
    api<{ ok: true }>("/api/me/timetable", { method: "PUT", body: { slots, replace } }),
  day: (date: string) => api<MyDay>(`/api/me/day?date=${date}`),
  mark: (date: string, period: number, mark: "P" | "A" | "OD" | "C" | null) =>
    api<{ day: MyDay }>("/api/me/attendance", { method: "PUT", body: { date, period, mark } }),
};

export const myScores = {
  get: () =>
    api<{
      components: { theory: { key: string; label: string; max: number }[]; lab: { key: string; label: string; max: number }[] };
      scores: { subjectId: string; component: string; value: number }[];
    }>("/api/me/scores"),
  set: (subjectId: string, component: string, value: number | null) =>
    api<{ ok: true }>("/api/me/scores", { method: "PUT", body: { subjectId, component, value } }),
};
