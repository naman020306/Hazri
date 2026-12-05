import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { motion } from "motion/react";
import { GraduationCap, KeyRound, LoaderCircle, LogIn, ShieldCheck, Sparkles, UserRound, Users } from "lucide-react";
import { ROLE_HOME, ROLE_PAGES, signInWithGoogle, signInWithPassword, type AuthSession } from "../data/source";
import { auth } from "../data/api";
import { EASE_OUT } from "../components/motion";
import { Segmented, cx } from "../components/ui";

type Who = "student" | "faculty" | "admin";

const WHO: Record<Who, { label: string; idLabel: string; placeholder: string; icon: typeof Users }> = {
  student: { label: "Student", idLabel: "Roll number", placeholder: "24CSE042", icon: GraduationCap },
  faculty: { label: "Faculty", idLabel: "Faculty ID", placeholder: "f2", icon: Users },
  admin: { label: "Admin", idLabel: "Admin ID", placeholder: "admin", icon: ShieldCheck },
};

/** Seeded demo accounts (see server/README.md), so anyone can try each role in one click. */
const DEMO: { who: Who; id: string; password: string; blurb: string }[] = [
  { who: "student", id: "24CSE042", password: "student123", blurb: "Attendance, 75% planner, marks, QR scan" },
  { who: "faculty", id: "f2", password: "faculty123", blurb: "Live QR class, faculty analytics" },
  { who: "admin", id: "admin", password: "admin123", blurb: "Students, marks, timetable, settings" },
];

// Minimal typing for Google Identity Services.
interface GoogleId {
  initialize(o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: "popup" }): void;
  renderButton(el: HTMLElement, o: Record<string, unknown>): void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

function loadGoogleScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Couldn't load Google sign-in"));
    document.head.appendChild(s);
  });
}

export function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const [who, setWho] = useState<Who>("student");
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [googleId, setGoogleId] = useState<string | null | undefined>(undefined);
  const [signup, setSignup] = useState(false);
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState("");
  const [created, setCreated] = useState("");
  const googleBtn = useRef<HTMLDivElement>(null);

  const done = (s: AuthSession) => {
    const allowed = ROLE_PAGES[s.role];
    navigate(from && allowed.includes(from) ? from : ROLE_HOME[s.role], { replace: true });
  };

  const run = async (key: string, fn: () => Promise<AuthSession>) => {
    setBusy(key);
    setError("");
    try {
      done(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  // Google button, when the server has a client ID.
  useEffect(() => {
    auth
      .config()
      .then((c) => setGoogleId(c.googleClientId))
      .catch(() => setGoogleId(null));
  }, []);
  useEffect(() => {
    if (!googleId || !googleBtn.current) return;
    let cancelled = false;
    loadGoogleScript()
      .then(() => {
        if (cancelled || !googleBtn.current || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: googleId,
          ux_mode: "popup",
          callback: (r) => void run("google", () => signInWithGoogle(r.credential)),
        });
        const dark = document.documentElement.classList.contains("dark");
        window.google.accounts.id.renderButton(googleBtn.current, {
          theme: dark ? "filled_black" : "outline",
          size: "large",
          shape: "pill",
          text: "continue_with",
          width: Math.min(360, googleBtn.current.clientWidth || 360),
        });
      })
      .catch((e) => setError(e.message));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleId]);

  const meta = WHO[who];
  return (
    <div className="relative grid min-h-screen place-items-center overflow-hidden bg-bg px-4 py-10">
      <div aria-hidden className="pointer-events-none absolute -top-40 left-1/2 size-[640px] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(99,102,241,0.22),transparent_65%)]" />
      <div aria-hidden className="pointer-events-none absolute -bottom-48 -left-24 size-[520px] rounded-full bg-[radial-gradient(circle,rgba(168,85,247,0.16),transparent_65%)]" />

      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.6, ease: EASE_OUT }}
        className="relative w-full max-w-[440px]"
      >
        <div className="mb-6 flex items-center justify-center gap-3">
          <span className="grid size-11 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-500 text-white shadow-lg shadow-indigo-500/30">
            <Sparkles size={20} />
          </span>
          <div>
            <p className="text-xl font-extrabold tracking-tight text-ink">Hazri</p>
            <p className="text-xs font-medium text-muted">Smart Attendance</p>
          </div>
        </div>

        <div className="rounded-3xl border border-line bg-surface p-6 shadow-2xl shadow-indigo-500/5 sm:p-7">
          <h1 className="text-lg font-bold text-ink">Sign in</h1>
          <p className="mt-1 text-[13px] text-muted">Students, faculty and admins each see their own workspace.</p>

          <div className="mt-5">
            <Segmented<Who>
              value={who}
              onChange={(w) => {
                setWho(w);
                setError("");
              }}
              options={(Object.keys(WHO) as Who[]).map((w) => {
                const Icon = WHO[w].icon;
                return {
                  value: w,
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <Icon size={14} /> {WHO[w].label}
                    </span>
                  ),
                };
              })}
            />
          </div>

          {signup ? (
            <form
              className="mt-5 space-y-3"
              onSubmit={async (e) => {
                e.preventDefault();
                setError("");
                if (password !== confirm) return setError("Passwords don't match");
                setBusy("signup");
                try {
                  const r = await auth.signup(id.trim(), name.trim(), password);
                  setCreated(`${r.message} Your username is ${r.username}.`);
                  setPassword("");
                  setConfirm("");
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(null);
                }
              }}
            >
              <p className="text-[13px] font-semibold text-ink">Create a student account</p>
              {created ? (
                <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-[13px] text-emerald-700 dark:text-emerald-300">{created}</p>
              ) : (
                <>
                  {[
                    { label: "Username (your roll number works best)", value: id, set: setId, type: "text", auto: "username", ph: "24CSE061" },
                    { label: "Full name", value: name, set: setName, type: "text", auto: "name", ph: "Your name" },
                    { label: "Password (6+ characters)", value: password, set: setPassword, type: "password", auto: "new-password", ph: "" },
                    { label: "Confirm password", value: confirm, set: setConfirm, type: "password", auto: "new-password", ph: "" },
                  ].map((f) => (
                    <label key={f.label} className="block">
                      <span className="mb-1 block text-[12px] font-semibold text-muted">{f.label}</span>
                      <input
                        type={f.type}
                        className="w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-sm text-ink outline-none transition-colors focus:border-primary"
                        value={f.value}
                        onChange={(e) => f.set(e.target.value)}
                        placeholder={f.ph}
                        autoComplete={f.auto}
                        required
                      />
                    </label>
                  ))}
                  {error && <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[13px] text-rose-600 dark:text-rose-400">{error}</p>}
                  <button type="submit" disabled={!!busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-purple-500 py-3 text-sm font-bold text-white disabled:opacity-60">
                    {busy === "signup" ? <LoaderCircle size={16} className="animate-spin" /> : <UserRound size={16} />} Create account
                  </button>
                </>
              )}
              <button type="button" onClick={() => { setSignup(false); setCreated(""); setError(""); }} className="w-full text-center text-[12.5px] font-semibold text-primary">
                Back to sign in
              </button>
            </form>
          ) : (
          <form
            className="mt-5 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run("password", () => signInWithPassword(id.trim(), password));
            }}
          >
            <label className="block">
              <span className="mb-1 block text-[12px] font-semibold text-muted">{meta.idLabel}</span>
              <div className="relative">
                <UserRound size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
                <input
                  className="w-full rounded-xl border border-line bg-surface-2 py-2.5 pr-3 pl-9 text-sm text-ink outline-none transition-colors focus:border-primary"
                  value={id}
                  onChange={(e) => setId(e.target.value)}
                  placeholder={meta.placeholder}
                  autoComplete="username"
                  required
                />
              </div>
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] font-semibold text-muted">Password</span>
              <div className="relative">
                <KeyRound size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
                <input
                  type="password"
                  className="w-full rounded-xl border border-line bg-surface-2 py-2.5 pr-3 pl-9 text-sm text-ink outline-none transition-colors focus:border-primary"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>
            </label>
            {error && (
              <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[13px] text-rose-600 dark:text-rose-400">
                {error}
              </motion.p>
            )}
            <motion.button
              type="submit"
              whileTap={{ scale: 0.97 }}
              disabled={!!busy}
              className="shimmer flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-purple-500 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-500/30 disabled:opacity-60"
            >
              {busy === "password" ? <LoaderCircle size={16} className="animate-spin" /> : <LogIn size={16} />} Sign in as {meta.label.toLowerCase()}
            </motion.button>
            {who === "student" && (
              <p className="text-center text-[12.5px] text-muted">
                New student?{" "}
                <button type="button" onClick={() => { setSignup(true); setError(""); }} className="font-bold text-primary">
                  Create an account
                </button>
              </p>
            )}
          </form>
          )}

          <div className="my-5 flex items-center gap-3 text-[11px] font-semibold tracking-wider text-muted uppercase">
            <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
          </div>

          {googleId ? (
            <div className="flex justify-center">
              <div ref={googleBtn} className={cx("w-full max-w-[360px]", busy === "google" && "pointer-events-none opacity-60")} />
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-line px-3 py-2.5 text-center text-[12px] text-muted">
              {googleId === undefined ? "Checking sign-in options…" : "Google sign-in appears here once the server has a GOOGLE_CLIENT_ID."}
            </p>
          )}

          <div className="mt-6">
            <p className="mb-2 text-[12px] font-semibold text-muted">Just looking? Try a demo account</p>
            <div className="grid gap-2">
              {DEMO.map((d) => {
                const Icon = WHO[d.who].icon;
                return (
                  <motion.button
                    key={d.who}
                    type="button"
                    whileHover={{ x: 3 }}
                    whileTap={{ scale: 0.98 }}
                    disabled={!!busy}
                    onClick={() => void run(`demo-${d.who}`, () => signInWithPassword(d.id, d.password))}
                    className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-left transition-colors hover:border-primary/50 disabled:opacity-60"
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                      {busy === `demo-${d.who}` ? <LoaderCircle size={15} className="animate-spin" /> : <Icon size={15} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-bold text-ink">
                        Demo {WHO[d.who].label.toLowerCase()} <span className="font-mono text-[11.5px] font-semibold text-muted">{d.id}</span>
                      </span>
                      <span className="block truncate text-[11.5px] text-muted">{d.blurb}</span>
                    </span>
                  </motion.button>
                );
              })}
            </div>
          </div>
        </div>
        <p className="mt-4 text-center text-[11.5px] text-muted">Demo data resets from time to time. Don't use real passwords here.</p>
      </motion.div>
    </div>
  );
}
