import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useAnimate } from "motion/react";
import { Camera, CircleCheck, CircleX, LoaderCircle, MapPin, QrCode, RotateCcw, ShieldCheck, Smartphone, Timer } from "lucide-react";
import { AUTH_ON, DATA_SOURCE, NOW, PERIODS, STUDENT, SUBJECT_BY_ID, nextTeachingDay, refreshData, scheduleFor, type ScheduleSlot, type SubjectId } from "../data/source";
import { getPosition, live as liveApi, type OpenClass, type ScanResult } from "../data/api";
import { fmtTime, toMinutes } from "../lib/dates";
import { useToast } from "../lib/toast";
import { Confetti, EASE_OUT, RevealGroup } from "../components/motion";
import { Card, CardHeader, PageHeader, SubjectChip, cx } from "../components/ui";
import { QrScanner } from "../components/QrScanner";

/** The token inside a Hazri class QR: the QR holds ".../scan?t=TOKEN" (or the bare token). */
function tokenFromQr(text: string): string | null {
  let t = text.trim();
  try {
    const u = new URL(t);
    t = u.searchParams.get("t") ?? "";
  } catch {
    // not a URL: maybe the bare token
  }
  return /^[\w-]+\.\d+\.[\w-]+$/.test(t) ? t : null;
}

type Scenario = "ok" | "screenshot" | "far";
type StepState = "idle" | "run" | "ok" | "fail";
type Phase = "idle" | "scanning" | "verifying" | "done";

const GEOFENCE_M = 30;

/** On the API, scans are checked by the server against a class that is really live. */
const API = DATA_SOURCE === "api";

/** Which server check each of the three on-screen steps shows. */
const STEP_CHECK = { loc: ["location"], dev: ["device"], tok: ["token", "session", "duplicate"] } as const;

/** Today's live class, else the next one; undefined when the timetable is empty. */
function pickClass(): { slot: ScheduleSlot | undefined; live: boolean } {
  const nowMin = NOW.getHours() * 60 + NOW.getMinutes();
  const today = nextTeachingDay();
  const slots = scheduleFor(today.date).filter((s) => s.subject);
  if (today.isToday) {
    const live = slots.find((s) => nowMin >= toMinutes(s.period.start) && nowMin < toMinutes(s.period.end));
    if (live) return { slot: live, live: true };
  }
  return { slot: slots.length ? slots[Math.min(2, slots.length - 1)] : undefined, live: false };
}

const STEPS = [
  { key: "loc", icon: MapPin, title: "Location", ok: (s: Scenario) => s !== "far" },
  { key: "dev", icon: Smartphone, title: "Device", ok: () => true },
  { key: "tok", icon: Timer, title: "QR token", ok: (s: Scenario) => s !== "screenshot" },
] as const;

function stepDetail(key: string, scenario: Scenario, state: StepState): string {
  if (state === "idle") return key === "loc" ? `Must be within ${GEOFENCE_M} m of the room` : key === "dev" ? "Must be your registered phone" : "Code must be < 10 s old";
  if (state === "run") return "Checking…";
  if (key === "loc") return scenario === "far" ? "You are 412 m away (Hostel B) — outside the classroom" : "14 m from the classroom · inside geofence";
  if (key === "dev") return "Registered device · bound to " + STUDENT.roll;
  return scenario === "screenshot" ? "Token is 37 s old — looks like a forwarded screenshot" : "Token is 3 s old · signature valid";
}

function ResultMark({ ok }: { ok: boolean }) {
  return (
    <div className="relative grid place-items-center">
      {[0, 1].map((i) => (
        <motion.span
          key={i}
          className="absolute size-24 rounded-full border-2 border-white/70"
          initial={{ scale: 0.8, opacity: 0.8 }}
          animate={{ scale: 2.2, opacity: 0 }}
          transition={{ duration: 0.3, delay: 0.2 + i * 0.35, ease: "easeOut" }}
        />
      ))}
      <motion.svg viewBox="0 0 52 52" className="size-24" initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 15 }}>
        <motion.circle
          cx="26"
          cy="26"
          r="23"
          fill="none"
          stroke="white"
          strokeWidth="3"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.18, ease: EASE_OUT }}
        />
        {ok ? (
          <motion.path
            d="M15 27l7 7 15-16"
            fill="none"
            stroke="white"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ delay: 0.07, duration: 0.16, ease: EASE_OUT }}
          />
        ) : (
          <>
            <motion.path d="M18 18l16 16" stroke="white" strokeWidth="4" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.07, duration: 0.25 }} />
            <motion.path d="M34 18L18 34" stroke="white" strokeWidth="4" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.1, duration: 0.25 }} />
          </>
        )}
      </motion.svg>
    </div>
  );
}

export function ScanAttendance() {
  const toast = useToast();
  const { slot, live } = pickClass();
  const [phase, setPhase] = useState<Phase>("idle");
  const [scenario, setScenario] = useState<Scenario>("ok");
  const [steps, setSteps] = useState<StepState[]>(["idle", "idle", "idle"]);
  const [result, setResult] = useState<{ ok: boolean; at: string; receipt: string } | null>(null);
  const [fire, setFire] = useState(0);
  const timers = useRef<number[]>([]);
  const [screen, animateScreen] = useAnimate<HTMLDivElement>();

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const later = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));

  // API: the class taking attendance right now, and what the server said per step.
  const [openCls, setOpenCls] = useState<OpenClass | null>(null);
  const [details, setDetails] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!API) return;
    let stop = false;
    const poll = () =>
      liveApi
        .open()
        .then((list) => !stop && setOpenCls(list[0] ?? null))
        .catch(() => {});
    void poll();
    const id = window.setInterval(poll, 5000);
    // Opened from the projector QR with a phone camera: scan straight away.
    const t = new URLSearchParams(window.location.search).get("t");
    if (t) void runApi("ok", t);
    return () => {
      stop = true;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Real sign-ins: the camera reads the projector QR (or the student types its code).
  const real = API && AUTH_ON;
  const [camera, setCamera] = useState(false);
  const [typed, setTyped] = useState("");

  const runApi = async (s: Scenario, token?: string, code?: string) => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setScenario(s);
    setResult(null);
    setDetails({});
    setSteps(["idle", "idle", "idle"]);
    setPhase("scanning");
    let res: ScanResult;
    try {
      const cls = token || code ? null : (await liveApi.open())[0];
      if (!token && !code && !cls) {
        setPhase("idle");
        toast("No class is live right now. Start one from Live QR Session, then scan here.");
        return;
      }
      const pos = s === "far" ? null : await getPosition(6000);
      res = await liveApi.scan({
        ...(token ? { token } : code ? { code } : { sessionId: cls!.sessionId, demo: s === "ok" ? "camera" : s }),
        ...(pos ?? {}),
      });
    } catch (e) {
      setPhase("idle");
      toast(e instanceof Error ? e.message : "Couldn't reach the server");
      return;
    }
    // Replay the server's verdict through the same step-by-step animation.
    const byStep = STEPS.map((step) => {
      const checks = res.checks.filter((c) => (STEP_CHECK[step.key] as readonly string[]).includes(c.key));
      if (!checks.length) return { state: "idle" as StepState, detail: "" };
      const bad = checks.find((c) => !c.ok);
      return { state: (bad ? "fail" : "ok") as StepState, detail: (bad ?? checks[checks.length - 1]).detail };
    });
    setDetails(Object.fromEntries(STEPS.map((step, i) => [step.key, byStep[i].detail])));
    let t = 900;
    later(t, () => setPhase("verifying"));
    STEPS.forEach((_, i) => {
      if (byStep[i].state === "idle") return;
      later(t, () => setSteps((prev) => prev.map((v, j) => (j === i ? "run" : v))));
      t += 600;
      later(t, () => setSteps((prev) => prev.map((v, j) => (j === i ? byStep[i].state : v))));
    });
    later(t + 150, () => {
      setPhase("done");
      const at = new Date().toLocaleTimeString("en-IN");
      if (res.ok) {
        setResult({ ok: true, at, receipt: `HZ-${(res.markedAt ?? new Date().toISOString()).replace(/\D/g, "").slice(-6)}` });
        setFire(Date.now());
        toast(res.already ? "You were already marked present" : `Marked present for ${res.subject?.short} · Hour ${res.period?.no}`);
        void refreshData();
      } else {
        setResult({ ok: false, at, receipt: "" });
        toast(res.reason ?? "Scan rejected");
        if (screen.current) animateScreen(screen.current, { x: [0, -14, 14, -10, 10, -5, 5, 0] }, { duration: 0.22 });
      }
    });
  };

  const run = (s: Scenario) => {
    if (real) {
      setCamera(true);
      return;
    }
    if (API) {
      void runApi(s);
      return;
    }
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setScenario(s);
    setResult(null);
    setSteps(["idle", "idle", "idle"]);
    setPhase("scanning");
    let t = 1400;
    later(t, () => setPhase("verifying"));
    let failed = false;
    STEPS.forEach((step, i) => {
      later(t, () => {
        if (failed) return;
        setSteps((prev) => prev.map((v, j) => (j === i ? "run" : v)));
      });
      t += 700;
      later(t, () => {
        if (failed) return;
        const ok = step.ok(s);
        setSteps((prev) => prev.map((v, j) => (j === i ? (ok ? "ok" : "fail") : v)));
        if (!ok) {
          failed = true;
          setPhase("done");
          setResult({ ok: false, at: new Date().toLocaleTimeString("en-IN"), receipt: "" });
          if (screen.current) animateScreen(screen.current, { x: [0, -14, 14, -10, 10, -5, 5, 0] }, { duration: 0.22 });
        }
      });
    });
    later(t + 150, () => {
      if (failed) return;
      setPhase("done");
      const receipt = `HZ-${Date.now().toString(36).toUpperCase().slice(-6)}`;
      setResult({ ok: true, at: new Date().toLocaleTimeString("en-IN"), receipt });
      setFire(Date.now());
      toast(`Marked present for ${slot?.subject?.short ?? "class"} · Hour ${slot?.period.no ?? ""}`);
    });
  };

  const reset = () => {
    timers.current.forEach(clearTimeout);
    setPhase("idle");
    setSteps(["idle", "idle", "idle"]);
    setResult(null);
  };

  // A teacher's live class may be for a subject this student hasn't added: use the class's own details then.
  const subject = API && openCls ? (SUBJECT_BY_ID[openCls.subject.id as SubjectId] ?? openCls.subject) : slot?.subject;
  const period = API && openCls ? (PERIODS[openCls.period.no - 1] ?? openCls.period) : slot ? PERIODS[slot.period.no - 1] : undefined;
  if (!subject || !period) {
    return (
      <div>
        <PageHeader title="Mark attendance" description="Scan the QR your teacher shows on the projector." />
        <Card className="p-6 text-center">
          <p className="text-[15px] font-semibold text-ink">No class to scan right now</p>
          <p className="mt-1 text-[13px] text-muted">
            When your teacher opens a live QR class it shows up here. To see your own upcoming classes, add your timetable in My subjects.
          </p>
        </Card>
      </div>
    );
  }
  const isLive = API ? !!openCls : live;
  const detailFor = (key: string, st: StepState) => (API && (st === "ok" || st === "fail") && details[key] ? details[key] : stepDetail(key, scenario, st));
  const busy = phase === "scanning" || phase === "verifying";
  const passed = steps.filter((s) => s === "ok").length;

  return (
    <div>
      <PageHeader
        title="Mark attendance"
        description="Scan the QR on the projector. Hazri checks your location, your device and the code's age — so proxies and forwarded screenshots don't work."
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)]">
        {/* Phone */}
        <motion.div
          className="mx-auto w-full max-w-[360px]"
          initial={{ opacity: 0, y: 30, rotate: -3 }}
          animate={{ opacity: 1, y: 0, rotate: 0 }}
          transition={{ type: "spring", stiffness: 160, damping: 18, delay: 0.1 }}
        >
          <motion.div
            animate={{ y: [0, -6, 0] }}
            transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
            className="relative rounded-[2.6rem] border border-line bg-surface p-3 shadow-2xl shadow-indigo-500/10"
          >
            <Confetti fire={fire} count={40} spread={190} />
            <div ref={screen} className="relative overflow-hidden rounded-[2rem] bg-[#07080d]">
              <div className="flex items-center justify-between px-5 pt-4 text-[11px] font-semibold text-white/70">
                <span>{new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>
                <span className="h-5 w-20 rounded-full bg-black" />
                <span>5G</span>
              </div>
              <div className="relative mx-auto my-6 aspect-square w-[78%]">
                <div className="absolute inset-0 rounded-3xl bg-[radial-gradient(circle_at_30%_20%,#2a2f45,#0d0f17_70%)]" />
                <AnimatePresence>
                  {phase === "scanning" && (
                    <motion.div
                      key="qr"
                      initial={{ opacity: 0, scale: 1.25, filter: "blur(10px)" }}
                      animate={{ opacity: 0.92, scale: 1, filter: "blur(0px)" }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      transition={{ duration: 0.3, ease: EASE_OUT }}
                      className="absolute inset-[18%] grid place-items-center rounded-xl bg-white p-2"
                    >
                      <QrCode className="size-full text-black" strokeWidth={1.2} />
                    </motion.div>
                  )}
                  {phase === "verifying" && (
                    <motion.div
                      key="verifying"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="absolute inset-0 grid place-items-center rounded-3xl bg-black/55"
                    >
                      <div className="text-center">
                        <LoaderCircle className="mx-auto size-12 animate-spin text-white" />
                        <p className="mt-3 text-xs font-semibold text-white/80 tabular">{passed}/3 checks passed</p>
                      </div>
                    </motion.div>
                  )}
                  {phase === "done" && result && (
                    <motion.div
                      key={result.ok ? "ok" : "fail"}
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ type: "spring", stiffness: 300, damping: 22 }}
                      className={cx("absolute inset-0 grid place-items-center rounded-3xl", result.ok ? "bg-emerald-500" : "bg-rose-500")}
                    >
                      <div className="text-center text-white">
                        <ResultMark ok={result.ok} />
                        <motion.p initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="mt-3 text-lg font-extrabold">
                          {result.ok ? "Marked present" : "Rejected"}
                        </motion.p>
                        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 0.9 }} transition={{ delay: 0.1 }} className="text-xs">
                          {result.at}
                        </motion.p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                {["top-0 left-0 border-t-4 border-l-4 rounded-tl-3xl", "top-0 right-0 border-t-4 border-r-4 rounded-tr-3xl", "bottom-0 left-0 border-b-4 border-l-4 rounded-bl-3xl", "bottom-0 right-0 border-b-4 border-r-4 rounded-br-3xl"].map(
                  (c, i) => (
                    <motion.span
                      key={c}
                      className={cx("absolute size-12 border-indigo-400", c)}
                      animate={phase === "scanning" ? { scale: [1, 0.86, 1], opacity: [1, 0.6, 1] } : { scale: 1, opacity: 1 }}
                      transition={phase === "scanning" ? { duration: 0.9, repeat: Infinity, delay: i * 0.05 } : { duration: 0.2 }}
                      style={{ transformOrigin: c.includes("top-0 left-0") ? "0 0" : c.includes("top-0 right-0") ? "100% 0" : c.includes("bottom-0 left-0") ? "0 100%" : "100% 100%" }}
                    />
                  ),
                )}
                {(phase === "idle" || phase === "scanning") && (
                  <span className="scan-line absolute inset-x-[8%] h-0.5 rounded-full bg-indigo-400 shadow-[0_0_16px_4px_rgba(129,140,248,0.7)]" />
                )}
              </div>
              <AnimatePresence mode="wait">
                <motion.p
                  key={`${phase}-${result?.ok}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                  className="px-6 text-center text-[13px] font-medium text-white/80"
                >
                  {phase === "idle" && "Point your camera at the projector"}
                  {phase === "scanning" && "Reading code…"}
                  {phase === "verifying" && "Verifying…"}
                  {phase === "done" && result?.ok && `Receipt ${result.receipt}`}
                  {phase === "done" && result && !result.ok && "Ask your faculty if you think this is wrong"}
                </motion.p>
              </AnimatePresence>
              <div className="p-5">
                {phase === "done" ? (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    onClick={reset}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white/10 py-3.5 text-sm font-bold text-white transition-colors hover:bg-white/15"
                  >
                    <RotateCcw size={16} /> Scan again
                  </motion.button>
                ) : (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    whileHover={{ scale: busy ? 1 : 1.02 }}
                    onClick={() => run("ok")}
                    disabled={busy}
                    className="shimmer flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-500 py-3.5 text-sm font-bold text-white shadow-lg shadow-indigo-500/30 disabled:opacity-60"
                  >
                    <Camera size={17} /> {busy ? "Scanning…" : "Scan QR code"}
                  </motion.button>
                )}
              </div>
            </div>
          </motion.div>
          {camera && (
            <QrScanner
              onClose={() => setCamera(false)}
              onResult={(text) => {
                setCamera(false);
                const t = tokenFromQr(text);
                if (t) void runApi("ok", t);
                else toast("That isn't a Hazri class QR code");
              }}
            />
          )}
          {real ? (
            <form
              className="mt-4 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const c = typed.toUpperCase().replace(/[^A-Z0-9]/g, "");
                if (c.length !== 6) return toast("The code on the projector has 6 letters/digits");
                setTyped("");
                void runApi("ok", undefined, c);
              }}
            >
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                maxLength={8}
                autoCapitalize="characters"
                autoComplete="off"
                placeholder="Or type the code"
                aria-label="Code from the projector"
                className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2.5 font-mono text-sm tracking-widest text-ink outline-none placeholder:font-sans placeholder:tracking-normal focus:border-primary"
              />
              <button type="submit" disabled={busy} className="rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
                Mark
              </button>
            </form>
          ) : (
          <div className="mt-4 grid grid-cols-2 gap-2">
            {[
              { s: "screenshot" as const, label: "Try a forwarded screenshot" },
              { s: "far" as const, label: "Try from the hostel" },
            ].map((b) => (
              <motion.button
                key={b.s}
                type="button"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.96 }}
                onClick={() => run(b.s)}
                disabled={busy}
                className="rounded-xl border border-line bg-surface px-3 py-2.5 text-[12.5px] font-semibold text-ink transition-colors hover:bg-surface-2 disabled:opacity-50"
              >
                {b.label}
              </motion.button>
            ))}
          </div>
          )}
        </motion.div>

        <RevealGroup className="space-y-5">
          <Card>
            <CardHeader
              icon={QrCode}
              title={isLive ? "Class in progress" : API ? "No class is live" : "Demo class"}
              subtitle={isLive ? "Attendance window is open" : real ? "When your teacher opens a live class, scan its QR here" : API ? "Start one from Live QR Session, then scan here" : "No class is running right now — using the next one for the demo"}
              action={
                isLive ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    <span className="live-dot size-1.5 rounded-full bg-emerald-500" /> Live
                  </span>
                ) : undefined
              }
            />
            <div className="flex flex-wrap items-center gap-4 p-5">
              <motion.span
                whileHover={{ rotate: -8, scale: 1.08 }}
                className="grid size-14 place-items-center rounded-2xl text-lg font-extrabold text-white shadow-lg"
                style={{ background: subject.color, boxShadow: `0 10px 24px -8px ${subject.color}` }}
              >
                {subject.short.slice(0, 3)}
              </motion.span>
              <div className="min-w-0 flex-1">
                <p className="text-lg font-bold text-ink">{subject.name}</p>
                <p className="text-sm text-muted">
                  Hour {period.no} · {fmtTime(period.start)} – {fmtTime(period.end)} · {subject.room}
                </p>
              </div>
              <SubjectChip name={subject.code} color={subject.color} />
            </div>
          </Card>

          <Card>
            <CardHeader icon={ShieldCheck} title="Verification" subtitle="All three checks must pass" />
            <ol className="relative space-y-2 p-5">
              {STEPS.map((step, i) => {
                const st = steps[i];
                return (
                  <motion.li
                    key={step.key}
                    layout
                    animate={st === "fail" ? { x: [0, -6, 6, -3, 3, 0] } : { x: 0 }}
                    transition={{ duration: 0.16 }}
                    className={cx(
                      "flex items-center gap-3 rounded-xl border p-3.5 transition-colors duration-300",
                      st === "ok" && "border-emerald-500/30 bg-emerald-500/5",
                      st === "fail" && "border-rose-500/40 bg-rose-500/5",
                      st === "run" && "border-primary/40 bg-primary-soft",
                      st === "idle" && "border-line bg-surface-2",
                    )}
                  >
                    <span
                      className={cx(
                        "grid size-10 shrink-0 place-items-center rounded-xl transition-colors duration-300",
                        st === "ok" ? "bg-emerald-500 text-white" : st === "fail" ? "bg-rose-500 text-white" : st === "run" ? "bg-primary text-white" : "bg-surface text-muted",
                      )}
                    >
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.span
                          key={st}
                          initial={{ scale: 0, rotate: -90 }}
                          animate={{ scale: 1, rotate: 0 }}
                          exit={{ scale: 0, rotate: 90 }}
                          transition={{ duration: 0.18 }}
                          className="grid place-items-center"
                        >
                          {st === "run" ? <LoaderCircle size={18} className="animate-spin" /> : st === "ok" ? <CircleCheck size={18} /> : st === "fail" ? <CircleX size={18} /> : <step.icon size={18} />}
                        </motion.span>
                      </AnimatePresence>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-ink">{step.title}</p>
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.p
                          key={detailFor(step.key, st)}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.15 }}
                          className="text-[12.5px] text-muted"
                        >
                          {detailFor(step.key, st)}
                        </motion.p>
                      </AnimatePresence>
                    </div>
                  </motion.li>
                );
              })}
            </ol>
            <div className="px-5 pb-5">
              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--ring-track)]">
                <motion.div
                  className={cx("h-full rounded-full", steps.includes("fail") ? "bg-rose-500" : "bg-emerald-500")}
                  animate={{ width: `${(passed / 3) * 100}%` }}
                  transition={{ type: "spring", stiffness: 200, damping: 24 }}
                />
              </div>
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            {[
              { icon: Timer, h: "Rotating QR", d: "The code on the projector changes every 10 seconds, so a photo sent to a friend expires before it can be used." },
              { icon: MapPin, h: `${GEOFENCE_M} m geofence`, d: "Your phone's location must be inside the classroom radius set by the faculty." },
              { icon: Smartphone, h: "One device, one student", d: "Each roll number is bound to one phone. Marking two students from one device is blocked." },
            ].map((x) => (
              <Card key={x.h} className="group p-4" whileHover={{ y: -4 }} transition={{ type: "spring", stiffness: 400, damping: 22 }}>
                <x.icon size={18} className="text-primary transition-transform duration-300 group-hover:scale-125 group-hover:-rotate-12" />
                <p className="mt-2 text-sm font-bold text-ink">{x.h}</p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{x.d}</p>
              </Card>
            ))}
          </div>
        </RevealGroup>
      </div>
    </div>
  );
}
