import { useEffect, useId, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Calculator as CalcIcon, CircleCheck, Eraser, Import, ListPlus, Minus, NotebookPen, Plus, Trash, TriangleExclamationPoint, X } from "lucide-react";
import { SELF_SUMMARY } from "../data/source";
import { STANDING_META, canSkip, fmtPct, mustAttend, pct, semesterOutlook, standing } from "../lib/attendance";
import { useToast } from "../lib/toast";
import { AnimatedNumber, EASE_OUT, RevealGroup, RollingNumber } from "../components/motion";
import { Card, CardHeader, MarginBar, PageHeader, Ring, Segmented, Slider, StandingBadge, cx } from "../components/ui";

/**
 * Manual attendance calculator: the student types their own numbers (from
 * the college portal, a register, anywhere) — nothing here depends on Hazri's
 * data. Entries are kept in this browser only.
 */

interface Row {
  id: string;
  name: string;
  attended: number;
  held: number;
  remaining: number;
  color: string;
}

interface Saved {
  target: number;
  quick: { attended: number; held: number; remaining: number };
  rows: Row[];
}

const KEY = "hazri-manual-calculator";
const COLORS = ["#6366f1", "#0ea5e9", "#a855f7", "#f59e0b", "#10b981", "#ec4899", "#06b6d4", "#8b5cf6", "#f43f5e", "#84cc16"];
const DEFAULTS: Saved = { target: 75, quick: { attended: 30, held: 42, remaining: 20 }, rows: [] };

function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const v = JSON.parse(raw) as Partial<Saved>;
    return {
      target: typeof v.target === "number" ? v.target : DEFAULTS.target,
      quick: { ...DEFAULTS.quick, ...v.quick },
      rows: Array.isArray(v.rows) ? v.rows : [],
    };
  } catch {
    return DEFAULTS;
  }
}

const toInt = (v: string) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : 0;
};

function NumberField({
  label,
  value,
  onChange,
  hint,
  invalid,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  hint?: string;
  invalid?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs font-semibold text-muted">
        {label}
      </label>
      <div
        className={cx(
          "flex items-center rounded-xl border bg-surface-2 transition-colors focus-within:border-primary",
          invalid ? "border-rose-500/60" : "border-line",
        )}
      >
        <motion.button
          type="button"
          whileTap={{ scale: 0.85 }}
          onClick={() => onChange(Math.max(0, value - 1))}
          className="grid size-10 shrink-0 place-items-center text-muted hover:text-ink"
          aria-label={`Decrease ${label}`}
        >
          <Minus size={15} />
        </motion.button>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={0}
          value={value}
          onChange={(e) => onChange(toInt(e.target.value))}
          onFocus={(e) => e.target.select()}
          className="w-full min-w-0 bg-transparent text-center text-lg font-bold text-ink tabular outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <motion.button
          type="button"
          whileTap={{ scale: 0.85 }}
          onClick={() => onChange(value + 1)}
          className="grid size-10 shrink-0 place-items-center text-muted hover:text-ink"
          aria-label={`Increase ${label}`}
        >
          <Plus size={15} />
        </motion.button>
      </div>
      {hint && <p className="mt-1 text-[11px] text-muted">{hint}</p>}
    </div>
  );
}

function Verdict({ attended, held, target }: { attended: number; held: number; target: number }) {
  const need = mustAttend(attended, held, target);
  const skip = canSkip(attended, held, target);
  return (
    <div className="grid">
      <AnimatePresence initial={false}>
        <motion.div
          key={need > 0 ? "need" : skip === 0 ? "edge" : "skip"}
          style={{ gridArea: "1 / 1" }}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.2 }}
        >
          {need > 0 ? (
            <p className="text-sm text-muted">
              Attend the next <RollingNumber value={need} className="text-2xl font-extrabold text-rose-600 dark:text-rose-400" /> classes in a row to
              reach {target}%.
            </p>
          ) : skip === 0 ? (
            <p className="text-sm font-semibold text-amber-600 dark:text-amber-400">You're right on the line — don't skip the next class.</p>
          ) : (
            <p className="text-sm text-muted">
              You can skip <RollingNumber value={skip} className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400" /> classes and still
              stay at {target}%.
            </p>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

export function Calculator() {
  const toast = useToast();
  const [state, setState] = useState<Saved>(load);
  const { target, quick, rows } = state;

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* storage unavailable — the calculator still works for this visit */
    }
  }, [state]);

  const setTarget = (t: number) => setState((s) => ({ ...s, target: t }));
  const setQuick = (patch: Partial<Saved["quick"]>) => setState((s) => ({ ...s, quick: { ...s.quick, ...patch } }));
  const setRows = (fn: (rows: Row[]) => Row[]) => setState((s) => ({ ...s, rows: fn(s.rows) }));
  const updateRow = (id: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  /** Log one class from the latest saved numbers (safe for rapid taps). */
  const logClass = (id: string, present: boolean) =>
    setRows((rs) =>
      rs.map((r) =>
        r.id === id
          ? { ...r, attended: r.attended + (present ? 1 : 0), held: r.held + 1, remaining: Math.max(0, r.remaining - 1) }
          : r,
      ),
    );

  const addRow = () =>
    setRows((rs) => [
      ...rs,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: `Subject ${rs.length + 1}`, attended: 0, held: 0, remaining: 0, color: COLORS[rs.length % COLORS.length] },
    ]);

  const importHazri = () => {
    setRows(() =>
      SELF_SUMMARY.map((s, i) => ({
        id: `hz-${s.subject.id}-${Date.now()}-${i}`,
        name: s.subject.name,
        attended: s.attended,
        held: s.held,
        remaining: s.remaining,
        color: s.subject.color,
      })),
    );
    toast(`Imported ${SELF_SUMMARY.length} subjects — edit any number`);
  };

  // quick calculator
  const qInvalid = quick.attended > quick.held;
  const qPct = pct(Math.min(quick.attended, quick.held), quick.held);
  const qStanding = standing(Math.min(quick.attended, quick.held), quick.held, target);
  const qOut = semesterOutlook(Math.min(quick.attended, quick.held), quick.held, quick.remaining, target);

  // tracker totals
  const valid = rows.filter((r) => r.attended <= r.held && r.held > 0);
  const totA = valid.reduce((a, r) => a + r.attended, 0);
  const totH = valid.reduce((a, r) => a + r.held, 0);
  const shortRows = valid.filter((r) => standing(r.attended, r.held, target) === "short");

  return (
    <div>
      <PageHeader title="Attendance calculator" description="Type in your own numbers — from the college portal, your register, anywhere — and see your margin instantly. Saved in this browser only.">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-muted">Target</span>
          <Segmented<number>
            value={[65, 70, 75, 80, 85].includes(target) ? target : -1}
            onChange={setTarget}
            options={[65, 70, 75, 80, 85].map((t) => ({ value: t, label: `${t}%` }))}
          />
        </div>
      </PageHeader>

      {/* Quick calculator */}
      <RevealGroup>
        <Card>
          <CardHeader icon={CalcIcon} title="Quick calculator" subtitle="One subject (or your overall numbers)" />
          <div className="grid grid-cols-1 gap-6 p-5 sm:p-6 lg:grid-cols-[1fr_auto_1.1fr]">
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <NumberField label="Classes attended" value={quick.attended} onChange={(v) => setQuick({ attended: v })} invalid={qInvalid} />
                <NumberField label="Classes held so far" value={quick.held} onChange={(v) => setQuick({ held: v })} invalid={qInvalid} />
              </div>
              <NumberField
                label="Classes left this semester (optional)"
                value={quick.remaining}
                onChange={(v) => setQuick({ remaining: v })}
                hint="Count the lectures still on the timetable until the last teaching day."
              />
              <div>
                <div className="mb-2 flex items-center justify-between text-xs font-semibold text-muted">
                  <span>Custom target</span>
                  <span className="text-sm font-bold text-primary">
                    <RollingNumber value={target} />%
                  </span>
                </div>
                <Slider label="Target percentage" value={target} min={50} max={95} onChange={setTarget} />
              </div>
              <AnimatePresence>
                {qInvalid && (
                  <motion.p
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="flex items-center gap-2 overflow-hidden rounded-xl bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400"
                  >
                    <TriangleExclamationPoint size={14} /> Attended can't be more than classes held.
                  </motion.p>
                )}
              </AnimatePresence>
            </div>

            <div className="flex justify-center lg:px-2">
              <Ring value={qPct} size={170} stroke={14} color={STANDING_META[qStanding].hex} marker={target}>
                <div>
                  <AnimatedNumber value={qPct} decimals={2} suffix="%" duration={0.5} className="block text-[30px] leading-none font-extrabold text-ink" />
                  <p className="mt-1 text-xs font-semibold text-muted tabular">
                    {Math.min(quick.attended, quick.held)}/{quick.held}
                  </p>
                </div>
              </Ring>
            </div>

            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <StandingBadge standing={qStanding} />
                <span className="text-xs text-muted">at a {target}% target</span>
              </div>
              {quick.held === 0 ? (
                <p className="text-sm text-muted">Enter how many classes have been held to get started.</p>
              ) : (
                <Verdict attended={Math.min(quick.attended, quick.held)} held={quick.held} target={target} />
              )}
              <div className="grid grid-cols-2 gap-2 text-center">
                {[1, 3, 5].map((n) => (
                  <div key={n} className="contents">
                    <div className="rounded-xl bg-emerald-500/10 px-2 py-2">
                      <p className="text-[11px] text-emerald-700 dark:text-emerald-300">Attend next {n}</p>
                      <p className="text-sm font-bold text-emerald-700 tabular dark:text-emerald-300">
                        {fmtPct(pct(Math.min(quick.attended, quick.held) + n, quick.held + n))}
                      </p>
                    </div>
                    <div className="rounded-xl bg-rose-500/10 px-2 py-2">
                      <p className="text-[11px] text-rose-700 dark:text-rose-300">Skip next {n}</p>
                      <p className="text-sm font-bold text-rose-700 tabular dark:text-rose-300">
                        {fmtPct(pct(Math.min(quick.attended, quick.held), quick.held + n))}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              <AnimatePresence initial={false}>
                {quick.remaining > 0 && quick.held > 0 && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.25, ease: EASE_OUT }}
                    className="overflow-hidden"
                  >
                    <div className={cx("rounded-xl p-3 text-[13px]", qOut.possible ? "bg-primary-soft text-ink" : "bg-rose-500/10 text-rose-700 dark:text-rose-300")}>
                      {qOut.possible ? (
                        <>
                          By semester end: attend at least <b>{qOut.needFromRemaining}</b> of the {quick.remaining} classes left — you can still miss{" "}
                          <b>{qOut.canMiss}</b>. Attend all of them and you finish at <b>{fmtPct(qOut.bestPossible)}</b>.
                        </>
                      ) : (
                        <>
                          Even attending all {quick.remaining} remaining classes ends at <b>{fmtPct(qOut.bestPossible)}</b> — below {target}%. Talk to your
                          mentor about condonation.
                        </>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </Card>
      </RevealGroup>

      {/* Manual subject tracker */}
      <RevealGroup className="mt-5">
        <Card className="overflow-hidden">
          <CardHeader
            icon={NotebookPen}
            title="My subjects"
            subtitle="Add each subject and keep it updated after every class with + Present / + Absent."
            action={
              <div className="flex flex-wrap gap-2">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={addRow}
                  className="shimmer inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-500 to-purple-500 px-3 py-1.5 text-xs font-bold text-white shadow-md shadow-indigo-500/25"
                >
                  <ListPlus size={14} /> Add subject
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={importHazri}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-surface-2"
                >
                  <Import size={14} /> Import from Hazri
                </motion.button>
                {rows.length > 0 && (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    onClick={() => {
                      if (window.confirm("Remove all subjects from this calculator?")) setRows(() => []);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-muted transition-colors hover:bg-surface-2 hover:text-rose-500"
                  >
                    <Eraser size={14} /> Clear
                  </motion.button>
                )}
              </div>
            }
          />

          {/* totals */}
          <AnimatePresence initial={false}>
            {valid.length > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="mx-5 mt-4 grid grid-cols-3 gap-3 rounded-2xl border border-line bg-surface-2 p-4 text-center">
                  <div>
                    <p className="text-[11px] text-muted">Overall</p>
                    <AnimatedNumber value={pct(totA, totH)} decimals={1} suffix="%" duration={0.5} className="text-xl font-extrabold text-ink" />
                  </div>
                  <div>
                    <p className="text-[11px] text-muted">Attended</p>
                    <p className="text-xl font-extrabold text-ink tabular">
                      {totA}/{totH}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted">Below {target}%</p>
                    <p className={cx("text-xl font-extrabold", shortRows.length ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400")}>
                      <RollingNumber value={shortRows.length} />
                    </p>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="space-y-3 p-5">
            {rows.length === 0 && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="rounded-2xl border border-dashed border-line p-8 text-center">
                <NotebookPen className="mx-auto text-muted" size={26} />
                <p className="mt-2 text-sm font-semibold text-ink">No subjects yet</p>
                <p className="mt-1 text-xs text-muted">Add your subjects one by one, or import Hazri's numbers and edit them.</p>
              </motion.div>
            )}
            <AnimatePresence initial={false}>
              {rows.map((r) => {
                const bad = r.attended > r.held;
                const st = standing(Math.min(r.attended, r.held), r.held, target);
                const p = pct(Math.min(r.attended, r.held), r.held);
                const need = mustAttend(Math.min(r.attended, r.held), r.held, target);
                const skip = canSkip(Math.min(r.attended, r.held), r.held, target);
                const out = semesterOutlook(Math.min(r.attended, r.held), r.held, r.remaining, target);
                return (
                  <motion.div
                    key={r.id}
                    layout
                    initial={{ opacity: 0, y: -10, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                    className="rounded-2xl border border-line bg-surface p-4"
                    style={{ borderLeft: `4px solid ${r.color}` }}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        value={r.name}
                        onChange={(e) => updateRow(r.id, { name: e.target.value.slice(0, 40) })}
                        aria-label="Subject name"
                        className="min-w-0 flex-1 rounded-lg bg-transparent px-1 py-0.5 text-[15px] font-bold text-ink outline-none focus:bg-surface-2"
                      />
                      {r.held > 0 && !bad && <StandingBadge standing={st} />}
                      <span className={cx("text-lg font-extrabold tabular", r.held && !bad ? STANDING_META[st].text : "text-muted")}>
                        {r.held && !bad ? `${p.toFixed(1)}%` : "—"}
                      </span>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.85 }}
                        onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}
                        className="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-rose-500/10 hover:text-rose-500"
                        aria-label={`Remove ${r.name}`}
                      >
                        <Trash size={15} />
                      </motion.button>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-[1fr_1fr_1fr_auto]">
                      <NumberField label="Attended" value={r.attended} onChange={(v) => updateRow(r.id, { attended: v })} invalid={bad} />
                      <NumberField label="Held" value={r.held} onChange={(v) => updateRow(r.id, { held: v })} invalid={bad} />
                      <NumberField label="Left (optional)" value={r.remaining} onChange={(v) => updateRow(r.id, { remaining: v })} />
                      <div className="flex items-end gap-2">
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.92 }}
                          onClick={() => logClass(r.id, true)}
                          className="inline-flex h-10 items-center gap-1 rounded-xl bg-emerald-500/10 px-3 text-xs font-bold text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
                        >
                          <CircleCheck size={14} /> Present
                        </motion.button>
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.92 }}
                          onClick={() => logClass(r.id, false)}
                          className="inline-flex h-10 items-center gap-1 rounded-xl bg-rose-500/10 px-3 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-500/20 dark:text-rose-300"
                        >
                          <X size={14} /> Absent
                        </motion.button>
                      </div>
                    </div>

                    {bad ? (
                      <p className="mt-3 text-xs font-semibold text-rose-600 dark:text-rose-400">Attended can't be more than held.</p>
                    ) : r.held > 0 ? (
                      <div className="mt-3 space-y-2">
                        <MarginBar value={p} target={target} color={STANDING_META[st].hex} />
                        <p className="text-xs text-muted">
                          {need > 0 ? (
                            <span className="font-semibold text-rose-600 dark:text-rose-400">Attend next {need} in a row to reach {target}%</span>
                          ) : (
                            <span className={cx("font-semibold", skip < 3 ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400")}>
                              Can skip {skip}
                            </span>
                          )}
                          {r.remaining > 0 &&
                            (out.possible ? (
                              <> · by semester end attend {out.needFromRemaining} of {r.remaining}, can miss {out.canMiss}</>
                            ) : (
                              <> · can't reach {target}% even attending all {r.remaining} left (max {fmtPct(out.bestPossible)})</>
                            ))}
                        </p>
                      </div>
                    ) : (
                      <p className="mt-3 text-xs text-muted">Enter classes held to see your margin.</p>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        </Card>
      </RevealGroup>
    </div>
  );
}
