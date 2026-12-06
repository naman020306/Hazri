import { useEffect, useMemo, useState } from "react";
import { Award, Import, Plus, Target, Trash2, TrendingUp } from "lucide-react";
import { PAST_SEMESTERS, SUBJECTS } from "../data/source";
import { useToast } from "../lib/toast";
import { RevealGroup } from "../components/motion";
import { Card, CardHeader, PageHeader, cx } from "../components/ui";

/**
 * GPA calculator: SGPA from each subject's credits and grade, CGPA with the
 * semesters before it, and the SGPA needed for a target CGPA.
 *   SGPA = Σ(credits × grade point) / Σ credits
 *   CGPA = (old CGPA × old credits + SGPA × this sem's credits) / all credits
 * Saved on this device only.
 */

/**
 * SRM's grade table, as on the student portal (Grade Details): 10-point scale for
 * passing grades; fail grades (F, Ab, I, W) count with 0 points; "*" (withheld)
 * has no result yet, so it is left out of the GPA until it is declared.
 */
export const GRADE_POINTS: { grade: string; point: number; min: number; max: number; result: "Pass" | "Fail" | "Incomplete" | "Withheld"; counts: boolean; label: string }[] = [
  { grade: "O", point: 10, min: 91, max: 100, result: "Pass", counts: true, label: "Outstanding" },
  { grade: "A+", point: 9, min: 81, max: 90, result: "Pass", counts: true, label: "Excellent" },
  { grade: "A", point: 8, min: 71, max: 80, result: "Pass", counts: true, label: "Very good" },
  { grade: "B+", point: 7, min: 61, max: 70, result: "Pass", counts: true, label: "Good" },
  { grade: "B", point: 6, min: 56, max: 60, result: "Pass", counts: true, label: "Above average" },
  { grade: "C", point: 5, min: 50, max: 55, result: "Pass", counts: true, label: "Average" },
  { grade: "F", point: 0, min: 0, max: 49, result: "Fail", counts: true, label: "Fail" },
  { grade: "Ab", point: 0, min: 0, max: 100, result: "Incomplete", counts: true, label: "Absent" },
  { grade: "I", point: 0, min: 0, max: 100, result: "Fail", counts: true, label: "Incomplete" },
  { grade: "W", point: 0, min: 0, max: 100, result: "Fail", counts: true, label: "Withdrawn" },
  { grade: "*", point: 0, min: 0, max: 100, result: "Withheld", counts: false, label: "Result withheld" },
];
const BY_GRADE = new Map(GRADE_POINTS.map((g) => [g.grade, g]));


interface Row {
  id: string;
  name: string;
  credits: number;
  grade: string;
}
interface Saved {
  rows: Row[];
  prevCgpa: string;
  prevCredits: string;
  target: string;
}

const KEY = "hazri-gpa-calculator";
const uid = () => Math.random().toString(36).slice(2, 9);
const blank = (): Row => ({ id: uid(), name: "", credits: 3, grade: "A" });

function load(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "") as Partial<Saved>;
    if (Array.isArray(v.rows)) return { rows: v.rows, prevCgpa: v.prevCgpa ?? "", prevCredits: v.prevCredits ?? "", target: v.target ?? "" };
  } catch {
    // nothing saved yet
  }
  return { rows: [blank(), blank(), blank()], prevCgpa: "", prevCredits: "", target: "" };
}

const fix2 = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : "—");

/** SGPA of the rows that have credits. */
export function sgpaOf(rows: { credits: number; grade: string }[]): { sgpa: number; credits: number; points: number } {
  let credits = 0;
  let points = 0;
  for (const r of rows) {
    const c = Number(r.credits);
    const g = BY_GRADE.get(r.grade);
    if (!(c > 0) || !g?.counts) continue; // withheld results wait until declared
    credits += c;
    points += c * g.point;
  }
  return { sgpa: credits ? points / credits : NaN, credits, points };
}

export function Gpa() {
  const toast = useToast();
  const [s, setS] = useState<Saved>(load);
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(s));
  }, [s]);

  const setRow = (id: string, patch: Partial<Row>) => setS((v) => ({ ...v, rows: v.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const { sgpa, credits, points } = useMemo(() => sgpaOf(s.rows), [s.rows]);

  // Past semesters from the student's profile, if any: a starting point for CGPA.
  const pastCredits = PAST_SEMESTERS.reduce((a, p) => a + p.credits, 0);
  const pastCgpa = pastCredits ? PAST_SEMESTERS.reduce((a, p) => a + p.sgpa * p.credits, 0) / pastCredits : null;

  const prevC = Number(s.prevCredits);
  const prevG = Number(s.prevCgpa);
  const hasPrev = s.prevCgpa !== "" && s.prevCredits !== "" && prevC > 0 && prevG >= 0 && prevG <= 10;
  const cgpa = hasPrev && credits ? (prevG * prevC + points) / (prevC + credits) : NaN;
  const target = Number(s.target);
  const needed = hasPrev && credits && s.target !== "" ? (target * (prevC + credits) - prevG * prevC) / credits : NaN;

  const useMine = () => {
    if (!SUBJECTS.length) return toast("Add your subjects in My Subjects first");
    setS((v) => ({ ...v, rows: SUBJECTS.map((x) => ({ id: uid(), name: x.name, credits: x.credits || 3, grade: "A" })) }));
    toast(`Added your ${SUBJECTS.length} subjects: now pick each grade`);
  };

  const input = "w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm text-ink outline-none focus:border-primary";

  return (
    <div>
      <PageHeader title="GPA calculator" description="Pick each subject's grade and credits to get your SGPA, then your CGPA with earlier semesters. Saved on this device." />
      <RevealGroup className="space-y-5">
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Card>
            <CardHeader
              icon={Award}
              title="This semester"
              subtitle={`${s.rows.length} subjects · ${credits} credits`}
              action={
                <button type="button" onClick={useMine} className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-[12.5px] font-bold text-ink hover:bg-surface-2">
                  <Import size={14} /> Use my subjects
                </button>
              }
            />
            <div className="space-y-2 p-5">
              <div className="hidden grid-cols-[minmax(0,1fr)_88px_104px_36px] gap-2 px-1 text-[11.5px] font-semibold text-muted sm:grid">
                <span>Subject</span>
                <span>Credits</span>
                <span>Grade</span>
                <span />
              </div>
              {s.rows.map((r, i) => (
                <div
                  key={r.id}
                  className="grid grid-cols-[84px_minmax(0,1fr)_36px] items-center gap-2 border-b border-line pb-3 last:border-0 sm:grid-cols-[minmax(0,1fr)_88px_104px_36px] sm:border-0 sm:pb-0"
                >
                  {/* Phones: the name gets its own line; credits, grade and delete go under it. */}
                  <input className={cx(input, "col-span-3 sm:col-span-1")} value={r.name} placeholder={`Subject ${i + 1}`} aria-label={`Subject ${i + 1} name`} onChange={(e) => setRow(r.id, { name: e.target.value })} />
                  <input
                    className={cx(input, "text-center tabular")}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={10}
                    step={0.5}
                    value={r.credits}
                    aria-label={`Subject ${i + 1} credits`}
                    onChange={(e) => setRow(r.id, { credits: Math.max(0, Math.min(10, Number(e.target.value) || 0)) })}
                  />
                  <select className={input} value={r.grade} aria-label={`Subject ${i + 1} grade`} onChange={(e) => setRow(r.id, { grade: e.target.value })}>
                    {GRADE_POINTS.map((g) => (
                      <option key={g.grade} value={g.grade}>
                        {g.counts ? `${g.grade} (${g.point})` : `${g.grade} withheld`}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="grid size-9 place-items-center rounded-xl text-muted hover:bg-rose-500/10 hover:text-rose-500"
                    aria-label={`Remove subject ${i + 1}`}
                    onClick={() => setS((v) => ({ ...v, rows: v.rows.filter((x) => x.id !== r.id) }))}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setS((v) => ({ ...v, rows: [...v.rows, blank()] }))}
                className="mt-1 inline-flex items-center gap-1.5 rounded-xl border border-dashed border-line px-3 py-2 text-[13px] font-semibold text-primary hover:bg-primary-soft"
              >
                <Plus size={15} /> Add subject
              </button>
            </div>
          </Card>

          <div className="space-y-5">
            <Card className="p-5">
              <p className="text-[12.5px] font-semibold text-muted">Your SGPA</p>
              <p className="mt-1 text-5xl font-extrabold tracking-tight text-ink tabular" aria-live="polite">
                {fix2(sgpa)}
              </p>
              <p className="mt-2 text-[12.5px] text-muted">
                {credits ? `${points.toFixed(1)} grade points over ${credits} credits` : "Give each subject its credits to see your SGPA"}
              </p>
            </Card>

            <Card>
              <CardHeader icon={TrendingUp} title="CGPA" subtitle="Add the semesters before this one" />
              <div className="space-y-3 p-5">
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[12px] font-semibold text-muted">CGPA so far</span>
                    <input className={input} type="number" inputMode="decimal" min={0} max={10} step={0.01} placeholder="8.20" value={s.prevCgpa} onChange={(e) => setS({ ...s, prevCgpa: e.target.value })} />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[12px] font-semibold text-muted">Credits so far</span>
                    <input className={input} type="number" inputMode="decimal" min={0} step={0.5} placeholder="88" value={s.prevCredits} onChange={(e) => setS({ ...s, prevCredits: e.target.value })} />
                  </label>
                </div>
                {pastCgpa !== null && (
                  <button
                    type="button"
                    className="text-[12.5px] font-semibold text-primary"
                    onClick={() => setS({ ...s, prevCgpa: pastCgpa.toFixed(2), prevCredits: String(pastCredits) })}
                  >
                    Use my earlier semesters ({pastCgpa.toFixed(2)} over {pastCredits} credits)
                  </button>
                )}
                <div className="rounded-xl bg-surface-2 p-3">
                  <p className="text-[12px] text-muted">New CGPA</p>
                  <p className="text-2xl font-bold text-ink tabular">{hasPrev && credits ? fix2(cgpa) : "—"}</p>
                </div>
                <div className="border-t border-line pt-3">
                  <label className="block">
                    <span className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-muted">
                      <Target size={13} /> Target CGPA
                    </span>
                    <input className={input} type="number" inputMode="decimal" min={0} max={10} step={0.1} placeholder="8.5" value={s.target} onChange={(e) => setS({ ...s, target: e.target.value })} />
                  </label>
                  {Number.isFinite(needed) && (
                    <p className={cx("mt-2 text-[13px] font-semibold", needed > 10 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400")}>
                      {needed > 10
                        ? `Not reachable this semester (needs ${needed.toFixed(2)} SGPA)`
                        : needed <= 0
                          ? "Already there, whatever this semester's grades"
                          : `You need an SGPA of ${needed.toFixed(2)} this semester`}
                    </p>
                  )}
                </div>
              </div>
            </Card>

            <Card className="p-5">
              <p className="mb-2 text-[12.5px] font-semibold text-muted">SRM grade details</p>
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="text-left text-[11.5px] text-muted">
                    <th className="pb-1.5 font-semibold">Grade</th>
                    <th className="pb-1.5 font-semibold">Marks %</th>
                    <th className="pb-1.5 font-semibold">Points</th>
                    <th className="pb-1.5 font-semibold">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {GRADE_POINTS.map((g) => (
                    <tr key={g.grade} className="border-t border-line">
                      <td className="py-1.5 font-bold text-ink">{g.grade}</td>
                      <td className="py-1.5 text-muted tabular">{g.result === "Pass" || g.grade === "F" ? `${g.min}–${g.max}` : "—"}</td>
                      <td className="py-1.5 text-ink tabular">{g.counts ? g.point : "not counted"}</td>
                      <td
                        className={cx(
                          "py-1.5 font-semibold",
                          g.result === "Pass" ? "text-emerald-600 dark:text-emerald-400" : g.result === "Withheld" ? "text-amber-600 dark:text-amber-400" : "text-rose-600 dark:text-rose-400",
                        )}
                      >
                        {g.result}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[11.5px] text-muted">F, Ab, I and W count as 0 points. A withheld (*) result is left out until it is declared.</p>
            </Card>
          </div>
        </div>
      </RevealGroup>
    </div>
  );
}
