import { useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import {
  CircleCheck,
  CircleX,
  Download,
  Expand,
  MapPin,
  Play,
  QrCode,
  Radio,
  RotateCcw,
  ShieldCheck,
  Square,
  Timer,
  Users,
} from "lucide-react";
import { AUTH_ON, CLASS_SIZE, DATA_SOURCE, PERIODS, SESSIONS, getSession, STUDENTS, SUBJECTS, SUBJECT_BY_ID, TODAY, refreshData, type Session, type SubjectId } from "../data/source";
import { getPosition, live as liveApi, scanUrl, type LiveAttempt, type LiveScan, type ScanCheckKey } from "../data/api";
import { addDays, fmtTime, fromIso, iso, toMinutes } from "../lib/dates";
import { useToast } from "../lib/toast";
import { AnimatedNumber, Confetti, EASE_OUT, RevealGroup, RollingNumber } from "../components/motion";
import { Avatar, Card, CardHeader, PageHeader, Segmented, Slider, SubjectChip, cx } from "../components/ui";

type Phase = "setup" | "live" | "ended";

/** On the API, sessions are real: scans and blocked attempts come from the server. */
const API = DATA_SOURCE === "api";

/** The subject's class hours that can be taken live: today's remaining ones and the next 7 days. */
function upcomingHours(subjectId: SubjectId): Session[] {
  const now = new Date();
  const today = iso(TODAY);
  const until = iso(addDays(TODAY, 7));
  const nowMin = now.getHours() * 60 + now.getMinutes();
  return SESSIONS.filter(
    (s) =>
      s.subject === subjectId &&
      s.state === "upcoming" &&
      s.date >= today &&
      s.date <= until &&
      !(s.date === today && toMinutes(PERIODS[s.period - 1].end) <= nowMin),
  ).slice(0, 6);
}

const CHECK_LABEL: Record<ScanCheckKey, string> = {
  token: "Expired QR",
  session: "Class closed",
  device: "Proxy blocked",
  location: "Outside geofence",
  duplicate: "Duplicate",
};

/** Server scans + blocked attempts -> the feed's check-ins, newest first. */
function feedFrom(scans: LiveScan[], attempts: LiveAttempt[]): CheckIn[] {
  return [
    ...scans.map((s) => ({ id: `s${s.idx}`, studentIdx: s.idx, at: new Date(s.at), ok: true })),
    ...attempts
      .filter((a) => a.idx !== null)
      .map((a) => ({ id: `a${a.at}${a.idx}`, studentIdx: a.idx!, at: new Date(a.at), ok: false, reason: `${CHECK_LABEL[a.check]} · ${a.detail}` })),
  ].sort((x, y) => y.at.getTime() - x.at.getTime());
}

interface CheckIn {
  id: number | string;
  studentIdx: number;
  at: Date;
  ok: boolean;
  reason?: string;
}

function newToken(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").toUpperCase().slice(0, 7);
}

function initials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("");
}

function fmtClock(sec: number) {
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

/** Sample phones around the classroom, to show what the geofence radius lets in. */
const SAMPLE_PHONES = [
  { d: 8, a: 20 },
  { d: 15, a: 140 },
  { d: 24, a: 250 },
  { d: 33, a: 80 },
  { d: 46, a: 200 },
  { d: 58, a: 320 },
  { d: 74, a: 110 },
  { d: 92, a: 25 },
];

function GeofencePreview({ radius }: { radius: number }) {
  const scale = 1.15; // px per metre
  return (
    <div className="relative grid h-44 place-items-center overflow-hidden rounded-2xl border border-line bg-surface-2">
      <div
        aria-hidden
        className="absolute inset-0 opacity-40"
        style={{ backgroundImage: "radial-gradient(var(--border) 1px, transparent 1px)", backgroundSize: "14px 14px" }}
      />
      <motion.div
        className="absolute rounded-full border-2 border-primary/50 bg-primary/10"
        animate={{ width: radius * 2 * scale, height: radius * 2 * scale }}
        transition={{ type: "spring", stiffness: 220, damping: 22 }}
      />
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="absolute rounded-full border border-primary/40"
          style={{ width: radius * 2 * scale, height: radius * 2 * scale }}
          animate={{ scale: [1, 1.5], opacity: [0.55, 0] }}
          transition={{ duration: 2.4, repeat: Infinity, delay: i * 0.8, ease: "easeOut" }}
        />
      ))}
      {SAMPLE_PHONES.map((p, i) => {
        const inside = p.d <= radius;
        const rad = (p.a * Math.PI) / 180;
        return (
          <motion.span
            key={i}
            className="absolute size-2.5 rounded-full ring-2 ring-[var(--surface)]"
            style={{ x: Math.cos(rad) * p.d * scale, y: Math.sin(rad) * p.d * scale }}
            animate={{ backgroundColor: inside ? "#10b981" : "#f43f5e", scale: inside ? 1 : 0.85 }}
            transition={{ duration: 0.3 }}
          />
        );
      })}
      <motion.span
        className="relative grid size-9 place-items-center rounded-full bg-primary text-white shadow-lg shadow-indigo-500/40"
        animate={{ y: [0, -4, 0] }}
        transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
      >
        <MapPin size={17} />
      </motion.span>
      <span className="absolute right-3 bottom-2 rounded-md bg-surface px-2 py-0.5 text-[11px] font-bold text-ink tabular shadow-sm">
        {SAMPLE_PHONES.filter((p) => p.d <= radius).length}/{SAMPLE_PHONES.length} phones inside
      </span>
    </div>
  );
}

export function LiveSession() {
  const toast = useToast();
  const [phase, setPhase] = useState<Phase>("setup");
  // A signed-in faculty only takes their own classes; admins and the demo see all.
  const me = getSession();
  const mySubjects = me?.role === "faculty" ? SUBJECTS.filter((s) => s.facultyId === me.id) : SUBJECTS;
  const [subjectId, setSubjectId] = useState<SubjectId>(() => (mySubjects.find((s) => s.id === "CN") ?? mySubjects[0] ?? SUBJECTS[0]).id);
  const [hour, setHour] = useState(3);
  const [radius, setRadius] = useState(30);
  const [rotateEvery, setRotateEvery] = useState(10);

  const [token, setToken] = useState(newToken);
  const [seq, setSeq] = useState(1);
  const [left, setLeft] = useState(rotateEvery);
  const [elapsed, setElapsed] = useState(0);
  const [events, setEvents] = useState<CheckIn[]>([]);
  const present = useMemo(() => new Set(events.filter((e) => e.ok).map((e) => e.studentIdx)), [events]);
  const presentRef = useRef(present);
  presentRef.current = present;
  const qrCardRef = useRef<HTMLDivElement>(null);

  const subject = SUBJECT_BY_ID[subjectId];
  const period = PERIODS[hour - 1];

  // API mode: a real class hour, polled from the server while live.
  const upcoming = useMemo(() => (API ? upcomingHours(subjectId) : []), [subjectId]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const chosen = upcoming.find((s) => s.id === sessionId) ?? upcoming[0] ?? null;
  const sessionDate = API && chosen ? fromIso(chosen.date) : TODAY;
  const [qrToken, setQrToken] = useState("");
  const [busy, setBusy] = useState(false);
  const apiLive = useRef<{ sessionId: string; facultyId: string; window0: number } | null>(null);
  const expiresAt = useRef(0);
  const clockOffset = useRef(0);

  useEffect(() => {
    if (API && chosen && chosen.period !== hour) setHour(chosen.period);
  }, [chosen, hour]);

  // Who will actually turn up this session (decided at start).
  const expected = useRef<number[]>([]);

  // API: poll the roster (scans, blocked attempts and the current code) every second.
  useEffect(() => {
    if (!API || phase !== "live" || !apiLive.current) return;
    const { facultyId, sessionId: sid, window0 } = apiLive.current;
    let stopped = false;
    let timer = 0;
    const tick = async () => {
      try {
        const r = await liveApi.roster(facultyId, sid);
        if (stopped) return;
        clockOffset.current = Date.parse(r.serverNow) - Date.now();
        setEvents(feedFrom(r.scans, r.attempts));
        if (r.current) {
          expiresAt.current = Date.parse(r.current.expiresAt);
          setToken(r.current.code);
          setQrToken(r.current.token);
          setSeq(r.current.window - window0 + 1);
        }
      } catch {
        // keep showing the last state; the next poll retries
      }
      if (!stopped) timer = window.setTimeout(tick, 1000);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [phase]);

  // Clock + token rotation
  useEffect(() => {
    if (phase !== "live") return;
    const id = window.setInterval(() => {
      setElapsed((e) => e + 1);
      if (API) {
        setLeft(Math.max(0, Math.ceil((expiresAt.current - (Date.now() + clockOffset.current)) / 1000)));
        return;
      }
      setLeft((l) => {
        if (l <= 1) {
          setToken(newToken());
          setSeq((s) => s + 1);
          return rotateEvery;
        }
        return l - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [phase, rotateEvery]);

  // Simulated student check-ins (mock only; on the API the server's demo crowd scans for real)
  useEffect(() => {
    if (API || phase !== "live") return;
    let timer = 0;
    let counter = 0;
    const step = () => {
      const pending = expected.current.filter((i) => !presentRef.current.has(i));
      const absentees = STUDENTS.map((s) => s.idx).filter((i) => !expected.current.includes(i));
      const reject = Math.random() < 0.14 && absentees.length > 0;
      if (pending.length === 0 && !reject) return;
      if (reject || pending.length === 0) {
        const who = absentees[Math.floor(Math.random() * absentees.length)];
        const reasons = [
          `Outside geofence · ${radius + 40 + Math.floor(Math.random() * 300)} m away`,
          `Expired QR token · ${rotateEvery + 8 + Math.floor(Math.random() * 40)} s old`,
          `Device already used by ${STUDENTS[1 + Math.floor(Math.random() * (CLASS_SIZE - 1))].roll}`,
        ];
        setEvents((ev) => [{ id: ++counter, studentIdx: who, at: new Date(), ok: false, reason: reasons[Math.floor(Math.random() * reasons.length)] }, ...ev]);
      } else {
        const who = pending[Math.floor(Math.random() * pending.length)];
        setEvents((ev) => [{ id: ++counter, studentIdx: who, at: new Date(), ok: true }, ...ev]);
      }
      // Rush at the start, trickle later
      const done = presentRef.current.size / Math.max(1, expected.current.length);
      timer = window.setTimeout(step, 250 + Math.random() * (done < 0.6 ? 500 : 1600));
    };
    timer = window.setTimeout(step, 900);
    return () => clearTimeout(timer);
  }, [phase, radius, rotateEvery]);

  const startApi = async () => {
    if (!chosen) return;
    setBusy(true);
    try {
      // The faculty's own location becomes the geofence centre.
      const pos = await getPosition(6000);
      const r = await liveApi.start(subject.facultyId, {
        sessionId: chosen.id,
        ...(pos ? { lat: pos.lat, lng: pos.lng } : {}),
        radiusM: radius,
        rotateSeconds: rotateEvery,
        // Demo mode only: fills the room with simulated students (the live site ignores it).
        simulateCrowd: !AUTH_ON,
      });
      apiLive.current = { sessionId: r.sessionId, facultyId: subject.facultyId, window0: r.window };
      clockOffset.current = Date.parse(r.serverNow) - Date.now();
      expiresAt.current = Date.parse(r.expiresAt);
      setEvents([]);
      setElapsed(0);
      setSeq(1);
      setToken(r.code);
      setQrToken(r.token);
      setLeft(rotateEvery);
      setPhase("live");
      if (!pos) toast("Location is off, so this class has no geofence");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't start the class");
    } finally {
      setBusy(false);
    }
  };

  const start = () => {
    if (API) {
      void startApi();
      return;
    }
    expected.current = STUDENTS.filter(() => Math.random() < 0.86).map((s) => s.idx);
    if (!expected.current.includes(0)) expected.current.push(0);
    setEvents([]);
    setElapsed(0);
    setSeq(1);
    setToken(newToken());
    setLeft(rotateEvery);
    setPhase("live");
  };

  const end = async () => {
    if (API && apiLive.current) {
      try {
        const r = await liveApi.end(apiLive.current.facultyId, apiLive.current.sessionId);
        const final = feedFrom(r.scans, r.attempts);
        setEvents(final);
        toast(`Session closed · ${r.present}/${r.classSize} present`);
        void refreshData();
      } catch (e) {
        toast(e instanceof Error ? e.message : "Couldn't close the class");
        return;
      }
    } else {
      toast(`Session closed · ${present.size}/${CLASS_SIZE} present`);
    }
    setPhase("ended");
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };

  const downloadCsv = () => {
    const firstOk = new Map<number, Date>();
    for (const e of [...events].reverse()) if (e.ok && !firstOk.has(e.studentIdx)) firstOk.set(e.studentIdx, e.at);
    const lines = [
      "roll,name,status,time",
      ...[...STUDENTS]
        .sort((a, b) => a.roll.localeCompare(b.roll))
        .map((s) => {
          const t = firstOk.get(s.idx);
          return `${s.roll},${s.name},${t ? "P" : "A"},${t ? t.toLocaleTimeString("en-IN") : ""}`;
        }),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `attendance-${subject.short.replace(/\s/g, "")}-${iso(TODAY)}-H${hour}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const fullscreen = () => {
    qrCardRef.current?.requestFullscreen?.().catch(() => toast("Fullscreen not available here"));
  };

  const rejected = events.filter((e) => !e.ok).length;
  // On the API the QR opens the scan page on a phone, carrying the signed token.
  const qrValue = API ? scanUrl(qrToken) : `hazri://mark?s=${subjectId}&d=${iso(TODAY)}&h=${hour}&n=${seq}&t=${token}`;

  if (phase === "setup")
    return (
      <div>
        <PageHeader title="Live QR session" description="Start a class session and project the rotating QR. Students scan it from inside the room; Hazri does the rest." />
        <RevealGroup className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_360px]">
          <Card>
            <CardHeader icon={QrCode} title="Session setup" subtitle={`${sessionDate.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}`} />
            <div className="space-y-6 p-5 sm:p-6">
              <div>
                <p className="mb-2 text-sm font-semibold text-ink">Subject</p>
                <LayoutGroup id="live-subject">
                  <div className="flex flex-wrap gap-2">
                    {mySubjects.map((s) => {
                      const active = s.id === subjectId;
                      return (
                        <motion.button
                          key={s.id}
                          type="button"
                          whileHover={{ y: -2 }}
                          whileTap={{ scale: 0.94 }}
                          onClick={() => setSubjectId(s.id)}
                          aria-pressed={active}
                          className={cx("relative rounded-xl border px-3 py-2 text-left transition-colors", active ? "border-primary" : "border-line hover:bg-surface-2")}
                        >
                          {active && (
                            <motion.span
                              layoutId="subject-pill"
                              className="absolute inset-0 rounded-[11px] bg-primary-soft"
                              transition={{ type: "spring", stiffness: 480, damping: 36 }}
                            />
                          )}
                          <span className="relative flex items-center gap-1.5 text-[13px] font-bold text-ink">
                            <span className="size-2 rounded-full" style={{ background: s.color }} />
                            {s.short}
                          </span>
                          <span className="relative block text-[11px] text-muted">{s.code}</span>
                        </motion.button>
                      );
                    })}
                  </div>
                </LayoutGroup>
              </div>
              <div>
                <p className="mb-2 text-sm font-semibold text-ink">{API ? "Class" : "Hour"}</p>
                {API ? (
                  chosen ? (
                    <Segmented<string>
                      value={chosen.id}
                      onChange={setSessionId}
                      options={upcoming.map((s) => ({
                        value: s.id,
                        label: `${s.date === iso(TODAY) ? "Today" : fromIso(s.date).toLocaleDateString("en-IN", { weekday: "short" })} H${s.period}`,
                      }))}
                    />
                  ) : (
                    <p className="rounded-xl border border-dashed border-line px-3 py-2.5 text-xs text-muted">
                      No {subject.short} classes in the next 7 days. Pick another subject.
                    </p>
                  )
                ) : (
                  <Segmented<number> value={hour} onChange={setHour} options={PERIODS.map((p) => ({ value: p.no, label: `H${p.no}` }))} />
                )}
                <AnimatePresence mode="wait" initial={false}>
                  <motion.p
                    key={`${hour}-${subjectId}`}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15 }}
                    className="mt-2 text-xs text-muted"
                  >
                    {fmtTime(period.start)} – {fmtTime(period.end)} · Room {subject.room}
                  </motion.p>
                </AnimatePresence>
              </div>
              <div className="grid gap-6 sm:grid-cols-2">
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-semibold text-ink">Geofence radius</span>
                    <span className="font-bold text-primary">
                      <RollingNumber value={radius} /> m
                    </span>
                  </div>
                  <Slider label="Geofence radius" value={radius} min={10} max={100} step={5} onChange={setRadius} />
                  <GeofencePreview radius={radius} />
                </div>
                <div>
                  <p className="mb-2 text-sm font-semibold text-ink">Rotate QR every</p>
                  <Segmented<number>
                    value={rotateEvery}
                    onChange={(v) => {
                      setRotateEvery(v);
                      setLeft(v);
                    }}
                    options={[5, 10, 15].map((v) => ({ value: v, label: `${v} s` }))}
                  />
                  <p className="mt-3 text-xs leading-relaxed text-muted">
                    Shorter is stricter: a code forwarded to a WhatsApp group is useless after{" "}
                    <b className="text-ink">
                      <RollingNumber value={rotateEvery} /> s
                    </b>
                    .
                  </p>
                </div>
              </div>
              <motion.button
                type="button"
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.97 }}
                onClick={start}
                disabled={busy || (API && !chosen)}
                className="shimmer flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-500 py-3.5 text-[15px] font-bold text-white shadow-lg shadow-indigo-500/30"
              >
                <Play size={18} className="fill-white" /> {busy ? "Starting…" : "Start session"}
              </motion.button>
            </div>
          </Card>
          <Card className="p-5">
            <p className="text-sm font-bold text-ink">How a session works</p>
            <ol className="mt-4 space-y-4">
              {[
                { icon: Play, h: "Start", d: "Pick the subject and hour. A session opens for your section." },
                { icon: Timer, h: "Project the QR", d: `The code changes every ${rotateEvery} s, so photos forwarded to WhatsApp groups expire.` },
                { icon: MapPin, h: "Students scan", d: `Only phones within ${radius} m of the room, on their registered device, are accepted.` },
                { icon: Download, h: "Close & export", d: "End the session to lock attendance and download the CSV." },
              ].map((x, i) => (
                <motion.li
                  key={x.h}
                  initial={{ opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.3 + i * 0.08, duration: 0.16, ease: EASE_OUT }}
                  className="flex gap-3"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                    <x.icon size={15} />
                  </span>
                  <div>
                    <p className="text-[13.5px] font-semibold text-ink">
                      {i + 1}. {x.h}
                    </p>
                    <p className="text-[12.5px] text-muted">{x.d}</p>
                  </div>
                </motion.li>
              ))}
            </ol>
          </Card>
        </RevealGroup>
      </div>
    );

  if (phase === "ended") {
    const absent = STUDENTS.filter((s) => !present.has(s.idx)).sort((a, b) => a.roll.localeCompare(b.roll));
    const share = (present.size / CLASS_SIZE) * 100;
    return (
      <div>
        <PageHeader title="Session summary" description={`${subject.name} · Hour ${hour} · ${sessionDate.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`} />
        <RevealGroup className="relative grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Confetti fire={share >= 75 ? 1 : 0} count={50} spread={260} />
          {[
            { l: "Present", v: <><AnimatedNumber value={present.size} />/{CLASS_SIZE}</>, c: "text-emerald-600 dark:text-emerald-400" },
            { l: "Absent", v: <AnimatedNumber value={absent.length} />, c: "text-rose-600 dark:text-rose-400" },
            { l: "Blocked attempts", v: <AnimatedNumber value={rejected} />, c: "text-amber-600 dark:text-amber-400" },
            { l: "Duration", v: fmtClock(elapsed), c: "text-ink" },
          ].map((x) => (
            <Card key={x.l} className="p-5" whileHover={{ y: -3 }}>
              <p className="text-xs font-medium text-muted">{x.l}</p>
              <p className={cx("mt-1 text-2xl font-extrabold tabular", x.c)}>{x.v}</p>
            </Card>
          ))}
        </RevealGroup>
        <RevealGroup className="mt-5">
          <Card>
            <CardHeader icon={Users} title="Absent students" subtitle={`${absent.length} students`} />
            <div className="flex flex-wrap gap-2 p-5">
              {absent.map((s, i) => (
                <motion.span
                  key={s.idx}
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.3 + i * 0.03, type: "spring", stiffness: 400, damping: 22 }}
                  className="rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-xs text-ink"
                >
                  <b className="tabular">{s.roll}</b> <span className="text-muted">{s.name}</span>
                </motion.span>
              ))}
            </div>
          </Card>
        </RevealGroup>
        <motion.div className="mt-5 flex flex-wrap gap-3" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
          <motion.button
            type="button"
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.96 }}
            onClick={downloadCsv}
            className="shimmer inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-white shadow-md shadow-indigo-500/25"
          >
            <Download size={16} /> Download CSV
          </motion.button>
          <motion.button
            type="button"
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => setPhase("setup")}
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-bold text-ink transition-colors hover:bg-surface-2"
          >
            <RotateCcw size={16} /> New session
          </motion.button>
        </motion.div>
      </div>
    );
  }

  // live
  const share = (present.size / CLASS_SIZE) * 100;
  return (
    <div>
      <PageHeader title="Live QR session" description={`${subject.name} · Hour ${hour} (${fmtTime(period.start)}) · ${subject.room}`}>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-bold text-ink tabular">
            <span className="live-dot size-2 rounded-full bg-emerald-500" /> LIVE · {fmtClock(elapsed)}
          </span>
          <motion.button
            type="button"
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.95 }}
            onClick={end}
            className="inline-flex items-center gap-2 rounded-xl bg-rose-500 px-4 py-2 text-sm font-bold text-white shadow-md shadow-rose-500/30 transition-colors hover:bg-rose-600"
          >
            <Square size={14} className="fill-white" /> End session
          </motion.button>
        </div>
      </PageHeader>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)]">
        <motion.div
          ref={qrCardRef}
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ type: "spring", stiffness: 220, damping: 22 }}
          className="flex flex-col items-center justify-center rounded-2xl border border-line bg-surface p-6 shadow-card [&:fullscreen]:bg-white"
        >
          <div className="flex w-full items-center justify-between">
            <SubjectChip name={`${subject.short} · H${hour}`} color={subject.color} />
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={fullscreen}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-xs font-semibold text-ink transition-colors hover:bg-surface-2"
            >
              <Expand size={13} /> Projector
            </motion.button>
          </div>
          <div className="mt-5 grid w-full max-w-[280px] place-items-center rounded-2xl bg-white p-4 shadow-inner [perspective:800px]">
            <AnimatePresence initial={false}>
              <motion.div
                key={token}
                style={{ gridArea: "1 / 1" }}
                initial={{ opacity: 0, rotateY: -70, scale: 0.92, filter: "blur(4px)" }}
                animate={{ opacity: 1, rotateY: 0, scale: 1, filter: "blur(0px)" }}
                exit={{ opacity: 0, rotateY: 70, scale: 0.92, filter: "blur(4px)" }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                className="w-full"
              >
                <QRCodeSVG value={qrValue} size={248} level="M" fgColor="#0f1424" bgColor="#ffffff" style={{ width: "100%", height: "auto", display: "block" }} />
              </motion.div>
            </AnimatePresence>
          </div>
          <div className="mt-5 w-full max-w-[280px]">
            <div className="flex items-center justify-between text-xs font-semibold text-muted">
              <span>
                Code #<RollingNumber value={seq} />
              </span>
              <span>
                refreshes in <RollingNumber value={left} />s
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--ring-track)]">
              <motion.div
                className={cx("h-full rounded-full", left <= 3 ? "bg-amber-500" : "bg-primary")}
                animate={{ width: `${(left / rotateEvery) * 100}%` }}
                transition={{ duration: left === rotateEvery ? 0.25 : 1, ease: "linear" }}
              />
            </div>
            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={token}
                initial={{ opacity: 0, y: 8, letterSpacing: "0.5em" }}
                animate={{ opacity: 1, y: 0, letterSpacing: "0.3em" }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.3 }}
                className="mt-3 text-center font-mono text-2xl font-bold text-ink"
              >
                {token}
              </motion.p>
            </AnimatePresence>
          </div>
          <div className="mt-4 flex flex-wrap justify-center gap-2 text-[11.5px] text-muted">
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1">
              <MapPin size={12} /> {radius} m geofence
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1">
              <ShieldCheck size={12} /> Device-bound
            </span>
          </div>
        </motion.div>

        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-3">
            {[
              { l: "Present", v: present.size, extra: `/${CLASS_SIZE}`, c: "text-emerald-600 dark:text-emerald-400" },
              { l: "Not yet", v: CLASS_SIZE - present.size, extra: "", c: "text-ink" },
              { l: "Blocked", v: rejected, extra: "", c: "text-amber-600 dark:text-amber-400" },
            ].map((x, i) => (
              <motion.div
                key={x.l}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 + i * 0.07, duration: 0.16, ease: EASE_OUT }}
                className="rounded-2xl border border-line bg-surface p-4 shadow-card"
              >
                <p className="text-xs font-medium text-muted">{x.l}</p>
                <p className={cx("text-2xl font-extrabold", x.c)}>
                  <RollingNumber value={x.v} />
                  {x.extra && <span className="text-sm font-semibold text-muted">{x.extra}</span>}
                </p>
              </motion.div>
            ))}
          </div>
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.06, duration: 0.16, ease: EASE_OUT }}
            className="rounded-2xl border border-line bg-surface p-4 shadow-card"
          >
            <div className="flex items-center justify-between text-sm">
              <span className="font-semibold text-ink">Turnout</span>
              <span className="font-bold text-ink">
                <AnimatedNumber value={share} suffix="%" duration={0.5} />
              </span>
            </div>
            <div className="relative mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--ring-track)]">
              <motion.div
                className="aurora h-full rounded-full bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-500"
                animate={{ width: `${share}%` }}
                transition={{ type: "spring", stiffness: 120, damping: 20 }}
              />
              <span className="absolute top-0 h-full w-0.5 bg-ink/60" style={{ left: "75%" }} title="75%" />
            </div>
          </motion.div>
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08, duration: 0.16, ease: EASE_OUT }}
            className="flex flex-col rounded-2xl border border-line bg-surface shadow-card"
          >
            <CardHeader icon={Radio} title="Live feed" subtitle="Newest first" />
            <ul className="relative mt-3 max-h-[420px] flex-1 space-y-1 overflow-y-auto px-3 pb-3">
              {events.length === 0 && (
                <li className="flex flex-col items-center gap-3 py-10 text-sm text-muted">
                  <span className="relative grid size-12 place-items-center">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/30" />
                    <Radio size={20} className="relative text-primary" />
                  </span>
                  Waiting for the first scan…
                </li>
              )}
              <AnimatePresence initial={false} mode="popLayout">
                {events.slice(0, 40).map((e) => {
                  const s = STUDENTS[e.studentIdx];
                  return (
                    <motion.li
                      key={e.id}
                      layout
                      initial={{ opacity: 0, y: -18, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                      className={cx("flex items-center gap-3 rounded-xl px-2.5 py-2", !e.ok && "bg-rose-500/5")}
                    >
                      <Avatar initials={initials(s.name)} color={e.ok ? "#10b981" : "#f43f5e"} size={32} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-semibold text-ink">
                          {s.name} {s.idx === 0 && <span className="text-xs text-primary">(you)</span>}
                        </p>
                        <p className={cx("truncate text-xs", e.ok ? "text-muted" : "text-rose-600 dark:text-rose-400")}>
                          {s.roll} · {e.ok ? "Marked present" : e.reason}
                        </p>
                      </div>
                      <span className="hidden text-[11px] text-muted tabular sm:block">{e.at.toLocaleTimeString("en-IN")}</span>
                      <motion.span initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} transition={{ delay: 0.02, type: "spring", stiffness: 500, damping: 18 }}>
                        {e.ok ? <CircleCheck size={18} className="shrink-0 text-emerald-500" /> : <CircleX size={18} className="shrink-0 text-rose-500" />}
                      </motion.span>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
