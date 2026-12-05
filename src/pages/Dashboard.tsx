import { Link } from "react-router";
import { motion } from "motion/react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowRight, BookOpen, CalendarDays, CircleCheck, GraduationCap, TrendingUp, TriangleExclamationPoint } from "lucide-react";
import {
  CLASS_AVG_ATTENDANCE,
  NOW,
  PAST_SEMESTERS,
  SELF_SUMMARY,
  SELF_TOTAL,
  SEMESTER,
  STUDENT,
  nextTeachingDay,
  scheduleFor,
  selfWeeklyTrend,
  type ScheduleSlot,
} from "../data/source";
import { STANDING_META, canSkip, mustAttend, pct, standing } from "../lib/attendance";
import { DAY_NAMES_LONG, fmtDate, fmtTime, greeting, toMinutes } from "../lib/dates";
import { ChartTooltip, axisTick } from "../components/ChartTooltip";
import { AnimatedNumber, ChartFrame, EASE_OUT, InteractiveCard, RevealGroup, RollingNumber, rowVariants } from "../components/motion";
import { Card, CardHeader, MarginBar, PageHeader, Ring, StandingBadge, StatTile, SubjectChip, cx } from "../components/ui";

const TARGET = SEMESTER.targetDefault;

export function MarginText({ attended, held, target = TARGET, compact = false }: { attended: number; held: number; target?: number; compact?: boolean }) {
  const need = mustAttend(attended, held, target);
  const skip = canSkip(attended, held, target);
  if (need > 0)
    return (
      <span className="font-semibold text-rose-600 dark:text-rose-400">
        Attend next <RollingNumber value={need} /> {compact ? "" : need === 1 ? "class" : "classes"} to reach {target}%
      </span>
    );
  if (skip === 0)
    return <span className="font-semibold text-amber-600 dark:text-amber-400">No skips left — attend the next class</span>;
  return (
    <span className={cx("font-semibold", skip < 3 ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400")}>
      You can skip <RollingNumber value={skip} /> {skip === 1 ? "class" : "classes"}
    </span>
  );
}

function slotStatus(slot: ScheduleSlot, isToday: boolean) {
  const nowMin = NOW.getHours() * 60 + NOW.getMinutes();
  if (!slot.session) return { label: "", cls: "" };
  if (slot.session.state === "cancelled") return { label: "Cancelled", cls: "bg-surface-2 text-muted" };
  if (slot.session.state === "held") {
    if (slot.mark === "A") return { label: "Absent", cls: "bg-rose-500/10 text-rose-600 dark:text-rose-400" };
    if (slot.mark === "OD") return { label: "On duty", cls: "bg-sky-500/10 text-sky-600 dark:text-sky-400" };
    return { label: "Present", cls: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" };
  }
  const start = toMinutes(slot.period.start);
  const end = toMinutes(slot.period.end);
  if (isToday && nowMin >= start && nowMin < end)
    return { label: "Ongoing", cls: "bg-primary-soft text-primary", live: true, progress: (nowMin - start) / (end - start) };
  return { label: "Upcoming", cls: "bg-surface-2 text-muted" };
}

function TodayCard() {
  const { date, isToday } = nextTeachingDay();
  const slots = scheduleFor(date);
  const lastClass = slots.reduce((acc, s, i) => (s.subject ? i : acc), -1);
  const visible = slots.slice(0, lastClass + 1);
  return (
    <Card className="flex h-full flex-col">
      <CardHeader
        icon={CalendarDays}
        title={isToday ? "Today's classes" : `Next up · ${DAY_NAMES_LONG[date.getDay()]}`}
        subtitle={isToday ? fmtDate(date, { weekday: "long", day: "numeric", month: "long" }) : "No classes today — here's your next day"}
      />
      <ol className="relative mt-4 flex-1 space-y-1 px-3 pb-4">
        {visible.map((slot, i) => {
          const st = slotStatus(slot, isToday);
          return (
            <motion.li key={slot.period.no} variants={rowVariants} custom={i}>
              {i === 4 && (
                <div className="my-1.5 flex items-center gap-2 px-2 text-[11px] font-semibold tracking-wide text-muted uppercase">
                  <span className="h-px flex-1 bg-line" /> Lunch <span className="h-px flex-1 bg-line" />
                </div>
              )}
              <motion.div
                whileHover={slot.subject ? { x: 4 } : undefined}
                transition={{ type: "spring", stiffness: 400, damping: 28 }}
                className={cx("flex items-center gap-3 rounded-xl px-2 py-2", slot.subject && "hover:bg-surface-2")}
              >
                <div className="w-14 shrink-0 text-right">
                  <p className="text-[12.5px] font-bold text-ink tabular">{fmtTime(slot.period.start).replace(" ", " ")}</p>
                  <p className="text-[11px] text-muted">Hour {slot.period.no}</p>
                </div>
                <motion.span
                  className="h-9 w-1 shrink-0 origin-top rounded-full"
                  style={{ background: slot.subject?.color ?? "var(--border)" }}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ delay: 0.3 + i * 0.05, duration: 0.5, ease: EASE_OUT }}
                />
                {slot.subject ? (
                  <>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-semibold text-ink">{slot.subject.name}</p>
                      <p className="truncate text-xs text-muted">{slot.subject.room}</p>
                      {"progress" in st && st.progress != null && (
                        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--ring-track)]">
                          <motion.div
                            className="h-full rounded-full bg-primary"
                            initial={{ width: 0 }}
                            animate={{ width: `${st.progress * 100}%` }}
                            transition={{ duration: 1.2, ease: EASE_OUT }}
                          />
                        </div>
                      )}
                    </div>
                    <span className={cx("inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold", st.cls)}>
                      {"live" in st && st.live && <span className="live-dot size-1.5 rounded-full bg-emerald-500" />}
                      {st.label}
                    </span>
                  </>
                ) : (
                  <p className="flex-1 text-[13px] text-muted italic">Free period</p>
                )}
              </motion.div>
            </motion.li>
          );
        })}
      </ol>
    </Card>
  );
}

export function Dashboard() {
  const overall = pct(SELF_TOTAL.attended, SELF_TOTAL.held);
  const overallStanding = standing(SELF_TOTAL.attended, SELF_TOTAL.held, TARGET);
  const short = SELF_SUMMARY.filter((s) => standing(s.attended, s.held, TARGET) === "short");
  const safeCount = SELF_SUMMARY.length - short.length;
  const trend = selfWeeklyTrend();
  const cgpa =
    PAST_SEMESTERS.reduce((a, s) => a + s.sgpa * s.credits, 0) / PAST_SEMESTERS.reduce((a, s) => a + s.credits, 0);
  const tone = STANDING_META[overallStanding];

  return (
    <div>
      <PageHeader
        title={`${greeting()}, ${STUDENT.firstName}`}
        description="Your attendance, your margin to 75% and what's next — at a glance."
      />

      <RevealGroup className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* Hero */}
        <Card className="relative overflow-hidden xl:col-span-2">
          <motion.div
            aria-hidden
            className="pointer-events-none absolute -top-28 -right-20 size-80 rounded-full bg-gradient-to-br from-indigo-500/20 to-purple-500/10 blur-3xl"
            animate={{ x: [0, -40, 10, 0], y: [0, 30, -10, 0], scale: [1, 1.1, 0.95, 1] }}
            transition={{ duration: 16, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.div
            aria-hidden
            className="pointer-events-none absolute -bottom-32 left-1/3 size-72 rounded-full blur-3xl"
            style={{ background: `${tone.hex}22` }}
            animate={{ x: [0, 50, -20, 0], y: [0, -20, 10, 0] }}
            transition={{ duration: 18, repeat: Infinity, ease: "easeInOut" }}
          />
          <div className="relative flex flex-col gap-6 p-5 sm:flex-row sm:items-center sm:p-7">
            <motion.div whileHover={{ scale: 1.04, rotate: -2 }} transition={{ type: "spring", stiffness: 300, damping: 18 }}>
              <Ring value={overall} size={168} stroke={14} color={tone.hex} marker={TARGET}>
                <div>
                  <AnimatedNumber value={overall} decimals={1} suffix="%" className="block text-[34px] leading-none font-extrabold tracking-tight text-ink" />
                  <p className="mt-1 text-xs font-semibold text-muted">overall</p>
                </div>
              </Ring>
            </motion.div>
            <div className="min-w-0 flex-1 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-ink">Overall attendance</h2>
                <StandingBadge standing={overallStanding} />
              </div>
              <p className="text-sm text-muted">
                Attended <AnimatedNumber value={SELF_TOTAL.attended} className="font-bold text-ink" /> of{" "}
                <AnimatedNumber value={SELF_TOTAL.held} className="font-bold text-ink" /> classes
                {SELF_TOTAL.od > 0 && <> (incl. {SELF_TOTAL.od} on-duty)</>}. Class average is{" "}
                <AnimatedNumber value={CLASS_AVG_ATTENDANCE} decimals={1} suffix="%" className="font-bold text-ink" />.
              </p>
              <div className="rounded-xl border border-line bg-surface-2/80 px-4 py-3 text-sm backdrop-blur">
                <MarginText attended={SELF_TOTAL.attended} held={SELF_TOTAL.held} />
                <span className="text-muted"> overall and stay above {TARGET}%.</span>
              </div>
              {short.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <motion.span
                    animate={{ rotate: [0, -12, 12, -6, 0] }}
                    transition={{ duration: 0.8, delay: 1.2, repeat: Infinity, repeatDelay: 4 }}
                    className="inline-flex"
                  >
                    <TriangleExclamationPoint size={16} className="text-rose-500" />
                  </motion.span>
                  <span className="font-semibold text-ink">
                    {short.length} {short.length === 1 ? "subject is" : "subjects are"} below {TARGET}%:
                  </span>
                  {short.map((s, i) => (
                    <motion.span
                      key={s.subject.id}
                      initial={{ opacity: 0, scale: 0.6 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ delay: 0.6 + i * 0.1, type: "spring", stiffness: 500, damping: 20 }}
                      whileHover={{ y: -2, scale: 1.05 }}
                    >
                      <Link to={`/planner?subject=${s.subject.id}`}>
                        <SubjectChip name={`${s.subject.short} · ${s.percent.toFixed(1)}%`} color={s.subject.color} />
                      </Link>
                    </motion.span>
                  ))}
                </div>
              ) : (
                <p className="flex items-center gap-2 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                  <CircleCheck size={16} /> Every subject is above {TARGET}%.
                </p>
              )}
            </div>
          </div>
        </Card>

        <div className="xl:row-span-2">
          <TodayCard />
        </div>

        {/* Stat tiles */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 xl:col-span-2">
          <StatTile
            icon={BookOpen}
            label="Classes attended"
            value={
              <>
                <AnimatedNumber value={SELF_TOTAL.attended} />/<AnimatedNumber value={SELF_TOTAL.held} />
              </>
            }
            sub={`${SELF_TOTAL.remaining} classes left this semester`}
          />
          <StatTile
            icon={CircleCheck}
            tone="emerald"
            label="Subjects safe"
            value={
              <>
                <AnimatedNumber value={safeCount} />/{SELF_SUMMARY.length}
              </>
            }
            sub={`at or above ${TARGET}%`}
          />
          <StatTile
            icon={TriangleExclamationPoint}
            tone={short.length ? "rose" : "emerald"}
            label="Subjects short"
            value={<AnimatedNumber value={short.length} />}
            sub={short.length ? "Open the 75% planner" : "Nothing to fix"}
          />
          <StatTile icon={GraduationCap} tone="sky" label="CGPA" value={<AnimatedNumber value={cgpa} decimals={2} />} sub={`after ${PAST_SEMESTERS.length} semesters`} />
        </div>
      </RevealGroup>

      {/* Subjects */}
      <div className="mt-8 mb-4 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-ink">Subject-wise attendance</h2>
          <p className="text-sm text-muted">Every subject needs {TARGET}% on its own. Tap one to plan.</p>
        </div>
        <Link to="/planner" className="group hidden items-center gap-1 text-sm font-semibold text-primary sm:inline-flex">
          Open planner <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" />
        </Link>
      </div>
      <RevealGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" gap={0.06}>
        {SELF_SUMMARY.map((s) => {
          const st = standing(s.attended, s.held, TARGET);
          return (
            <Link key={s.subject.id} to={`/planner?subject=${s.subject.id}`} className="block h-full">
              <InteractiveCard className="h-full p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <SubjectChip name={s.subject.short} color={s.subject.color} />
                    <p className="mt-2 line-clamp-2 text-[14px] leading-snug font-bold text-ink">{s.subject.name}</p>
                    <p className="mt-0.5 truncate text-xs text-muted">{s.faculty.name}</p>
                  </div>
                  <Ring value={s.percent} size={58} stroke={6} color={STANDING_META[st].hex}>
                    <AnimatedNumber value={s.percent} suffix="%" className="text-[12.5px] font-extrabold text-ink" />
                  </Ring>
                </div>
                <div className="mt-4">
                  <MarginBar value={s.percent} target={TARGET} color={STANDING_META[st].hex} />
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted tabular">
                    {s.attended}/{s.held} attended
                  </span>
                  <span className="text-right">
                    <MarginText attended={s.attended} held={s.held} compact />
                  </span>
                </div>
              </InteractiveCard>
            </Link>
          );
        })}
      </RevealGroup>

      {/* Trend */}
      <RevealGroup className="mt-8">
        <Card>
          <CardHeader icon={TrendingUp} title="Attendance trend" subtitle="Bars: that week's attendance · Line: your running overall %" />
          <ChartFrame className="h-72 px-2 pt-4 pb-3 sm:px-4">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={trend} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="weeklyBar" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.45} />
                    <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.08} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="week" tick={axisTick} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={axisTick} axisLine={false} tickLine={false} unit="%" />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--surface-2)" }} />
                <ReferenceLine y={TARGET} stroke="#f43f5e" strokeDasharray="5 4" label={{ value: `${TARGET}%`, fill: "#f43f5e", fontSize: 11, position: "insideTopLeft" }} />
                <Bar dataKey="weekly" name="This week" fill="url(#weeklyBar)" radius={[6, 6, 0, 0]} maxBarSize={28} animationDuration={900} />
                <Line
                  dataKey="cumulative"
                  name="Overall"
                  stroke="var(--primary)"
                  strokeWidth={2.5}
                  dot={false}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--surface)" }}
                  type="monotone"
                  animationDuration={1600}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </ChartFrame>
        </Card>
      </RevealGroup>
    </div>
  );
}
