import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  DoorOpen,
  Grid3x3,
  History,
  Lightbulb,
  MousePointerClick,
  UserRound,
  Users,
  X,
} from "lucide-react";
import {
  CLASS_SIZE,
  CURRENT_WEEK,
  FACULTY_BY_ID,
  HOLIDAY_BY_DATE,
  PERIODS,
  SELF_MARKS,
  SELF_SUMMARY,
  SEMESTER,
  SESSIONS,
  SUBJECTS,
  SUBJECT_BY_ID,
  TODAY,
  selfPatterns,
  type Session,
  type SubjectId,
} from "../data/source";
import { addDays, fmtDate, fmtTime, fromIso, iso } from "../lib/dates";
import { fmtPct, pct } from "../lib/attendance";
import { ChartTooltip, axisTick } from "../components/ChartTooltip";
import { AnimatedNumber, ChartFrame, EASE_OUT, Modal, RevealGroup } from "../components/motion";
import { Card, CardHeader, PageHeader, Segmented, cx } from "../components/ui";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
type Filter = SubjectId | "ALL";
type CellStatus = "P" | "A" | "OD" | "C" | "U";

const SESSION_BY_ID = new Map(SESSIONS.map((s) => [s.id, s]));

const STATUS: Record<CellStatus, { label: string; cell: string; dot: string }> = {
  P: { label: "Present", cell: "bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/25 ring-inset dark:text-emerald-300", dot: "bg-emerald-500" },
  A: { label: "Absent", cell: "bg-rose-500/12 text-rose-700 ring-1 ring-rose-500/25 ring-inset dark:text-rose-300", dot: "bg-rose-500" },
  OD: { label: "On duty", cell: "bg-sky-500/12 text-sky-700 ring-1 ring-sky-500/25 ring-inset dark:text-sky-300", dot: "bg-sky-500" },
  C: { label: "Cancelled", cell: "bg-surface-2 text-muted", dot: "bg-slate-400" },
  U: { label: "Upcoming", cell: "border border-dashed border-line text-muted", dot: "border border-line bg-[var(--ring-track)]" },
};

function statusOf(s: Session): CellStatus {
  if (s.state === "cancelled") return "C";
  if (s.state === "upcoming") return "U";
  const m = SELF_MARKS.get(s.id);
  return m === "A" ? "A" : m === "OD" ? "OD" : "P";
}

/** Your subject % right before and right after a held class. */
function impactOf(session: Session) {
  let a = 0;
  let h = 0;
  let before: number | null = null;
  for (const s of SESSIONS) {
    if (s.subject !== session.subject || s.state !== "held") continue;
    if (s.id === session.id) before = h ? pct(a, h) : null;
    h++;
    if (SELF_MARKS.get(s.id) !== "A") a++;
    if (s.id === session.id) return { before, after: pct(a, h) };
  }
  return { before: null, after: null };
}

function Legend({ value, onChange }: { value: CellStatus | null; onChange: (v: CellStatus | null) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {(Object.keys(STATUS) as CellStatus[]).map((k) => {
        const active = value === k;
        return (
          <motion.button
            key={k}
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={() => onChange(active ? null : k)}
            aria-pressed={active}
            className={cx(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold transition-colors",
              active ? "border-primary bg-primary-soft text-primary" : "border-transparent text-muted hover:bg-surface-2 hover:text-ink",
            )}
          >
            <span className={cx("size-2.5 rounded-sm", STATUS[k].dot)} />
            {STATUS[k].label}
            {k === "OD" && <span className="font-normal opacity-70">(counts)</span>}
          </motion.button>
        );
      })}
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-muted">
        <span className="size-2.5 rounded-sm border-2 border-amber-400" /> Holiday
      </span>
    </div>
  );
}

function WeekGrid({
  week,
  filter,
  statusFilter,
  onOpen,
}: {
  week: number;
  filter: Filter;
  statusFilter: CellStatus | null;
  onOpen: (s: Session, at: { x: number; y: number }) => void;
}) {
  const monday = addDays(SEMESTER.start, week * 7);
  const todayKey = iso(TODAY);
  const days = WEEKDAYS.map((_, i) => {
    const d = addDays(monday, i);
    const key = iso(d);
    return { date: d, key, holiday: HOLIDAY_BY_DATE.get(key) };
  });

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-separate border-spacing-1.5">
        <thead>
          <tr>
            <th className="w-20" />
            {days.map((d, i) => (
              <th key={d.key} className="pb-1 text-center">
                <motion.span
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.04, duration: 0.14 }}
                  className={cx("relative inline-flex flex-col items-center rounded-xl px-3 py-1.5", d.key === todayKey && "text-white")}
                >
                  {d.key === todayKey && <span className="absolute inset-0 rounded-xl bg-primary shadow-md shadow-indigo-500/30" />}
                  <span className={cx("relative text-[11px] font-bold tracking-wide uppercase", d.key === todayKey ? "text-white/80" : "text-muted")}>
                    {WEEKDAYS[d.date.getDay() - 1]}
                  </span>
                  <span className={cx("relative text-sm font-bold tabular", d.key !== todayKey && "text-ink")}>{d.date.getDate()}</span>
                </motion.span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {PERIODS.map((p, pi) => (
            <Fragment key={p.no}>
              {pi === 4 && (
                <tr>
                  <td className="pr-1 text-right text-[10.5px] font-bold tracking-widest text-muted uppercase">Lunch</td>
                  {days.map((day) =>
                    day.holiday ? null : (
                      <td key={day.key} className="h-4 px-1">
                        <div className="h-px border-t border-dashed border-line" />
                      </td>
                    ),
                  )}
                </tr>
              )}
              <tr>
                <td className="pr-1 text-right align-middle">
                  <p className="text-xs font-bold text-ink">Hour {p.no}</p>
                  <p className="text-[11px] whitespace-nowrap text-muted tabular">{fmtTime(p.start)}</p>
                </td>
                {days.map((day, di) => {
                  if (day.holiday)
                    return pi === 0 ? (
                      <td
                        key={day.key}
                        rowSpan={PERIODS.length + 1}
                        className="cell-in rounded-xl bg-amber-400/10 text-center align-middle ring-1 ring-amber-400/30 ring-inset"
                        style={{ animationDelay: `${di * 40}ms` }}
                      >
                        <p className="mx-auto px-2 text-xs font-bold text-amber-700 [writing-mode:vertical-rl] dark:text-amber-300">{day.holiday}</p>
                      </td>
                    ) : null;
                  const s = SESSION_BY_ID.get(`${day.key}-P${p.no}`);
                  if (!s) return <td key={day.key} className="h-14 rounded-xl bg-surface-2/50" />;
                  const subj = SUBJECT_BY_ID[s.subject];
                  const status = statusOf(s);
                  const dim = (filter !== "ALL" && s.subject !== filter) || (statusFilter !== null && statusFilter !== status);
                  return (
                    <motion.td
                      key={day.key}
                      animate={{ opacity: dim ? 0.16 : 1 }}
                      whileHover={{ scale: 1.07 }}
                      whileTap={{ scale: 0.95 }}
                      transition={{ type: "spring", stiffness: 420, damping: 26 }}
                      onClick={(e) => onOpen(s, { x: e.clientX, y: e.clientY })}
                      className={cx("cell-in relative h-14 cursor-pointer rounded-xl px-2 py-1.5 align-middle hover:z-10 hover:shadow-lg", STATUS[status].cell)}
                      style={{ animationDelay: `${(pi + di) * 28}ms` }}
                      title={`${subj.name} · ${STATUS[status].label}`}
                    >
                      <p className="flex items-center gap-1.5 text-[12.5px] font-bold">
                        <span className="size-1.5 shrink-0 rounded-full" style={{ background: subj.color }} />
                        <span className="truncate">{subj.short}</span>
                      </p>
                      <p className="mt-0.5 text-[10.5px] font-semibold opacity-80">{STATUS[status].label}</p>
                    </motion.td>
                  );
                })}
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SessionDetail({ session, onClose }: { session: Session; onClose: () => void }) {
  const subj = SUBJECT_BY_ID[session.subject];
  const fac = FACULTY_BY_ID[subj.facultyId];
  const period = PERIODS[session.period - 1];
  const status = statusOf(session);
  const summary = SELF_SUMMARY.find((s) => s.subject.id === session.subject)!;
  const impact = status === "P" || status === "A" || status === "OD" ? impactOf(session) : null;
  const delta = impact && impact.before != null && impact.after != null ? impact.after - impact.before : null;

  return (
    <div>
      <div className="relative overflow-hidden px-6 pt-6 pb-5 text-white" style={{ background: `linear-gradient(135deg, ${subj.color}, ${subj.color}bb)` }}>
        <motion.div
          aria-hidden
          className="absolute -top-10 -right-10 size-40 rounded-full bg-white/15 blur-2xl"
          animate={{ scale: [1, 1.2, 1] }}
          transition={{ duration: 4, repeat: Infinity }}
        />
        <button
          type="button"
          autoFocus
          onClick={onClose}
          className="absolute top-4 right-4 grid size-8 place-items-center rounded-lg bg-white/15 transition-colors hover:bg-white/25"
          aria-label="Close"
        >
          <X size={16} />
        </button>
        <p className="text-xs font-bold tracking-wider uppercase opacity-80">
          {subj.code} · Hour {session.period}
        </p>
        <h3 id="session-title" className="mt-1 text-xl font-extrabold">
          {subj.name}
        </h3>
        <p className="mt-1 text-sm opacity-90">
          {fmtDate(fromIso(session.date), { weekday: "long", day: "numeric", month: "long" })} · {fmtTime(period.start)} – {fmtTime(period.end)}
        </p>
      </div>
      <div className="space-y-4 p-6">
        <div className="flex flex-wrap gap-2">
          <span className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold", STATUS[status].cell)}>
            <span className={cx("size-2 rounded-full", STATUS[status].dot)} /> {STATUS[status].label}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1 text-xs font-semibold text-muted">
            <UserRound size={12} /> {fac.name}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1 text-xs font-semibold text-muted">
            <DoorOpen size={12} /> {subj.room}
          </span>
        </div>

        {session.state === "held" && (
          <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface-2 p-4">
            <Users size={18} className="text-primary" />
            <div className="flex-1">
              <p className="text-xs text-muted">Class turnout</p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--ring-track)]">
                <motion.div
                  className="h-full rounded-full bg-primary"
                  initial={{ width: 0 }}
                  animate={{ width: `${(session.present / CLASS_SIZE) * 100}%` }}
                  transition={{ delay: 0.05, duration: 0.3, ease: EASE_OUT }}
                />
              </div>
            </div>
            <p className="text-sm font-bold text-ink tabular">
              <AnimatedNumber value={session.present} />/{CLASS_SIZE}
            </p>
          </div>
        )}

        {impact && impact.after != null && (
          <div className="rounded-2xl border border-line p-4">
            <p className="text-xs text-muted">Effect on your {subj.short} attendance</p>
            <div className="mt-2 flex items-center gap-3">
              <span className="text-lg font-bold text-muted tabular">{impact.before != null ? fmtPct(impact.before) : "—"}</span>
              <motion.span initial={{ x: -6, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ delay: 0.06 }} className="text-muted">
                →
              </motion.span>
              <span className="text-lg font-extrabold text-ink">
                <AnimatedNumber value={impact.after} decimals={1} suffix="%" />
              </span>
              {delta != null && (
                <motion.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ delay: 0.1, type: "spring", stiffness: 500, damping: 18 }}
                  className={cx(
                    "ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold tabular",
                    delta >= 0 ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-rose-500/10 text-rose-600 dark:text-rose-400",
                  )}
                >
                  {delta >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                  {delta >= 0 ? "+" : ""}
                  {delta.toFixed(2)}%
                </motion.span>
              )}
            </div>
          </div>
        )}

        {status === "U" && (
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-emerald-500/10 p-4">
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">If you attend</p>
              <p className="mt-1 text-xl font-extrabold text-emerald-700 dark:text-emerald-300">
                <AnimatedNumber value={pct(summary.attended + 1, summary.held + 1)} decimals={1} suffix="%" />
              </p>
            </div>
            <div className="rounded-2xl bg-rose-500/10 p-4">
              <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">If you skip</p>
              <p className="mt-1 text-xl font-extrabold text-rose-700 dark:text-rose-300">
                <AnimatedNumber value={pct(summary.attended, summary.held + 1)} decimals={1} suffix="%" />
              </p>
            </div>
          </div>
        )}

        {status === "C" && (
          <p className="rounded-2xl bg-surface-2 p-4 text-sm text-muted">The faculty cancelled this class, so it doesn't count towards anyone's attendance.</p>
        )}
      </div>
    </div>
  );
}

function Heatmap({ filter, week, onPick }: { filter: Filter; week: number; onPick: (w: number) => void }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; title: string; body: string } | null>(null);

  const cells = useMemo(() => {
    const byDay = new Map<string, { a: number; h: number; scheduled: number }>();
    for (const s of SESSIONS) {
      if (filter !== "ALL" && s.subject !== filter) continue;
      const d = byDay.get(s.date) ?? { a: 0, h: 0, scheduled: 0 };
      d.scheduled++;
      if (s.state === "held") {
        d.h++;
        if (SELF_MARKS.get(s.id) !== "A") d.a++;
      }
      byDay.set(s.date, d);
    }
    return byDay;
  }, [filter]);

  const color = (key: string) => {
    if (HOLIDAY_BY_DATE.has(key)) return "border-2 border-amber-400 bg-amber-400/15";
    const d = cells.get(key);
    if (!d || d.h === 0) return d && d.scheduled ? "bg-[var(--ring-track)]" : "border border-dashed border-line bg-transparent";
    const r = d.a / d.h;
    if (r === 1) return "bg-emerald-500";
    if (r >= 0.75) return "bg-emerald-400/60";
    if (r >= 0.5) return "bg-amber-400";
    return "bg-rose-500";
  };

  const showTip = (el: HTMLElement, d: Date, key: string) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const r = el.getBoundingClientRect();
    const w = wrap.getBoundingClientRect();
    const info = cells.get(key);
    const body = HOLIDAY_BY_DATE.get(key) ?? (info?.h ? `${info.a} of ${info.h} attended` : info?.scheduled ? "Upcoming" : "No classes");
    setTip({ x: r.left - w.left + r.width / 2, y: r.top - w.top, title: fmtDate(d, { weekday: "short", day: "numeric", month: "short" }), body });
  };

  return (
    <div ref={wrapRef} className="relative">
      <div className="overflow-x-auto pb-1" onMouseLeave={() => setTip(null)}>
        <div className="inline-grid grid-flow-col gap-1 xl:gap-1.5" style={{ gridTemplateRows: "auto repeat(5, 1fr)" }}>
          <div />
          {WEEKDAYS.map((d) => (
            <div key={d} className="pr-2 text-[11px] leading-[15px] font-semibold text-muted xl:leading-[18px]">
              {d}
            </div>
          ))}
          {Array.from({ length: SEMESTER.totalWeeks }, (_, w) => (
            <div key={w} className="contents">
              <button type="button" onClick={() => onPick(w)} className={cx("text-center text-[10px] font-bold transition-colors", w === week ? "text-primary" : "text-muted")}>
                {w + 1}
              </button>
              {WEEKDAYS.map((_, di) => {
                const d = addDays(SEMESTER.start, w * 7 + di);
                const key = iso(d);
                return (
                  <motion.button
                    key={key}
                    type="button"
                    onClick={() => onPick(w)}
                    onMouseEnter={(e) => showTip(e.currentTarget, d, key)}
                    onFocus={(e) => showTip(e.currentTarget, d, key)}
                    onBlur={() => setTip(null)}
                    whileHover={{ scale: 1.35 }}
                    whileTap={{ scale: 0.9 }}
                    transition={{ type: "spring", stiffness: 500, damping: 20 }}
                    aria-label={`${fmtDate(d, { weekday: "short", day: "numeric", month: "short" })}`}
                    className={cx(
                      "cell-in size-[15px] rounded-[4px] transition-colors duration-500 xl:size-[18px] xl:rounded-[5px]",
                      color(key),
                      w === week && "ring-2 ring-primary ring-offset-1 ring-offset-[var(--surface)]",
                    )}
                    style={{ animationDelay: `${(w * 5 + di) * 6}ms` }}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <AnimatePresence>
        {tip && (
          <motion.div
            key="tip"
            initial={{ opacity: 0, scale: 0.85, left: tip.x, top: tip.y - 8 }}
            animate={{ opacity: 1, scale: 1, left: tip.x, top: tip.y - 8 }}
            exit={{ opacity: 0, scale: 0.85 }}
            transition={{ type: "spring", stiffness: 500, damping: 34 }}
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-xl bg-ink px-3 py-2 text-center text-xs whitespace-nowrap text-[var(--surface)] shadow-xl"
          >
            <p className="font-bold">{tip.title}</p>
            <p className="opacity-80">{tip.body}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function HourWise() {
  const [filter, setFilter] = useState<Filter>("ALL");
  const [statusFilter, setStatusFilter] = useState<CellStatus | null>(null);
  const [[week, dir], setWeekDir] = useState<[number, number]>([CURRENT_WEEK, 0]);
  const [open, setOpen] = useState<{ session: Session; at: { x: number; y: number } } | null>(null);
  const patterns = useMemo(() => selfPatterns(filter), [filter]);
  const dragging = useRef(false);
  const [canDrag] = useState(() => window.matchMedia("(pointer: fine)").matches);

  const go = useCallback((w: number) => {
    setWeekDir(([cur]) => {
      const next = Math.max(0, Math.min(SEMESTER.totalWeeks - 1, w));
      return next === cur ? [cur, 0] : [next, next > cur ? 1 : -1];
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (open) return;
      const t = e.target as HTMLElement | null;
      if (t && ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      if (e.key === "ArrowLeft") go(week - 1);
      if (e.key === "ArrowRight") go(week + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, week, open]);

  const monday = addDays(SEMESTER.start, week * 7);
  const friday = addDays(monday, 4);

  let weekA = 0;
  let weekH = 0;
  for (const s of SESSIONS) {
    if (s.week !== week || s.state !== "held" || (filter !== "ALL" && s.subject !== filter)) continue;
    weekH++;
    if (SELF_MARKS.get(s.id) !== "A") weekA++;
  }

  const withData = useMemo(() => patterns.byPeriod.filter((p) => p.held > 0), [patterns]);
  const worstHour = withData.reduce((a, b) => (b.percent < a.percent ? b : a), withData[0]);
  const restHours = withData.filter((p) => p !== worstHour);
  const restAvg = pct(
    restHours.reduce((a, p) => a + p.attended, 0),
    restHours.reduce((a, p) => a + p.held, 0),
  );
  const daysWithData = useMemo(() => patterns.byDay.filter((d) => d.held > 0), [patterns]);
  const worstDay = daysWithData.reduce((a, b) => (b.percent < a.percent ? b : a), daysWithData[0]);

  const recentAbsences = useMemo(
    () =>
      SESSIONS.filter((s) => s.state === "held" && SELF_MARKS.get(s.id) === "A" && (filter === "ALL" || s.subject === filter))
        .slice(-8)
        .reverse(),
    [filter],
  );

  const openSession = (s: Session, at: { x: number; y: number }) => {
    if (dragging.current) return;
    setOpen({ session: s, at });
  };

  return (
    <div>
      <PageHeader title="Hour-wise attendance" description="Every class, every hour. Tap any class for details — or drag the grid (← →) to move between weeks." />

      <motion.div className="mb-5" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.06, duration: 0.2, ease: EASE_OUT }}>
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          size="sm"
          options={[{ value: "ALL", label: "All subjects" }, ...SUBJECTS.map((s) => ({ value: s.id as Filter, label: s.short }))]}
        />
      </motion.div>

      <RevealGroup>
        <Card>
          <CardHeader
            icon={CalendarClock}
            title={
              <span className="inline-flex items-center gap-2">
                Week <AnimatedNumber value={week + 1} duration={0.4} />
              </span>
            }
            subtitle={`${fmtDate(monday)} – ${fmtDate(friday, { day: "numeric", month: "short", year: "numeric" })}`}
            action={
              <div className="flex items-center gap-1.5">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.88, x: -2 }}
                  onClick={() => go(week - 1)}
                  disabled={week === 0}
                  className="grid size-9 place-items-center rounded-lg border border-line text-ink transition-colors hover:bg-surface-2 disabled:opacity-40"
                  aria-label="Previous week"
                >
                  <ChevronLeft size={17} />
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={() => go(CURRENT_WEEK)}
                  className="h-9 rounded-lg border border-line px-3 text-[13px] font-semibold text-ink transition-colors hover:bg-surface-2"
                >
                  This week
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.88, x: 2 }}
                  onClick={() => go(week + 1)}
                  disabled={week === SEMESTER.totalWeeks - 1}
                  className="grid size-9 place-items-center rounded-lg border border-line text-ink transition-colors hover:bg-surface-2 disabled:opacity-40"
                  aria-label="Next week"
                >
                  <ChevronRight size={17} />
                </motion.button>
              </div>
            }
          />
          <div className="grid overflow-hidden p-3 sm:p-5">
            {/* both weeks share one grid cell, so the old one slides out while the new one slides in (no height jump) */}
            <AnimatePresence custom={dir} initial={false}>
              <motion.div
                key={week}
                custom={dir}
                style={{ gridArea: "1 / 1" }}
                variants={{
                  enter: (d: number) => ({ x: d * 80, opacity: 0 }),
                  center: { x: 0, opacity: 1 },
                  exit: (d: number) => ({ x: d * -80, opacity: 0, pointerEvents: "none" }),
                }}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.15, ease: EASE_OUT }}
                drag={canDrag ? "x" : false}
                dragConstraints={{ left: 0, right: 0 }}
                dragElastic={0.2}
                onDragStart={() => {
                  dragging.current = true;
                }}
                onDragEnd={(_, info) => {
                  if (info.offset.x < -80) go(week + 1);
                  else if (info.offset.x > 80) go(week - 1);
                  setTimeout(() => (dragging.current = false), 50);
                }}
                className={cx(canDrag && "cursor-grab active:cursor-grabbing")}
              >
                <WeekGrid week={week} filter={filter} statusFilter={statusFilter} onOpen={openSession} />
              </motion.div>
            </AnimatePresence>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 px-1">
              <Legend value={statusFilter} onChange={setStatusFilter} />
              <p className="text-sm text-muted">
                This week:{" "}
                <b className="text-ink tabular">
                  {weekA}/{weekH}
                </b>{" "}
                {weekH > 0 && <span className="tabular">({pct(weekA, weekH).toFixed(0)}%)</span>}
              </p>
            </div>
            <p className="mt-3 flex items-center gap-1.5 px-1 text-xs text-muted">
              <MousePointerClick size={13} /> Tap a class to see how it moved your percentage. Tap a legend item to highlight it.
            </p>
          </div>
        </Card>
      </RevealGroup>

      <RevealGroup className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader icon={Grid3x3} title="Semester heatmap" subtitle="Each square is a day. Hover for details, click to open that week." />
          <div className="p-5">
            <Heatmap filter={filter} week={week} onPick={go} />
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-emerald-500" />All attended</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-emerald-400/60" />≥ 75%</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-amber-400" />50–75%</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-rose-500" />&lt; 50%</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm border-2 border-amber-400" />Holiday</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[var(--ring-track)]" />Upcoming</span>
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader icon={History} title="Recent absences" subtitle={filter === "ALL" ? "Across all subjects" : SUBJECT_BY_ID[filter].name} />
          <ul className="mt-3 px-3 pb-3">
            <AnimatePresence mode="popLayout" initial={false}>
              {recentAbsences.length === 0 && (
                <motion.li key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="py-6 text-center text-sm text-muted">
                  No absences — nice.
                </motion.li>
              )}
              {recentAbsences.map((s, i) => {
                const subj = SUBJECT_BY_ID[s.subject];
                const p = PERIODS[s.period - 1];
                return (
                  <motion.li
                    key={s.id}
                    layout
                    initial={{ opacity: 0, x: -14 }}
                    animate={{ opacity: 1, x: 0, transition: { delay: i * 0.04, duration: 0.14, ease: EASE_OUT } }}
                    exit={{ opacity: 0, x: 14, transition: { duration: 0.15 } }}
                  >
                    <motion.button
                      type="button"
                      whileHover={{ x: 4 }}
                      onClick={(e) => openSession(s, { x: e.clientX, y: e.clientY })}
                      className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-surface-2"
                    >
                      <span className="h-8 w-1 rounded-full" style={{ background: subj.color }} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-semibold text-ink">{subj.name}</p>
                        <p className="text-xs text-muted">
                          {fmtDate(fromIso(s.date), { weekday: "short", day: "numeric", month: "short" })} · Hour {s.period} · {fmtTime(p.start)}
                        </p>
                      </div>
                      <ChevronRight size={15} className="text-muted" />
                    </motion.button>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        </Card>
      </RevealGroup>

      <RevealGroup className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader icon={Clock} title="By hour of the day" subtitle="Your attendance in each teaching hour" />
          <ChartFrame className="h-64 px-2 pt-4 pb-2 sm:px-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={withData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} tick={axisTick} axisLine={false} tickLine={false} unit="%" />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--surface-2)" }} />
                <ReferenceLine y={75} stroke="#f43f5e" strokeDasharray="5 4" />
                <Bar dataKey="percent" name="Attendance" radius={[8, 8, 0, 0]} maxBarSize={44} animationDuration={350}>
                  {withData.map((p) => (
                    <Cell key={p.key} fill={p === worstHour ? "#f43f5e" : "var(--primary)"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
        </Card>
        <Card>
          <CardHeader icon={CalendarClock} title="By day of the week" subtitle="Which weekdays you skip most" />
          <ChartFrame className="h-64 px-2 pt-4 pb-2 sm:px-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={daysWithData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="key" tick={axisTick} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} tick={axisTick} axisLine={false} tickLine={false} unit="%" />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--surface-2)" }} />
                <ReferenceLine y={75} stroke="#f43f5e" strokeDasharray="5 4" />
                <Bar dataKey="percent" name="Attendance" radius={[8, 8, 0, 0]} maxBarSize={44} animationDuration={350} animationBegin={0}>
                  {daysWithData.map((d) => (
                    <Cell key={d.key} fill={d === worstDay ? "#f59e0b" : "var(--primary)"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
        </Card>
      </RevealGroup>

      {worstHour && (
        <RevealGroup className="mt-5">
          <Card className="relative overflow-hidden border-primary/30 bg-primary-soft">
            <div className="flex items-start gap-3 p-5">
              <motion.span
                className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-white"
                animate={{ boxShadow: ["0 0 0 0 rgba(99,102,241,0.5)", "0 0 0 10px rgba(99,102,241,0)"] }}
                transition={{ duration: 1.8, repeat: Infinity }}
              >
                <Lightbulb size={18} />
              </motion.span>
              <div className="text-sm text-ink">
                <p className="font-bold">Insight</p>
                <p className="mt-1 text-muted">
                  You attend only <AnimatedNumber value={worstHour.percent} suffix="%" className="font-bold text-ink" /> of hour-{worstHour.period}{" "}
                  classes ({fmtTime(worstHour.label)}), versus <AnimatedNumber value={restAvg} suffix="%" className="font-bold text-ink" /> for the
                  rest of the day.
                  {worstDay && (
                    <>
                      {" "}
                      <b className="text-ink">{worstDay.key}</b> is your weakest day at{" "}
                      <AnimatedNumber value={worstDay.percent} suffix="%" className="font-bold text-ink" />.
                    </>
                  )}{" "}
                  Fixing just the first hour is the fastest way to lift your overall percentage.
                </p>
              </div>
            </div>
          </Card>
        </RevealGroup>
      )}

      <Modal open={open !== null} onClose={() => setOpen(null)} origin={open?.at} labelledBy="session-title">
        {open && <SessionDetail session={open.session} onClose={() => setOpen(null)} />}
      </Modal>
    </div>
  );
}
