import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDownRight, ArrowUpRight, Award, BookOpen, ChartColumn, GraduationCap, Medal, RotateCcw, Target, TrendingUp, Trophy } from "lucide-react";
import {
  CLASS_SIZE,
  END_SEM_MAX,
  GRADES,
  INTERNAL_MAX,
  PAST_SEMESTERS,
  SELF_MARKS_SUMMARY,
  SELF_OVERALL_RANK,
  SELF_SUMMARY,
  gradeFor,
  type SubjectId,
} from "../data/source";
import { attendanceMarks } from "../lib/attendance";
import { ChartTooltip, axisTick } from "../components/ChartTooltip";
import { AnimatedNumber, ChartFrame, Confetti, EASE_OUT, RevealGroup, rowVariants } from "../components/motion";
import { Card, CardHeader, PageHeader, Segmented, Slider, StatTile, SubjectChip, cx } from "../components/ui";

const GRADE_COLORS: Record<string, string> = {
  O: "#10b981",
  "A+": "#22c55e",
  A: "#84cc16",
  "B+": "#eab308",
  B: "#f59e0b",
  C: "#f97316",
  F: "#f43f5e",
};

const PAST_CREDITS = PAST_SEMESTERS.reduce((a, s) => a + s.credits, 0);
const LAST_SEM = PAST_SEMESTERS.at(-1) ?? null;
const PAST_POINTS = PAST_SEMESTERS.reduce((a, s) => a + s.sgpa * s.credits, 0);
const CGPA = PAST_CREDITS ? PAST_POINTS / PAST_CREDITS : null; // none yet for new students
const SEM_CREDITS = SELF_MARKS_SUMMARY.reduce((a, m) => a + m.subject.credits, 0);

function matchInternals(): Record<SubjectId, number> {
  return Object.fromEntries(
    SELF_MARKS_SUMMARY.map((m) => [m.subject.id, Math.round((m.internal / INTERNAL_MAX) * END_SEM_MAX)]),
  ) as Record<SubjectId, number>;
}

function GradeBadge({ grade, size = "md" }: { grade: string; size?: "sm" | "md" }) {
  return (
    <span className={cx("relative inline-grid place-items-center", size === "md" ? "h-7 w-10" : "h-6 w-9")}>
      <AnimatePresence initial={false}>
        <motion.span
          key={grade}
          initial={{ scale: 0.2, rotate: -40, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          exit={{ scale: 0.2, rotate: 40, opacity: 0 }}
          transition={{ type: "spring", stiffness: 520, damping: 22 }}
          className={cx("grid h-full w-full place-items-center rounded-lg font-extrabold text-white shadow-sm", size === "md" ? "text-sm" : "text-xs")}
          style={{ background: GRADE_COLORS[grade], gridArea: "1 / 1" }}
        >
          {grade}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export function Marks() {
  const [selected, setSelected] = useState(SELF_MARKS_SUMMARY[0]?.subject.id ?? "");
  const [endSem, setEndSem] = useState<Record<SubjectId, number>>(matchInternals);

  const internalAvgPct =
    (SELF_MARKS_SUMMARY.reduce((a, m) => a + m.internal, 0) / (SELF_MARKS_SUMMARY.length * INTERNAL_MAX)) * 100;

  const predicted = SELF_MARKS_SUMMARY.map((m) => {
    const total = m.internal + endSem[m.subject.id];
    return { m, total, ...gradeFor(total) };
  });
  const sgpa = SEM_CREDITS ? predicted.reduce((a, p) => a + p.point * p.m.subject.credits, 0) / SEM_CREDITS : 0;
  const newCgpa = PAST_CREDITS + SEM_CREDITS ? (PAST_POINTS + sgpa * SEM_CREDITS) / (PAST_CREDITS + SEM_CREDITS) : 0;
  const deltaVsCgpa = sgpa - (CGPA ?? sgpa);

  // confetti when the prediction crosses 9.0
  const [fire, setFire] = useState(0);
  const prevSgpa = useRef(sgpa);
  useEffect(() => {
    if (prevSgpa.current < 9 && sgpa >= 9) setFire(Date.now());
    prevSgpa.current = sgpa;
  }, [sgpa]);

  const sgpaTrend = useMemo(() => {
    const t = [
      ...PAST_SEMESTERS.map((s) => ({ sem: s.sem, sgpa: s.sgpa as number | null, projected: null as number | null })),
      { sem: "Sem 5", sgpa: null as number | null, projected: +sgpa.toFixed(2) },
    ];
    if (t.length > 1) t[t.length - 2].projected = t[t.length - 2].sgpa; // no past semesters for new students
    return t;
  }, [sgpa]);

  const current = SELF_MARKS_SUMMARY.find((m) => m.subject.id === selected)!;
  const attendance = SELF_SUMMARY.find((s) => s.subject.id === selected)!;
  const chartData = current.rows.map((r) => ({
    name: r.component.label.replace("Cycle Test", "CT"),
    You: +((r.mine / r.component.max) * 100).toFixed(1),
    "Class avg": +((r.avg / r.component.max) * 100).toFixed(1),
    Highest: +((r.high / r.component.max) * 100).toFixed(1),
  }));

  const attMark = attendanceMarks(attendance.percent);
  const nextThreshold = [75, 80, 85, 90, 95].find((t) => attendance.percent < t);
  const classesForNext = nextThreshold
    ? Math.ceil((nextThreshold * attendance.held - 100 * attendance.attended) / (100 - nextThreshold))
    : 0;

  const oneGradeUp = () =>
    setEndSem((prev) => {
      const next = { ...prev };
      for (const p of predicted) {
        const idx = GRADES.findIndex((g) => g.grade === p.grade);
        const better = idx === -1 ? GRADES[GRADES.length - 1] : idx > 0 ? GRADES[idx - 1] : null;
        if (better) next[p.m.subject.id] = Math.min(END_SEM_MAX, Math.max(prev[p.m.subject.id], better.min - p.m.internal));
      }
      return next;
    });

  return (
    <div>
      <PageHeader title="Marks & grades" description="Internal assessment, how you compare with the class — and a live predictor for what your end-sem scores do to your SGPA." />

      <RevealGroup className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile icon={GraduationCap} label="CGPA" value={CGPA === null ? "—" : <AnimatedNumber value={CGPA} decimals={2} />} sub={`${PAST_SEMESTERS.length} semesters · ${PAST_CREDITS} credits`} />
        <StatTile
          icon={TrendingUp}
          tone={deltaVsCgpa >= 0 ? "emerald" : "rose"}
          label="Predicted SGPA"
          value={<AnimatedNumber value={sgpa} decimals={2} duration={0.5} />}
          sub={
            <span className={cx("inline-flex items-center gap-0.5 font-semibold", deltaVsCgpa >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>
              {deltaVsCgpa >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
              {deltaVsCgpa >= 0 ? "+" : ""}
              {deltaVsCgpa.toFixed(2)} vs CGPA
            </span>
          }
        />
        <StatTile icon={BookOpen} tone="sky" label="Internal average" value={<AnimatedNumber value={internalAvgPct} decimals={1} suffix="%" />} sub={`across ${SELF_MARKS_SUMMARY.length} subjects`} />
        <StatTile icon={Medal} tone="amber" label="Class rank" value={<AnimatedNumber value={SELF_OVERALL_RANK} prefix="#" />} sub={`of ${CLASS_SIZE} by internal marks`} />
      </RevealGroup>

      <RevealGroup className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader icon={ChartColumn} title="Subject breakdown" subtitle="Your marks vs class average and topper, as % of each component" />
          <div className="px-5 pt-4">
            <Segmented value={selected} onChange={setSelected} size="sm" options={SELF_MARKS_SUMMARY.map((m) => ({ value: m.subject.id, label: m.subject.short }))} />
          </div>
          <ChartFrame className="h-72 px-2 pt-4 pb-2 sm:px-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barGap={3}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={axisTick} axisLine={false} tickLine={false} interval={0} />
                <YAxis domain={[0, 100]} tick={axisTick} axisLine={false} tickLine={false} unit="%" />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--surface-2)" }} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "var(--muted)" }} />
                <Bar dataKey="You" fill={current.subject.color} radius={[6, 6, 0, 0]} maxBarSize={22} animationDuration={350} />
                <Bar dataKey="Class avg" fill="var(--muted)" fillOpacity={0.35} radius={[6, 6, 0, 0]} maxBarSize={22} animationDuration={350} animationBegin={0} />
                <Bar dataKey="Highest" fill="var(--muted)" fillOpacity={0.7} radius={[6, 6, 0, 0]} maxBarSize={22} animationDuration={350} animationBegin={0} />
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
          <div className="grid grid-cols-3 gap-3 border-t border-line p-5 text-center">
            <div>
              <p className="text-xs text-muted">Your internal</p>
              <p className="text-xl font-extrabold text-ink">
                <AnimatedNumber value={current.internal} decimals={current.internal % 1 ? 1 : 0} duration={0.6} />
                <span className="text-sm font-semibold text-muted">/{INTERNAL_MAX}</span>
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Class average</p>
              <p className="text-xl font-extrabold text-ink">
                <AnimatedNumber value={current.classAvg} decimals={1} duration={0.6} />
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Subject rank</p>
              <p className="text-xl font-extrabold text-ink">
                <AnimatedNumber value={current.rank} prefix="#" duration={0.6} />
                <span className="text-sm font-semibold text-muted">/{CLASS_SIZE}</span>
              </p>
            </div>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            {nextThreshold && (
              <motion.p
                key={selected}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
                className="mx-5 mb-5 rounded-xl bg-primary-soft px-4 py-3 text-[13px] text-ink"
              >
                Attendance marks: <b>{attMark}/5</b> at {attendance.percent.toFixed(1)}%. Attend the next <b>{classesForNext}</b> {current.subject.short}{" "}
                classes in a row to cross {nextThreshold}% and earn <b>+1 mark</b>.
              </motion.p>
            )}
          </AnimatePresence>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader icon={TrendingUp} title="SGPA trend" subtitle="The dashed point follows the predictor below" />
          <ChartFrame className="h-60 px-2 pt-4 pb-2 sm:px-4">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sgpaTrend} margin={{ top: 8, right: 16, left: -22, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="sem" tick={axisTick} axisLine={false} tickLine={false} />
                <YAxis domain={[6, 10]} tick={axisTick} axisLine={false} tickLine={false} />
                <Tooltip content={<ChartTooltip unit="" />} />
                <Line dataKey="sgpa" name="SGPA" stroke="var(--primary)" strokeWidth={2.5} dot={{ r: 4, fill: "var(--primary)" }} connectNulls={false} animationDuration={350} />
                <Line
                  dataKey="projected"
                  name="Predicted"
                  stroke="var(--primary)"
                  strokeWidth={2}
                  strokeDasharray="5 5"
                  dot={{ r: 5, fill: "var(--surface)", stroke: "var(--primary)", strokeWidth: 2 }}
                  connectNulls
                  animationDuration={350}
                />
              </LineChart>
            </ResponsiveContainer>
          </ChartFrame>
          <div className="grid grid-cols-2 gap-2 px-5 pb-5">
            {PAST_SEMESTERS.map((s, i) => (
              <motion.div
                key={s.sem}
                variants={rowVariants}
                custom={i}
                whileHover={{ scale: 1.03 }}
                className="flex items-center justify-between rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm"
              >
                <span className="text-muted">{s.sem}</span>
                <span className="font-bold text-ink tabular">{s.sgpa.toFixed(2)}</span>
              </motion.div>
            ))}
          </div>
        </Card>
      </RevealGroup>

      {/* Predictor */}
      <RevealGroup className="mt-5">
        <Card className="overflow-hidden">
          <CardHeader
            icon={Target}
            title="SGPA predictor"
            subtitle={`Drag your expected end-sem marks (out of ${END_SEM_MAX}). Grade boundaries are marked on each slider.`}
            action={
              <div className="flex flex-wrap gap-2">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={oneGradeUp}
                  className="shimmer inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-500 to-purple-500 px-3 py-1.5 text-xs font-bold text-white shadow-md shadow-indigo-500/25"
                >
                  <Trophy size={13} /> One grade up
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={() => setEndSem(matchInternals())}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-surface-2"
                >
                  <RotateCcw size={13} /> Match internals
                </motion.button>
              </div>
            }
          />
          <div className="grid grid-cols-1 gap-6 p-5 sm:p-6 xl:grid-cols-[1fr_280px]">
            <div className="space-y-5">
              {predicted.map(({ m, total, grade }, i) => {
                const ticks = GRADES.map((g) => ({ at: g.min - m.internal, label: g.grade, color: GRADE_COLORS[g.grade] })).filter(
                  (t) => t.at > 0 && t.at <= END_SEM_MAX,
                );
                return (
                  <motion.div key={m.subject.id} variants={rowVariants} custom={i} className="grid grid-cols-[1fr_auto] items-end gap-x-4 gap-y-1 sm:grid-cols-[150px_1fr_auto]">
                    <div className="min-w-0 sm:pb-0.5">
                      <SubjectChip name={m.subject.short} color={m.subject.color} />
                      <p className="mt-1 truncate text-xs text-muted">
                        internal {m.internal}/{INTERNAL_MAX} · {m.subject.credits} cr
                      </p>
                    </div>
                    <div className="order-3 col-span-2 sm:order-none sm:col-span-1">
                      <Slider
                        label={`${m.subject.name} end-sem marks`}
                        value={endSem[m.subject.id]}
                        min={0}
                        max={END_SEM_MAX}
                        ticks={ticks}
                        onChange={(v) => setEndSem((prev) => ({ ...prev, [m.subject.id]: v }))}
                      />
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="w-16 text-right leading-tight">
                        <p className="text-sm font-bold text-ink tabular">
                          {endSem[m.subject.id]}
                          <span className="text-xs font-semibold text-muted">/{END_SEM_MAX}</span>
                        </p>
                        <p className="text-[11px] text-muted tabular">{total}/100</p>
                      </div>
                      <GradeBadge grade={grade} />
                    </div>
                  </motion.div>
                );
              })}
            </div>

            <div className="relative h-fit rounded-2xl border border-line bg-surface-2 p-5 xl:sticky xl:top-24">
              <Confetti fire={fire} />
              <p className="text-xs font-bold tracking-wide text-muted uppercase">Predicted SGPA</p>
              <AnimatedNumber value={sgpa} decimals={2} duration={0.45} className="mt-1 block text-5xl font-extrabold tracking-tight text-ink" />
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--ring-track)]">
                <motion.div
                  className="h-full rounded-full bg-gradient-to-r from-amber-400 via-lime-400 to-emerald-500"
                  animate={{ width: `${(sgpa / 10) * 100}%` }}
                  transition={{ type: "spring", stiffness: 180, damping: 24 }}
                />
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-xs text-muted">New CGPA</p>
                  <AnimatedNumber value={newCgpa} decimals={2} duration={0.45} className="text-lg font-bold text-ink" />
                </div>
                {LAST_SEM && (
                  <div className="rounded-xl bg-surface p-3">
                    <p className="text-xs text-muted">vs {LAST_SEM.sem}</p>
                    <p className={cx("text-lg font-bold tabular", sgpa >= LAST_SEM.sgpa ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>
                      {sgpa >= LAST_SEM.sgpa ? "+" : ""}
                      {(sgpa - LAST_SEM.sgpa).toFixed(2)}
                    </p>
                  </div>
                )}
              </div>
              <div className="mt-4 flex flex-wrap gap-1.5">
                {predicted.map((p) => (
                  <motion.span key={p.m.subject.id} layout className="inline-flex items-center gap-1 rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-muted">
                    {p.m.subject.short}
                    <GradeBadge grade={p.grade} size="sm" />
                  </motion.span>
                ))}
              </div>
              <p className="mt-3 text-[11.5px] text-muted">Push it past 9.00 for a surprise.</p>
            </div>
          </div>
        </Card>
      </RevealGroup>

      {/* Full table */}
      <RevealGroup className="mt-5">
        <Card className="overflow-hidden">
          <CardHeader icon={Award} title="Internal assessment" subtitle={`Out of ${INTERNAL_MAX}. Hover a component to see class average / highest.`} />
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-y border-line bg-surface-2 text-left text-xs font-semibold text-muted">
                  <th className="px-5 py-2.5">Subject</th>
                  <th className="px-3 py-2.5">Components</th>
                  <th className="px-3 py-2.5 text-right">Internal</th>
                  <th className="px-3 py-2.5 text-right">Class avg</th>
                  <th className="px-3 py-2.5 text-center">Predicted grade</th>
                  <th className="px-5 py-2.5 text-right">Credits</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {predicted.map(({ m, grade }, i) => (
                  <motion.tr key={m.subject.id} variants={rowVariants} custom={i} className="transition-colors hover:bg-surface-2">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2.5">
                        <SubjectChip name={m.subject.short} color={m.subject.color} />
                        <span className="hidden truncate font-medium text-ink xl:inline">{m.subject.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {m.rows.map((r) => (
                          <motion.span
                            key={r.component.key}
                            whileHover={{ y: -2, scale: 1.05 }}
                            title={`${r.component.label}: class avg ${r.avg}, highest ${r.high}`}
                            className="cursor-default rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[11.5px] text-muted tabular"
                          >
                            {r.component.label.replace("Cycle Test ", "CT").replace("Lab Performance", "Perf").replace("Model Exam", "Model")}{" "}
                            <b className="text-ink">{r.mine}</b>/{r.component.max}
                          </motion.span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-bold text-ink tabular">{m.internal}</td>
                    <td className="px-3 py-3 text-right text-muted tabular">{m.classAvg}</td>
                    <td className="px-3 py-3 text-center">
                      <GradeBadge grade={grade} size="sm" />
                    </td>
                    <td className="px-5 py-3 text-right text-muted tabular">{m.subject.credits}</td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </RevealGroup>

      <motion.p
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true }}
        transition={{ duration: 0.24, ease: EASE_OUT }}
        className="mt-4 text-center text-xs text-muted"
      >
        Grades: O ≥ 91 · A+ ≥ 81 · A ≥ 71 · B+ ≥ 61 · B ≥ 56 · C ≥ 50 (out of 100 = internal 50 + end-sem 50)
      </motion.p>
    </div>
  );
}
