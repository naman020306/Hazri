import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { AnimatePresence, motion } from "motion/react";
import {
  CalendarCheck,
  Calculator,
  Check,
  Info,
  RotateCcw,
  Sigma,
  Sparkles,
  Table2,
  TriangleExclamationPoint,
  WandSparkles,
  X,
} from "lucide-react";
import { SELF_SUMMARY, SELF_TOTAL, SEMESTER, SESSIONS, SUBJECTS, SUBJECT_BY_ID, TODAY, type SubjectId } from "../data/source";
import { STANDING_META, canSkip, fmtPct, mustAttend, pct, semesterOutlook, standing } from "../lib/attendance";
import { daysBetween, fmtDate, fromIso } from "../lib/dates";
import { AnimatedNumber, EASE_OUT, RevealGroup, RollingNumber, rowVariants } from "../components/motion";
import { Card, CardHeader, MarginBar, PageHeader, Ring, Segmented, StandingBadge, SubjectChip, cx } from "../components/ui";

type Choice = SubjectId | "ALL";

interface Block {
  key: string;
  date: string;
  weekday: number;
  periods: number[];
  subject: SubjectId;
  count: number;
}

/** Remaining classes, with each 2-hour lab merged into one block (you skip both hours or neither). */
function upcomingBlocks(choice: Choice): Block[] {
  const blocks: Block[] = [];
  const byKey = new Map<string, Block>();
  for (const s of SESSIONS) {
    if (s.state !== "upcoming" || (choice !== "ALL" && s.subject !== choice)) continue;
    const key = SUBJECT_BY_ID[s.subject].type === "lab" ? `${s.date}-${s.subject}` : s.id;
    const existing = byKey.get(key);
    if (existing) {
      existing.periods.push(s.period);
      existing.count++;
      continue;
    }
    const b: Block = { key, date: s.date, weekday: s.weekday, periods: [s.period], subject: s.subject, count: 1 };
    byKey.set(key, b);
    blocks.push(b);
  }
  return blocks;
}

/** Picks the "cheapest" classes to skip per subject without dropping below target by semester end. */
function autoPlan(choice: Choice, target: number): Set<string> {
  const picked = new Set<string>();
  const ids = choice === "ALL" ? SUBJECTS.map((s) => s.id) : [choice];
  for (const id of ids) {
    const s = SELF_SUMMARY.find((x) => x.subject.id === id)!;
    let allowance = semesterOutlook(s.attended, s.held, s.remaining, target).canMiss;
    const ranked = upcomingBlocks(id)
      .map((b, i) => ({
        b,
        // prefer 9 AM classes, Fridays, and later dates (keeps your % healthy for longer); avoid labs
        score: (b.periods[0] === 1 ? 3 : 0) + (b.weekday === 5 ? 2 : 0) + (b.count > 1 ? -2 : 0) + i * 0.01,
      }))
      .sort((a, z) => z.score - a.score);
    for (const { b } of ranked) {
      if (b.count <= allowance) {
        picked.add(b.key);
        allowance -= b.count;
      }
    }
  }
  return picked;
}

function counts(choice: Choice) {
  if (choice === "ALL") return { attended: SELF_TOTAL.attended, held: SELF_TOTAL.held, remaining: SELF_TOTAL.remaining, name: "All subjects (overall)" };
  const s = SELF_SUMMARY.find((x) => x.subject.id === choice)!;
  return { attended: s.attended, held: s.held, remaining: s.remaining, name: s.subject.name };
}

function BigNumber({ value, label, tone }: { value: number; label: string; tone: "emerald" | "rose" | "amber" | "ink" }) {
  const tones = {
    emerald: "text-emerald-600 dark:text-emerald-400",
    rose: "text-rose-600 dark:text-rose-400",
    amber: "text-amber-600 dark:text-amber-400",
    ink: "text-ink",
  };
  return (
    <div>
      <p className={cx("text-4xl font-extrabold tracking-tight transition-colors", tones[tone])}>
        <RollingNumber value={value} />
      </p>
      <p className="mt-1 text-[13px] font-medium text-muted">{label}</p>
    </div>
  );
}

/** Your running % across the remaining classes, given the current plan. */
function Trajectory({ points, target }: { points: number[]; target: number }) {
  const W = 300;
  const H = 96;
  const lo = Math.floor(Math.min(target - 4, ...points) - 1);
  const hi = Math.ceil(Math.max(target + 4, ...points) + 1);
  const x = (i: number) => (points.length <= 1 ? 0 : (i / (points.length - 1)) * W);
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const line = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${W},${H} L0,${H} Z`;
  const last = points[points.length - 1];
  const below = last < target;
  return (
    <div className="relative mt-4">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible" aria-hidden>
        <defs>
          <linearGradient id="traj-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.28} />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <motion.line
          x1={0}
          x2={W}
          initial={{ y1: y(target), y2: y(target) }}
          animate={{ y1: y(target), y2: y(target) }}
          transition={{ type: "spring", stiffness: 200, damping: 26 }}
          stroke="#f43f5e"
          strokeWidth={1.5}
          strokeDasharray="5 5"
        />
        <motion.path
          initial={{ d: area, opacity: 0 }}
          animate={{ d: area, opacity: 1 }}
          transition={{ type: "spring", stiffness: 200, damping: 26 }}
          fill="url(#traj-fill)"
        />
        <motion.path
          initial={{ pathLength: 0, d: line }}
          animate={{ d: line, pathLength: 1 }}
          transition={{ d: { type: "spring", stiffness: 200, damping: 26 }, pathLength: { duration: 0.3, ease: EASE_OUT } }}
          fill="none"
          stroke={below ? "#f43f5e" : "var(--primary)"}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ transition: "stroke 0.3s" }}
        />
      </svg>
      <motion.span
        className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--surface)] shadow"
        style={{ left: "100%", background: below ? "#f43f5e" : "var(--primary)" }}
        initial={{ top: `${(y(last) / H) * 100}%`, scale: 0 }}
        animate={{ top: `${(y(last) / H) * 100}%`, scale: 1 }}
        transition={{ type: "spring", stiffness: 200, damping: 26 }}
      />
      <span className="absolute left-0 text-[10px] font-bold text-rose-500" style={{ top: `calc(${(y(target) / H) * 100}% - 14px)` }}>
        {target}%
      </span>
    </div>
  );
}

function ClassPlanner({ choice, target, attended, held }: { choice: Choice; target: number; attended: number; held: number }) {
  const blocks = useMemo(() => upcomingBlocks(choice), [choice]);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [planKey, setPlanKey] = useState(0);

  const toggle = (key: string) =>
    setSkipped((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const R = blocks.reduce((a, b) => a + b.count, 0);
  const skippedCount = blocks.reduce((a, b) => a + (skipped.has(b.key) ? b.count : 0), 0);
  const finalPct = pct(attended + R - skippedCount, held + R);
  const finalStanding = standing(attended + R - skippedCount, held + R, target);

  // running % over the remaining classes
  const points = [pct(attended, held)];
  let a = attended;
  let h = held;
  let lowest = { v: Infinity, date: "" };
  for (const b of blocks) {
    h += b.count;
    if (!skipped.has(b.key)) a += b.count;
    const v = pct(a, h);
    points.push(v);
    if (v < lowest.v) lowest = { v, date: b.date };
  }

  // per-subject result when planning everything at once
  const perSubject =
    choice === "ALL"
      ? SELF_SUMMARY.map((s) => {
          const own = blocks.filter((b) => b.subject === s.subject.id);
          const rem = own.reduce((x, b) => x + b.count, 0);
          const sk = own.reduce((x, b) => x + (skipped.has(b.key) ? b.count : 0), 0);
          return { s, final: pct(s.attended + rem - sk, s.held + rem) };
        })
      : [];
  const failing = perSubject.filter((p) => p.final < target);

  const days: { date: string; blocks: Block[] }[] = [];
  for (const b of blocks) {
    const last = days[days.length - 1];
    if (last && last.date === b.date) last.blocks.push(b);
    else days.push({ date: b.date, blocks: [b] });
  }

  const auto = () => {
    setSkipped(autoPlan(choice, target));
    setPlanKey((k) => k + 1);
  };

  return (
    <div className="grid grid-cols-1 gap-5 p-5 sm:p-6 xl:grid-cols-[1fr_340px]">
      <div className="max-h-[460px] space-y-3 overflow-y-auto pr-1">
        {days.length === 0 && <p className="py-10 text-center text-sm text-muted">No classes left this semester.</p>}
        {days.map((day, di) => (
          <motion.div
            key={day.date}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(di, 12) * 0.035, duration: 0.16, ease: EASE_OUT }}
            className="flex flex-col gap-2 sm:flex-row sm:items-start"
          >
            <p className="w-24 shrink-0 pt-1.5 text-xs font-bold text-muted">
              {fmtDate(fromIso(day.date), { weekday: "short", day: "numeric", month: "short" })}
            </p>
            <div className="flex flex-wrap gap-2">
              {day.blocks.map((b) => {
                const subj = SUBJECT_BY_ID[b.subject];
                const off = skipped.has(b.key);
                return (
                  <motion.button
                    key={`${b.key}-${planKey}`}
                    type="button"
                    onClick={() => toggle(b.key)}
                    whileHover={{ y: -2 }}
                    whileTap={{ scale: 0.9 }}
                    initial={planKey && off ? { scale: 0.7 } : false}
                    animate={{ scale: 1 }}
                    transition={{ type: "spring", stiffness: 500, damping: 22 }}
                    aria-pressed={off}
                    className={cx(
                      "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors",
                      off
                        ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                        : "border-line bg-surface-2 text-ink hover:border-primary/40",
                    )}
                    title={off ? "Planned skip — tap to attend" : "Planned attend — tap to skip"}
                  >
                    <span className="size-2 rounded-full" style={{ background: subj.color }} />
                    {choice === "ALL" && <span>{subj.short}</span>}
                    <span className={cx(off ? "line-through opacity-70" : "text-muted")}>H{b.periods.join("–")}</span>
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.span
                        key={off ? "x" : "ok"}
                        initial={{ scale: 0, rotate: -90 }}
                        animate={{ scale: 1, rotate: 0 }}
                        exit={{ scale: 0, rotate: 90 }}
                        transition={{ duration: 0.14 }}
                        className="inline-flex"
                      >
                        {off ? <X size={12} /> : <Check size={12} className="text-emerald-500" />}
                      </motion.span>
                    </AnimatePresence>
                  </motion.button>
                );
              })}
            </div>
          </motion.div>
        ))}
      </div>

      <div className="h-fit rounded-2xl border border-line bg-surface-2 p-5 xl:sticky xl:top-24">
        <p className="text-xs font-bold tracking-wide text-muted uppercase">End of semester</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <AnimatedNumber
            value={finalPct}
            decimals={1}
            suffix="%"
            duration={0.5}
            className={cx("text-4xl font-extrabold tracking-tight transition-colors", STANDING_META[finalStanding].text)}
          />
          <StandingBadge standing={finalStanding} />
        </div>
        <p className="mt-1 text-sm text-muted">
          Skipping <RollingNumber value={skippedCount} className="font-bold text-ink" /> of {R} classes
        </p>
        <Trajectory key={choice} points={points} target={target} />
        {lowest.date && (
          <p className="mt-2 text-xs text-muted">
            Lowest point: <b className={cx(lowest.v < target ? "text-rose-600 dark:text-rose-400" : "text-ink")}>{fmtPct(lowest.v)}</b> on{" "}
            {fmtDate(fromIso(lowest.date), { weekday: "short", day: "numeric", month: "short" })}
          </p>
        )}
        <AnimatePresence>
          {choice === "ALL" && failing.length > 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="mt-3 rounded-xl bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                <p className="font-bold">Would end below {target}%:</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {failing.map((f) => (
                    <motion.span key={f.s.subject.id} layout initial={{ scale: 0 }} animate={{ scale: 1 }} className="rounded-md bg-rose-500/15 px-1.5 py-0.5 font-semibold">
                      {f.s.subject.short} {f.final.toFixed(1)}%
                    </motion.span>
                  ))}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            onClick={auto}
            className="shimmer inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-500 to-purple-500 px-3 py-2 text-[13px] font-bold text-white shadow-md shadow-indigo-500/25"
          >
            <WandSparkles size={14} /> Safe bunks
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            onClick={() => setSkipped(new Set())}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-[13px] font-bold text-ink transition-colors hover:bg-surface-2"
          >
            <RotateCcw size={14} /> Attend all
          </motion.button>
        </div>
        <p className="mt-3 text-[11.5px] leading-relaxed text-muted">
          "Safe bunks" picks the classes you can miss while every subject still ends at or above {target}% — 9 AM and Friday classes first, labs last.
        </p>
      </div>
    </div>
  );
}

export function Planner() {
  const [params, setParams] = useSearchParams();
  const initial = params.get("subject");
  const [choice, setChoice] = useState<Choice>(initial && initial in SUBJECT_BY_ID ? (initial as SubjectId) : "ALL");
  const [target, setTarget] = useState<number>(SEMESTER.targetDefault);
  const { attended, held, remaining, name } = counts(choice);

  const select = (c: Choice) => {
    setChoice(c);
    setParams(c === "ALL" ? {} : { subject: c }, { replace: true });
  };

  const current = pct(attended, held);
  const st = standing(attended, held, target);
  const skip = canSkip(attended, held, target);
  const need = mustAttend(attended, held, target);
  const outlook = semesterOutlook(attended, held, remaining, target);
  const daysLeft = Math.max(0, daysBetween(TODAY, SEMESTER.end));

  const rows = useMemo(
    () =>
      SELF_SUMMARY.map((s) => ({
        s,
        st: standing(s.attended, s.held, target),
        skip: canSkip(s.attended, s.held, target),
        need: mustAttend(s.attended, s.held, target),
        out: semesterOutlook(s.attended, s.held, s.remaining, target),
      })),
    [target],
  );

  return (
    <div>
      <PageHeader title="75% Planner" description="Know exactly how many classes you can skip — or must attend — to stay above the line, right now and by the end of the semester.">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-muted">Target</span>
          <Segmented<number> value={target} onChange={setTarget} options={[75, 80, 85].map((t) => ({ value: t, label: `${t}%` }))} />
        </div>
      </PageHeader>

      <motion.div className="mb-5" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.07, duration: 0.2, ease: EASE_OUT }}>
        <Segmented<Choice>
          value={choice}
          onChange={select}
          size="sm"
          options={[{ value: "ALL", label: "Overall" }, ...SELF_SUMMARY.map((s) => ({ value: s.subject.id as Choice, label: s.subject.short }))]}
        />
      </motion.div>

      <RevealGroup className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {/* Right now */}
        <Card>
          <CardHeader icon={Calculator} title="Right now" subtitle={name} action={<StandingBadge standing={st} />} />
          <div className="flex flex-col items-center gap-6 p-5 sm:flex-row sm:p-6">
            <Ring value={current} size={150} stroke={13} color={STANDING_META[st].hex} marker={target}>
              <div>
                <AnimatedNumber value={current} decimals={1} suffix="%" duration={0.7} className="block text-3xl font-extrabold text-ink" />
                <p className="text-xs font-semibold text-muted tabular">
                  {attended}/{held}
                </p>
              </div>
            </Ring>
            <div className="grid w-full flex-1">
              <AnimatePresence initial={false}>
                <motion.div
                  key={need > 0 ? "need" : "skip"}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.22 }}
                  className="space-y-4"
                  style={{ gridArea: "1 / 1" }}
                >
                  {need > 0 ? (
                    <>
                      <BigNumber value={need} tone="rose" label={`classes in a row you must attend to get back to ${target}%`} />
                      <p className="rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-700 dark:text-rose-300">
                        You are <b>{(target - current).toFixed(1)}%</b> short. After {need} straight classes you'd be at{" "}
                        <b>{fmtPct(pct(attended + need, held + need))}</b>.
                      </p>
                    </>
                  ) : (
                    <>
                      <BigNumber value={skip} tone={skip < 3 ? "amber" : "emerald"} label={`classes you can skip in a row and still stay ≥ ${target}%`} />
                      <p className="rounded-xl bg-emerald-500/10 px-3.5 py-2.5 text-[13px] text-emerald-700 dark:text-emerald-300">
                        {skip > 0 ? (
                          <>
                            Skip {skip} and you'd sit at <b>{fmtPct(pct(attended, held + skip))}</b>. One more and you'd fall to{" "}
                            <b>{fmtPct(pct(attended, held + skip + 1))}</b>.
                          </>
                        ) : (
                          <>You're exactly on the line — missing the next class drops you to {fmtPct(pct(attended, held + 1))}.</>
                        )}
                      </p>
                    </>
                  )}
                </motion.div>
              </AnimatePresence>
              <div className="mt-4" style={{ gridArea: "2 / 1" }}>
                <MarginBar value={current} target={target} color={STANDING_META[st].hex} />
              </div>
            </div>
          </div>
        </Card>

        {/* Semester end */}
        <Card>
          <CardHeader
            icon={CalendarCheck}
            title="By the end of the semester"
            subtitle={`${remaining} classes left · last class ${fmtDate(SEMESTER.end, { day: "numeric", month: "short" })} (${daysLeft} days)`}
          />
          <div className="grid grid-cols-2 gap-4 p-5 sm:p-6">
            <AnimatePresence mode="wait" initial={false}>
              {outlook.possible ? (
                <motion.div key="ok" className="col-span-2 grid grid-cols-2 gap-4" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.2 }}>
                  <BigNumber value={outlook.needFromRemaining} tone="ink" label={`of ${remaining} remaining you must attend`} />
                  <BigNumber value={outlook.canMiss} tone={outlook.canMiss < 3 ? "amber" : "emerald"} label={`of ${remaining} remaining you can still miss`} />
                </motion.div>
              ) : (
                <motion.div
                  key="no"
                  initial={{ opacity: 0, x: 0 }}
                  animate={{ opacity: 1, x: [0, -8, 8, -5, 5, 0] }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className="col-span-2 flex gap-3 rounded-xl bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300"
                >
                  <TriangleExclamationPoint size={18} className="mt-0.5 shrink-0" />
                  <p>
                    Even if you attend all <b>{remaining}</b> remaining classes you'd finish at <b>{fmtPct(outlook.bestPossible)}</b>. You can't reach{" "}
                    {target}% on attendance alone — talk to your mentor about medical/OD condonation.
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
            <div className="col-span-2 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-line bg-surface-2 p-3.5">
                <p className="text-xs font-medium text-muted">If you attend everything</p>
                <AnimatedNumber value={outlook.bestPossible} decimals={1} suffix="%" duration={0.6} className="mt-1 block text-lg font-bold text-ink" />
              </div>
              <div className="rounded-xl border border-line bg-surface-2 p-3.5">
                <p className="text-xs font-medium text-muted">At your current pace</p>
                <AnimatedNumber
                  value={outlook.projectedAtCurrentRate}
                  decimals={1}
                  suffix="%"
                  duration={0.6}
                  className={cx(
                    "mt-1 block text-lg font-bold",
                    outlook.projectedAtCurrentRate >= target ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400",
                  )}
                />
              </div>
            </div>
          </div>
        </Card>
      </RevealGroup>

      {/* Interactive class-by-class plan */}
      <RevealGroup className="mt-5">
        <Card>
          <CardHeader
            icon={Sparkles}
            title="Plan your remaining classes"
            subtitle="Tap any class to mark it as a skip — your end-of-semester % updates live. Or let “Safe bunks” plan it for you."
          />
          <ClassPlanner key={`${choice}-${target}`} choice={choice} target={target} attended={attended} held={held} />
        </Card>
      </RevealGroup>

      {/* Table */}
      <RevealGroup className="mt-5">
        <Card className="overflow-hidden">
          <CardHeader icon={Table2} title="Margin for every subject" subtitle={`Target ${target}% · each subject is counted separately · tap a row to plan it`} />
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-y border-line bg-surface-2 text-left text-xs font-semibold text-muted">
                  <th className="px-5 py-2.5">Subject</th>
                  <th className="px-3 py-2.5">Attended</th>
                  <th className="px-3 py-2.5">%</th>
                  <th className="px-3 py-2.5">Right now</th>
                  <th className="px-3 py-2.5 text-center">Left</th>
                  <th className="px-3 py-2.5 text-center">Must attend</th>
                  <th className="px-3 py-2.5 text-center">Can miss</th>
                  <th className="px-5 py-2.5 text-right">Best possible</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map(({ s, st: rs, skip: rskip, need: rneed, out }, i) => (
                  <motion.tr
                    key={s.subject.id}
                    variants={rowVariants}
                    custom={i}
                    onClick={() => {
                      select(s.subject.id);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className={cx("cursor-pointer transition-colors hover:bg-surface-2", choice === s.subject.id && "bg-primary-soft")}
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2.5">
                        <SubjectChip name={s.subject.short} color={s.subject.color} />
                        <span className="hidden font-medium text-ink xl:inline">{s.subject.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-muted tabular">
                      {s.attended}/{s.held}
                    </td>
                    <td className="px-3 py-3">
                      <span className={cx("font-bold tabular transition-colors", STANDING_META[rs].text)}>{s.percent.toFixed(1)}%</span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {rneed > 0 ? (
                        <span className="font-semibold text-rose-600 dark:text-rose-400">
                          Attend <RollingNumber value={rneed} />
                        </span>
                      ) : (
                        <span className={cx("font-semibold", rskip < 3 ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400")}>
                          Skip <RollingNumber value={rskip} />
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-center text-muted tabular">{out.remaining}</td>
                    <td className="px-3 py-3 text-center font-semibold text-ink">{out.possible ? <RollingNumber value={out.needFromRemaining} /> : "—"}</td>
                    <td className="px-3 py-3 text-center">
                      {out.possible ? (
                        <span className={cx("font-semibold", out.canMiss < 3 ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400")}>
                          <RollingNumber value={out.canMiss} />
                        </span>
                      ) : (
                        <span className="font-semibold text-rose-600 dark:text-rose-400">Not reachable</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right text-muted tabular">{fmtPct(out.bestPossible)}</td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </RevealGroup>

      {/* Formula */}
      <RevealGroup className="mt-5">
        <Card>
          <CardHeader icon={Sigma} title="How it's calculated" subtitle="a = attended, t = held so far, T = target %, R = classes remaining" />
          <div className="grid gap-3 p-5 text-sm sm:grid-cols-3">
            {[
              { h: "Can skip now", f: "⌊(100a − T·t) / T⌋", d: "largest k with a / (t + k) ≥ T%" },
              { h: "Must attend now", f: "⌈(T·t − 100a) / (100 − T)⌉", d: "smallest x with (a + x) / (t + x) ≥ T%" },
              { h: "Must attend of remaining", f: "⌈T·(t + R) / 100⌉ − a", d: "so the final % is ≥ T when the semester ends" },
            ].map((x) => (
              <motion.div
                key={x.h}
                whileHover={{ y: -3, rotate: -0.5 }}
                transition={{ type: "spring", stiffness: 400, damping: 20 }}
                className="rounded-xl border border-line bg-surface-2 p-4"
              >
                <p className="text-xs font-semibold text-muted">{x.h}</p>
                <p className="mt-1.5 font-mono text-[15px] font-semibold text-ink">{x.f}</p>
                <p className="mt-1.5 text-xs text-muted">{x.d}</p>
              </motion.div>
            ))}
          </div>
          <p className="flex items-center gap-2 px-5 pb-5 text-xs text-muted">
            <Info size={14} /> On-duty (OD) classes count as attended. Cancelled classes don't count at all.
          </p>
        </Card>
      </RevealGroup>
    </div>
  );
}
