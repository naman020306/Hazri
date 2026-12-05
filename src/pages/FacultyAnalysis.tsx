import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, stagger } from "motion/react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { Bell, BookOpen, CalendarX, ChartColumn, Check, Clock, Star, TrendingUp, UserX, Users } from "lucide-react";
import {
  CLASS_SIZE,
  FACULTY_SUMMARY,
  INTERNAL_MAX,
  SEMESTER,
  STUDENT,
  classByPeriod,
  classRows,
  classWeeklyTrend,
  correlation,
  type SubjectId,
} from "../data/source";
import { STANDING_META, mustAttend, pct } from "../lib/attendance";
import { useToast } from "../lib/toast";
import { ChartTooltip, axisTick } from "../components/ChartTooltip";
import { AnimatedNumber, ChartFrame, EASE_OUT, InteractiveCard, RevealGroup } from "../components/motion";
import { Avatar, Card, CardHeader, PageHeader, Ring, Segmented, StatTile, SubjectChip, cx } from "../components/ui";

const TARGET = SEMESTER.targetDefault;

const COMPARE = FACULTY_SUMMARY.map((f) => ({
  name: f.faculty.name.replace(/^(Dr\.|Prof\.)\s/, "").split(" ")[0],
  Attendance: +f.avgAttendance.toFixed(1),
  "Internal marks": +f.avgInternalPct.toFixed(1),
}));

const DEFAULTER_IDS = new Set(
  FACULTY_SUMMARY.flatMap((f) => f.subjects.flatMap((s) => classRows(s.id).filter((x) => x.percent < TARGET).map((x) => x.idx))),
);

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <motion.span
          key={i}
          initial={{ scale: 0, rotate: -60 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ delay: 0.4 + i * 0.06, type: "spring", stiffness: 500, damping: 16 }}
          className="inline-flex"
        >
          <Star size={13} className={i <= Math.round(value) ? "fill-amber-400 text-amber-400" : "text-[var(--ring-track)]"} />
        </motion.span>
      ))}
    </span>
  );
}

interface ScatterPoint {
  x: number;
  y: number;
  name: string;
  roll: string;
}

function ScatterTip({ active, payload }: { active?: boolean; payload?: readonly { payload?: ScatterPoint }[] }) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-card">
      <p className="font-semibold text-ink">{p.name}</p>
      <p className="text-muted">{p.roll}</p>
      <p className="mt-1 text-muted">
        Attendance <b className="text-ink">{p.x.toFixed(1)}%</b> · Internal <b className="text-ink">{p.y}/{INTERNAL_MAX}</b>
      </p>
    </div>
  );
}

export function FacultyAnalysis() {
  const toast = useToast();
  const [facultyId, setFacultyId] = useState(FACULTY_SUMMARY[0].faculty.id);
  const summary = FACULTY_SUMMARY.find((f) => f.faculty.id === facultyId)!;
  const [subjectId, setSubjectId] = useState<SubjectId>(summary.subjects[0].id);
  const subject = summary.subjects.find((s) => s.id === subjectId) ?? summary.subjects[0];
  const [hovered, setHovered] = useState<number | null>(null);
  const [sent, setSent] = useState<Set<number>>(new Set());
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const pickFaculty = (id: string) => {
    setFacultyId(id);
    const f = FACULTY_SUMMARY.find((x) => x.faculty.id === id)!;
    setSubjectId(f.subjects[0].id);
    setHovered(null);
  };

  const weekly = useMemo(() => classWeeklyTrend(summary.subjects.map((s) => s.id)), [summary]);
  const byHour = useMemo(() => classByPeriod(summary.subjects.map((s) => s.id)), [summary]);
  const rows = useMemo(() => classRows(subject.id), [subject.id]);
  const points: ScatterPoint[] = useMemo(
    () => rows.filter((x) => x.idx !== 0).map((x) => ({ x: +x.percent.toFixed(1), y: x.internal, name: x.name, roll: x.roll })),
    [rows],
  );
  const self = rows.find((r) => r.idx === 0)!;
  const highlighted = hovered != null ? rows.find((r) => r.idx === hovered) : undefined;
  const r = correlation(
    rows.map((x) => x.percent),
    rows.map((x) => x.internal),
  );
  const atRisk = rows.filter((x) => x.percent < TARGET).sort((a, b) => a.percent - b.percent);

  const dept = useMemo(() => {
    const held = FACULTY_SUMMARY.reduce((a, f) => a + f.held, 0);
    const scheduled = FACULTY_SUMMARY.reduce((a, f) => a + f.scheduled, 0);
    const att = FACULTY_SUMMARY.reduce((a, f) => a + f.avgAttendance * f.held, 0) / held;
    return { held, scheduled, att, cancelledPct: pct(scheduled - held, scheduled) };
  }, []);

  const notify = (idx: number) => setSent((prev) => new Set(prev).add(idx));
  const notifyAll = () => {
    atRisk.forEach((s, i) => timers.current.push(window.setTimeout(() => notify(s.idx), i * 70)));
    toast(`Reminder sent to ${atRisk.length} students`);
  };

  return (
    <div>
      <PageHeader
        title="Faculty analysis"
        description={`Section ${STUDENT.section} · ${CLASS_SIZE} students. Turnout, punctuality, marks and students at risk for every faculty.`}
      />

      <RevealGroup className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile icon={BookOpen} label="Classes held" value={<AnimatedNumber value={dept.held} />} sub={`of ${dept.scheduled} scheduled`} />
        <StatTile icon={Users} tone="emerald" label="Avg turnout" value={<AnimatedNumber value={dept.att} decimals={1} suffix="%" />} sub="across all faculty" />
        <StatTile
          icon={CalendarX}
          tone="amber"
          label="Cancelled"
          value={<AnimatedNumber value={dept.cancelledPct} decimals={1} suffix="%" />}
          sub={`${dept.scheduled - dept.held} classes not taken`}
        />
        <StatTile icon={UserX} tone="rose" label="Below 75% (any subject)" value={<AnimatedNumber value={DEFAULTER_IDS.size} />} sub="students need attention" />
      </RevealGroup>

      {/* Faculty cards */}
      <RevealGroup className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" gap={0.06}>
        {FACULTY_SUMMARY.map((f) => {
          const active = f.faculty.id === facultyId;
          const tone = f.avgAttendance >= 80 ? STANDING_META.safe : f.avgAttendance >= TARGET ? STANDING_META.edge : STANDING_META.short;
          return (
            <button key={f.faculty.id} type="button" onClick={() => pickFaculty(f.faculty.id)} className="block h-full text-left" aria-pressed={active}>
              <InteractiveCard className="h-full">
                {active && (
                  <motion.span
                    layoutId="faculty-active"
                    className="pointer-events-none absolute inset-0 z-10 rounded-2xl ring-2 ring-primary ring-inset"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                  />
                )}
                <div className="p-4">
                  <div className="flex items-start gap-3">
                    <motion.span whileHover={{ scale: 1.1, rotate: -6 }} className="inline-flex">
                      <Avatar initials={f.faculty.initials} color={f.faculty.color} size={42} />
                    </motion.span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-bold text-ink">{f.faculty.name}</p>
                      <p className="truncate text-xs text-muted">
                        {f.faculty.designation} · {f.faculty.experience} yrs
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {f.subjects.map((s) => (
                          <SubjectChip key={s.id} name={s.short} color={s.color} />
                        ))}
                      </div>
                    </div>
                    <Ring value={f.avgAttendance} size={54} stroke={6} color={tone.hex}>
                      <AnimatedNumber value={f.avgAttendance} suffix="%" className="text-[11.5px] font-extrabold text-ink" />
                    </Ring>
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-surface-2 py-2">
                      <p className="text-[11px] text-muted">Held</p>
                      <p className="text-sm font-bold text-ink tabular">
                        {f.held}/{f.scheduled}
                      </p>
                    </div>
                    <div className="rounded-lg bg-surface-2 py-2">
                      <p className="text-[11px] text-muted">Avg marks</p>
                      <p className="text-sm font-bold text-ink">
                        <AnimatedNumber value={f.avgInternalPct} suffix="%" />
                      </p>
                    </div>
                    <div className="rounded-lg bg-surface-2 py-2">
                      <p className="text-[11px] text-muted">At risk</p>
                      <p className={cx("text-sm font-bold", f.defaulters ? "text-rose-600 dark:text-rose-400" : "text-ink")}>
                        <AnimatedNumber value={f.defaulters} />
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <Stars value={f.faculty.rating} /> <b className="text-ink">{f.faculty.rating.toFixed(1)}</b> ({f.faculty.feedbackCount})
                    </span>
                    <span className={cx(f.cancelled / Math.max(1, f.scheduled) > 0.05 && "font-semibold text-amber-600 dark:text-amber-400")}>
                      {f.cancelled} cancelled
                    </span>
                  </div>
                </div>
              </InteractiveCard>
            </button>
          );
        })}
      </RevealGroup>

      <RevealGroup className="mt-5">
        <Card>
          <CardHeader icon={ChartColumn} title="Faculty comparison" subtitle="Average class turnout vs average internal marks" />
          <ChartFrame className="h-72 px-2 pt-4 pb-2 sm:px-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={COMPARE} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barGap={4}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={axisTick} axisLine={false} tickLine={false} interval={0} />
                <YAxis domain={[0, 100]} tick={axisTick} axisLine={false} tickLine={false} unit="%" />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--surface-2)" }} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine y={TARGET} stroke="#f43f5e" strokeDasharray="5 4" />
                <Bar dataKey="Attendance" fill="var(--primary)" radius={[6, 6, 0, 0]} maxBarSize={28} animationDuration={900} />
                <Bar dataKey="Internal marks" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={28} animationDuration={900} animationBegin={150} />
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
        </Card>
      </RevealGroup>

      {/* Selected faculty deep-dive — old and new share one grid cell so the page never collapses mid-switch */}
      <div className="grid">
      <AnimatePresence initial={false}>
        <motion.div
          key={facultyId}
          style={{ gridArea: "1 / 1" }}
          initial="hidden"
          animate="show"
          exit={{ opacity: 0, y: -12, pointerEvents: "none", transition: { duration: 0.2 } }}
          variants={{ hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: EASE_OUT, delayChildren: stagger(0.08, { startDelay: 0.1 }) } } }}
        >
          <div className="mt-8 mb-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex items-center gap-3">
              <Avatar initials={summary.faculty.initials} color={summary.faculty.color} size={40} />
              <div>
                <h2 className="text-lg font-bold text-ink">{summary.faculty.name}</h2>
                <p className="text-sm text-muted">Deep dive · {summary.subjects.map((s) => s.name).join(" & ")}</p>
              </div>
            </div>
            {summary.subjects.length > 1 && (
              <Segmented<SubjectId> size="sm" value={subject.id} onChange={setSubjectId} options={summary.subjects.map((s) => ({ value: s.id, label: s.short }))} />
            )}
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader icon={TrendingUp} title="Weekly turnout" subtitle="% of the section present in this faculty's classes" />
              <ChartFrame className="h-64 px-2 pt-4 pb-2 sm:px-4">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={weekly} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="week" tick={axisTick} axisLine={false} tickLine={false} />
                    <YAxis domain={[40, 100]} tick={axisTick} axisLine={false} tickLine={false} unit="%" />
                    <Tooltip content={<ChartTooltip />} />
                    <ReferenceLine y={TARGET} stroke="#f43f5e" strokeDasharray="5 4" />
                    <Line
                      dataKey="percent"
                      name="Turnout"
                      stroke={summary.faculty.color}
                      strokeWidth={2.5}
                      dot={false}
                      activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--surface)" }}
                      type="monotone"
                      animationDuration={1400}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </ChartFrame>
            </Card>
            <Card>
              <CardHeader icon={Clock} title="Turnout by hour" subtitle="Which teaching hours students skip" />
              <ChartFrame className="h-64 px-2 pt-4 pb-2 sm:px-4">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={byHour} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={axisTick} axisLine={false} tickLine={false} unit="%" />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--surface-2)" }} />
                    <ReferenceLine y={TARGET} stroke="#f43f5e" strokeDasharray="5 4" />
                    <Bar dataKey="percent" name="Turnout" fill={summary.faculty.color} radius={[8, 8, 0, 0]} maxBarSize={44} animationDuration={900} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartFrame>
            </Card>

            <Card>
              <CardHeader
                icon={ChartColumn}
                title="Attendance vs marks"
                subtitle={`${subject.name} · each dot is a student`}
                action={
                  <span className="rounded-lg bg-primary-soft px-2.5 py-1 text-xs font-bold text-primary" title="Pearson correlation">
                    r = <AnimatedNumber value={r} decimals={2} duration={0.6} />
                  </span>
                }
              />
              <ChartFrame className="h-72 px-2 pt-4 pb-2 sm:px-4">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                    <XAxis type="number" dataKey="x" name="Attendance" unit="%" domain={[40, 100]} tick={axisTick} axisLine={false} tickLine={false} />
                    <YAxis type="number" dataKey="y" name="Internal" domain={[0, INTERNAL_MAX]} tick={axisTick} axisLine={false} tickLine={false} />
                    <ZAxis range={[46, 46]} />
                    <Tooltip content={<ScatterTip />} cursor={{ strokeDasharray: "3 3" }} />
                    <ReferenceLine x={TARGET} stroke="#f43f5e" strokeDasharray="5 4" />
                    <Scatter name="Students" data={points} fill={subject.color} fillOpacity={hovered != null ? 0.18 : 0.55} animationDuration={900} />
                    <Scatter
                      name="You"
                      data={[{ x: +self.percent.toFixed(1), y: self.internal, name: `${self.name} (you)`, roll: self.roll }]}
                      fill="#f43f5e"
                      shape="star"
                      isAnimationActive={false}
                    />
                    {highlighted && highlighted.idx !== 0 && (
                      <Scatter
                        name="Selected"
                        data={[{ x: +highlighted.percent.toFixed(1), y: highlighted.internal, name: highlighted.name, roll: highlighted.roll }]}
                        fill="#f59e0b"
                        shape="diamond"
                        isAnimationActive={false}
                      />
                    )}
                  </ScatterChart>
                </ResponsiveContainer>
              </ChartFrame>
              <p className="px-5 pb-5 text-[12.5px] text-muted">
                {r > 0.5 ? "Strong" : r > 0.3 ? "Moderate" : "Weak"} link between showing up and scoring: students who attend more tend to score
                higher in {subject.short}. The red star is you — hover a student on the right to find them here.
              </p>
            </Card>

            <Card className="flex flex-col">
              <CardHeader
                icon={UserX}
                title="Students below 75%"
                subtitle={`${subject.short} · ${atRisk.length} of ${CLASS_SIZE}`}
                action={
                  atRisk.length > 0 ? (
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.94 }}
                      onClick={notifyAll}
                      className="shimmer inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white"
                    >
                      <Bell size={13} /> Notify all
                    </motion.button>
                  ) : undefined
                }
              />
              <div className="mt-3 max-h-[300px] flex-1 overflow-y-auto px-2 pb-3" onMouseLeave={() => setHovered(null)}>
                {atRisk.length === 0 && <p className="py-10 text-center text-sm text-muted">Everyone is above {TARGET}% in this subject.</p>}
                <ul className="divide-y divide-line">
                  {atRisk.map((s, i) => {
                    const done = sent.has(s.idx);
                    return (
                      <motion.li
                        key={s.idx}
                        initial={{ opacity: 0, x: -12 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: 0.25 + Math.min(i, 12) * 0.04, duration: 0.35, ease: EASE_OUT }}
                        onMouseEnter={() => setHovered(s.idx)}
                        className={cx(
                          "flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors",
                          s.idx === 0 && "bg-primary-soft",
                          hovered === s.idx && "bg-amber-500/10",
                        )}
                      >
                        <Avatar
                          initials={s.name
                            .split(" ")
                            .map((n) => n[0])
                            .join("")}
                          color={s.percent < 65 ? "#f43f5e" : "#f59e0b"}
                          size={32}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13.5px] font-semibold text-ink">
                            {s.name} {s.idx === 0 && <span className="text-xs text-primary">(you)</span>}
                          </p>
                          <p className="text-xs text-muted">
                            {s.roll} · needs {mustAttend(s.attended, s.held, TARGET)} straight classes
                          </p>
                        </div>
                        <span className={cx("text-sm font-bold tabular", s.percent < 65 ? "text-rose-600 dark:text-rose-400" : "text-amber-600 dark:text-amber-400")}>
                          {s.percent.toFixed(1)}%
                        </span>
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.85 }}
                          onClick={() => notify(s.idx)}
                          disabled={done}
                          aria-label={done ? `Reminder sent to ${s.name}` : `Notify ${s.name}`}
                          className={cx(
                            "grid size-8 shrink-0 place-items-center rounded-lg border transition-colors",
                            done ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "border-line text-muted hover:bg-surface-2 hover:text-ink",
                          )}
                        >
                          <AnimatePresence mode="wait" initial={false}>
                            <motion.span
                              key={done ? "done" : "bell"}
                              initial={{ scale: 0, rotate: -120 }}
                              animate={{ scale: 1, rotate: 0 }}
                              exit={{ scale: 0, rotate: 120 }}
                              transition={{ type: "spring", stiffness: 500, damping: 20 }}
                              className="grid place-items-center"
                            >
                              {done ? <Check size={14} /> : <Bell size={14} />}
                            </motion.span>
                          </AnimatePresence>
                        </motion.button>
                      </motion.li>
                    );
                  })}
                </ul>
              </div>
            </Card>
          </div>
        </motion.div>
      </AnimatePresence>
      </div>
    </div>
  );
}
