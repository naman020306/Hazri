import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { GraduationCap, BookOpen, CalendarCheck, CalendarDays, Camera, ChevronLeft, ChevronRight, LoaderCircle, Plus, Save, Trash2, Wand2 } from "lucide-react";
import { refreshData } from "../data/source";
import { mine, myScores, type MyDay, type MySubject } from "../data/api";
import { addDays, fmtTime, iso } from "../lib/dates";
import { useToast } from "../lib/toast";
import { RevealGroup } from "../components/motion";
import { Card, CardHeader, PageHeader, SubjectChip, cx } from "../components/ui";

type Period = { no: number; start: string; end: string };
type Slot = { weekday: number; period: number; subject: string };

const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const input = "w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-primary";
const btn = "inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold transition disabled:opacity-50";
const primaryBtn = cx(btn, "bg-primary text-white shadow-md shadow-indigo-500/20 hover:brightness-110");
const ghostBtn = cx(btn, "border border-line bg-surface text-ink hover:bg-surface-2");

const MARKS: { v: "P" | "A" | "OD" | "C"; label: string; on: string }[] = [
  { v: "P", label: "Present", on: "bg-emerald-500 text-white border-emerald-500" },
  { v: "A", label: "Absent", on: "bg-rose-500 text-white border-rose-500" },
  { v: "OD", label: "OD", on: "bg-sky-500 text-white border-sky-500" },
  { v: "C", label: "No class", on: "bg-slate-500 text-white border-slate-500" },
];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[12px] font-semibold text-muted">{label}</span>
      {children}
    </label>
  );
}

/**
 * Turn OCR text of a timetable into slots: a line that starts with a day
 * (Mon…Sat or "Day 1"…"Day 6") lists that day's hours left to right. Each
 * token is matched to a subject by short name, code or the start of its name;
 * "-", "free", "break" or "lunch" mark an empty hour.
 */
export function parseTimetable(text: string, subjects: MySubject[], periodCount: number): Slot[] {
  const dayRe = /^\s*(mon|tue|wed|thu|fri|sat|day\s*([1-6]))[a-z]*\.?\s*[:|-]?\s*/i;
  const dayOf = (m: RegExpMatchArray) => (m[2] ? Number(m[2]) : ["mon", "tue", "wed", "thu", "fri", "sat"].indexOf(m[1].slice(0, 3).toLowerCase()) + 1);
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const find = (tok: string) => {
    const t = norm(tok);
    if (t.length < 2) return undefined;
    return (
      subjects.find((s) => norm(s.short) === t) ??
      subjects.find((s) => s.code && norm(s.code) === t) ??
      subjects.find((s) => t.length >= 4 && norm(s.name).startsWith(t))
    );
  };
  const out: Slot[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(dayRe);
    if (!m) continue;
    const weekday = dayOf(m);
    let period = 0;
    for (const tok of line.slice(m[0].length).split(/[\s|,;]+/).filter(Boolean)) {
      if (period >= periodCount) break;
      if (/^(-+|—|free|break|lunch|x)$/i.test(tok)) {
        period++;
        continue;
      }
      const s = find(tok);
      if (s) out.push({ weekday, period: ++period, subject: s.id });
    }
  }
  return out;
}

export function MySubjects() {
  const toast = useToast();
  const [subjects, setSubjects] = useState<MySubject[] | null>(null);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const [s, t] = await Promise.all([mine.subjects(), mine.timetable()]);
    setSubjects(s);
    setPeriods(t.periods as Period[]);
    setSlots(t.slots);
  }, []);
  useEffect(() => {
    reload().catch((e) => toast(e.message));
  }, [reload, toast]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      await reload();
      void refreshData();
      toast(ok);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!subjects) return <p className="p-6 text-sm text-muted">Loading…</p>;
  return (
    <div>
      <PageHeader
        title="My subjects"
        description="Add your subjects and weekly timetable, then mark each hour. Your dashboard, 75% planner and hour-wise view use only these."
      />
      <RevealGroup className="space-y-5">
        <SubjectsCard subjects={subjects} busy={busy} act={act} />
        {subjects.length > 0 && <TimetableCard subjects={subjects} periods={periods} slots={slots} busy={busy} act={act} />}
        {subjects.length > 0 && <PhotoCard subjects={subjects} periods={periods} busy={busy} act={act} />}
        {slots.length > 0 && <MarkCard />}
        {subjects.length > 0 && <ScoresCard subjects={subjects} />}
      </RevealGroup>
    </div>
  );
}

type Act = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

function SubjectsCard({ subjects, busy, act }: { subjects: MySubject[]; busy: boolean; act: Act }) {
  const empty = { name: "", short: "", code: "", facultyName: "", heldBefore: "", attendedBefore: "", type: "theory" as "theory" | "lab" };
  const [f, setF] = useState(empty);
  return (
    <Card>
      <CardHeader icon={BookOpen} title="Subjects" subtitle={subjects.length ? `${subjects.length} subjects` : "Start by adding your subjects"} />
      {subjects.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {subjects.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <SubjectChip name={s.short} color={s.color} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{s.name}</p>
                <p className="text-[12px] text-muted">
                  {[s.code, s.type, s.facultyName, s.baseHeld ? `${s.baseAttended}/${s.baseHeld} before tracking` : ""].filter(Boolean).join(" · ")}
                </p>
              </div>
              <button
                type="button"
                className={cx(btn, "border border-rose-500/30 bg-rose-500/5 px-2.5 text-rose-600 hover:bg-rose-500/10 dark:text-rose-400")}
                disabled={busy}
                title={`Delete ${s.short}`}
                onClick={() => {
                  if (window.confirm(`Delete ${s.name}? Its timetable hours and marks go too.`)) void act(() => mine.deleteSubject(s.id), `Deleted ${s.short}`);
                }}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="grid gap-3 border-t border-line p-5 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          void act(
            () =>
              mine.addSubject({
                name: f.name,
                short: f.short || undefined,
                code: f.code,
                facultyName: f.facultyName,
                type: f.type,
                heldBefore: f.heldBefore ? Number(f.heldBefore) : 0,
                attendedBefore: f.attendedBefore ? Number(f.attendedBefore) : 0,
              }),
            `Added ${f.short || f.name}`,
          ).then(() => setF(empty));
        }}
      >
        <Field label="Subject name">
          <input className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Operating Systems" required />
        </Field>
        <Field label="Short name (shown in timetable)">
          <input className={input} value={f.short} onChange={(e) => setF({ ...f, short: e.target.value })} placeholder="OS" />
        </Field>
        <Field label="Subject code (optional)">
          <input className={input} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="21CSC202J" />
        </Field>
        <Field label="Faculty (optional)">
          <input className={input} value={f.facultyName} onChange={(e) => setF({ ...f, facultyName: e.target.value })} placeholder="Dr. Rao" />
        </Field>
        <Field label="Type">
          <select className={input} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as "theory" | "lab" })}>
            <option value="theory">Theory</option>
            <option value="lab">Lab</option>
          </select>
        </Field>
        <Field label="Classes held so far (from college portal)">
          <input className={input} value={f.heldBefore} onChange={(e) => setF({ ...f, heldBefore: e.target.value })} inputMode="numeric" placeholder="0" />
        </Field>
        <Field label="…of which you attended">
          <input className={input} value={f.attendedBefore} onChange={(e) => setF({ ...f, attendedBefore: e.target.value })} inputMode="numeric" placeholder="0" />
        </Field>
        <div className="flex items-end">
          <button type="submit" className={cx(primaryBtn, "w-full")} disabled={busy}>
            <Plus size={15} /> Add subject
          </button>
        </div>
      </form>
    </Card>
  );
}

function TimetableCard({ subjects, periods, slots, busy, act }: { subjects: MySubject[]; periods: Period[]; slots: Slot[]; busy: boolean; act: Act }) {
  const at = (d: number, p: number) => slots.find((s) => s.weekday === d && s.period === p)?.subject ?? "";
  const days = slots.some((s) => s.weekday === 6) ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
  const byId = new Map(subjects.map((s) => [s.id, s]));
  return (
    <Card>
      <CardHeader icon={CalendarDays} title="Weekly timetable" subtitle="Pick the subject for each hour. Saturday appears once you use it." />
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-y border-line text-[12px] text-muted">
              <th className="px-4 py-2 text-left font-semibold">Day</th>
              {periods.map((p) => (
                <th key={p.no} className="px-2 py-2 font-semibold">
                  H{p.no}
                  <span className="block font-normal">{fmtTime(p.start)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...days, ...(days.length === 5 ? [6] : [])].map((d) => (
              <tr key={d} className={cx("border-b border-line/60", d === 6 && days.length === 5 && "opacity-60")}>
                <td className="px-4 py-2 font-bold text-ink">{DAYS[d]}</td>
                {periods.map((p) => {
                  const sid = at(d, p.no);
                  const s = sid ? byId.get(sid) : undefined;
                  return (
                    <td key={p.no} className="px-1.5 py-1.5">
                      <select
                        aria-label={`${DAYS[d]} hour ${p.no}`}
                        disabled={busy}
                        className="w-full rounded-lg border border-line bg-surface-2 px-1.5 py-1.5 text-[12.5px] font-semibold text-ink outline-none focus:border-primary"
                        style={s ? { borderColor: s.color, boxShadow: `inset 3px 0 0 ${s.color}` } : undefined}
                        value={sid}
                        onChange={(e) => void act(() => mine.setSlot(d, p.no, e.target.value || null), "Timetable updated")}
                      >
                        <option value="">—</option>
                        {subjects.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.short}
                          </option>
                        ))}
                      </select>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="p-3" />
    </Card>
  );
}

function PhotoCard({ subjects, periods, busy, act }: { subjects: MySubject[]; periods: Period[]; busy: boolean; act: Act }) {
  const [progress, setProgress] = useState<string | null>(null);
  const [draft, setDraft] = useState<Slot[] | null>(null);
  const [rawText, setRawText] = useState("");

  const read = async (file: File) => {
    setDraft(null);
    setProgress("Loading the text reader…");
    try {
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker("eng", 1, {
        logger: (m: { status: string; progress: number }) =>
          setProgress(`${m.status.replace(/^\w/, (c) => c.toUpperCase())} ${Math.round((m.progress ?? 0) * 100)}%`),
      });
      const { data } = await worker.recognize(file);
      await worker.terminate();
      setRawText(data.text);
      const found = parseTimetable(data.text, subjects, periods.length);
      setDraft(found);
      setProgress(null);
    } catch (e) {
      setProgress(null);
      setRawText("");
      setDraft([]);
      console.error(e);
    }
  };

  const days = useMemo(() => [...new Set((draft ?? []).map((s) => s.weekday))].sort(), [draft]);
  const byId = new Map(subjects.map((s) => [s.id, s]));
  return (
    <Card>
      <CardHeader
        icon={Camera}
        title="Read timetable from a photo"
        subtitle="Take a clear, straight photo or screenshot. Each row should start with the day (Mon, Tue… or Day 1, Day 2…). Add your subjects first so they can be recognised."
      />
      <div className="space-y-4 p-5">
        <label className={cx(ghostBtn, "cursor-pointer")}>
          <Camera size={15} /> Choose photo
          <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && void read(e.target.files[0])} disabled={busy || !!progress} />
        </label>
        {progress && (
          <p className="inline-flex items-center gap-2 text-sm text-muted">
            <LoaderCircle size={15} className="animate-spin" /> {progress}
          </p>
        )}
        {draft && draft.length === 0 && (
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px] text-amber-700 dark:text-amber-300">
            Couldn't match any subjects in that photo. Check the short names/codes of your subjects match what's printed, or fill the grid above by hand.
            {rawText && <span className="mt-1 block text-[12px] opacity-80">Text read: {rawText.slice(0, 200)}…</span>}
          </p>
        )}
        {draft && draft.length > 0 && (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-ink">Found {draft.length} hours. Check them, then save (this replaces your current timetable):</p>
            <div className="overflow-x-auto">
              <table className="text-sm">
                <tbody>
                  {days.map((d) => (
                    <tr key={d}>
                      <td className="pr-3 py-1 font-bold text-ink">{DAYS[d]}</td>
                      {periods.map((p) => {
                        const s = draft.find((x) => x.weekday === d && x.period === p.no);
                        const sub = s ? byId.get(s.subject) : undefined;
                        return (
                          <td key={p.no} className="px-1 py-1">
                            {sub ? <SubjectChip name={sub.short} color={sub.color} /> : <span className="text-muted">—</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={primaryBtn}
                disabled={busy}
                onClick={() =>
                  void act(() => mine.setTimetable(draft.map((s) => ({ weekday: s.weekday, period: s.period, subjectId: s.subject })), true), "Timetable saved from photo").then(() =>
                    setDraft(null),
                  )
                }
              >
                <Wand2 size={15} /> Use this timetable
              </button>
              <button type="button" className={ghostBtn} onClick={() => setDraft(null)}>
                Discard
              </button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function MarkCard() {
  const toast = useToast();
  const [date, setDate] = useState(iso(new Date()));
  const [day, setDay] = useState<MyDay | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  useEffect(() => {
    setDay(null);
    mine.day(date).then(setDay).catch((e) => toast(e.message));
  }, [date, toast]);
  const future = date > iso(new Date());
  const shift = (n: number) => setDate(iso(addDays(new Date(`${date}T00:00:00`), n)));

  return (
    <Card>
      <CardHeader
        icon={CalendarCheck}
        title="Mark attendance"
        subtitle="Mark each hour after class. Unmarked past hours don't count either way."
        action={
          <div className="flex items-center gap-1.5">
            <button type="button" className={cx(ghostBtn, "px-2")} onClick={() => shift(-1)} aria-label="Previous day">
              <ChevronLeft size={15} />
            </button>
            <input type="date" className={cx(input, "w-40")} value={date} max={iso(new Date())} onChange={(e) => e.target.value && setDate(e.target.value)} />
            <button type="button" className={cx(ghostBtn, "px-2")} onClick={() => shift(1)} aria-label="Next day">
              <ChevronRight size={15} />
            </button>
          </div>
        }
      />
      <div className="space-y-2 p-5">
        {!day ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : day.holiday ? (
          <p className="text-sm text-muted">Holiday: {day.holiday}</p>
        ) : day.hours.length === 0 ? (
          <p className="text-sm text-muted">No classes in your timetable on this day.</p>
        ) : (
          day.hours.map((h) => (
            <div key={h.period.no} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5">
              <span className="w-24 text-[12.5px] text-muted tabular">
                H{h.period.no} · {fmtTime(h.period.start)}
              </span>
              <SubjectChip name={h.subject.short} color={h.subject.color} />
              <span className="min-w-0 flex-1 truncate text-sm text-ink">{h.subject.name}</span>
              <div className="flex gap-1.5">
                {MARKS.map((m) => (
                  <button
                    key={m.v}
                    type="button"
                    disabled={future || saving === h.period.no}
                    onClick={async () => {
                      setSaving(h.period.no);
                      try {
                        const r = await mine.mark(date, h.period.no, h.mark === m.v ? null : m.v);
                        setDay(r.day);
                        void refreshData();
                      } catch (e) {
                        toast(e instanceof Error ? e.message : String(e));
                      } finally {
                        setSaving(null);
                      }
                    }}
                    className={cx(
                      "rounded-lg border px-2.5 py-1 text-[12px] font-bold transition disabled:opacity-50",
                      h.mark === m.v ? m.on : "border-line bg-surface text-muted hover:text-ink",
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          ))
        )}
        {future && <p className="text-[12px] text-muted">You can mark a day once it has happened.</p>}
        <p className="pt-1 text-[12px] text-muted">
          <Save size={12} className="mr-1 inline" />
          Saved instantly. Click a highlighted button again to clear it.
        </p>
      </div>
    </Card>
  );
}

function ScoresCard({ subjects }: { subjects: MySubject[] }) {
  const toast = useToast();
  const [data, setData] = useState<Awaited<ReturnType<typeof myScores.get>> | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    myScores.get().then(setData).catch((e) => toast(e.message));
  }, [toast, subjects.length]);
  if (!data) return null;
  const val = (sid: string, key: string) => {
    const k = `${sid}|${key}`;
    if (k in draft) return draft[k];
    const v = data.scores.find((s) => s.subjectId === sid && s.component === key)?.value;
    return v === undefined ? "" : String(v);
  };
  const save = async (sid: string, key: string, max: number) => {
    const k = `${sid}|${key}`;
    if (!(k in draft)) return;
    const raw = draft[k].trim();
    const v = raw === "" ? null : Number(raw);
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > max)) return toast(`Enter 0–${max}`);
    try {
      await myScores.set(sid, key, v);
      setData(await myScores.get());
      setDraft((d) => {
        const n = { ...d };
        delete n[k];
        return n;
      });
      void refreshData();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Card>
      <CardHeader icon={GraduationCap} title="My marks" subtitle="Type your internal marks as you get them. The attendance mark is worked out from your attendance. Saved when you leave a box." />
      <div className="space-y-4 p-5">
        {subjects.map((s) => {
          const comps = data.components[s.type].filter((c) => c.key !== "att");
          return (
            <div key={s.id} className="flex flex-wrap items-end gap-3">
              <div className="w-40">
                <SubjectChip name={s.short} color={s.color} />
                <p className="mt-1 truncate text-[12px] text-muted">{s.name}</p>
              </div>
              {comps.map((c) => (
                <label key={c.key} className="block w-28">
                  <span className="mb-1 block text-[11.5px] font-semibold text-muted">
                    {c.label} /{c.max}
                  </span>
                  <input
                    className={input}
                    inputMode="decimal"
                    value={val(s.id, c.key)}
                    onChange={(e) => setDraft((d) => ({ ...d, [`${s.id}|${c.key}`]: e.target.value }))}
                    onBlur={() => void save(s.id, c.key, c.max)}
                  />
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
