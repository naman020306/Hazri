import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  AtSign,
  BookOpen,
  CalendarDays,
  CalendarOff,
  ChevronDown,
  ClipboardList,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Plus,
  Radio,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Trash2,
  TriangleAlert,
  UserPlus,
  Users,
} from "lucide-react";
import { DATA_SOURCE, PERIODS, getSession, refreshData, signOut } from "../data/source";
import { ApiError, admin } from "../data/api";
import { fmtTime } from "../lib/dates";
import { useToast } from "../lib/toast";
import { RevealGroup } from "../components/motion";
import { Card, CardHeader, PageHeader, Segmented, StatTile, SubjectChip, cx } from "../components/ui";

// ---------------------------------------------------------------- shapes (subset of the admin API)

interface Subject {
  id: string;
  code: string;
  name: string;
  short: string;
  type: "theory" | "lab";
  credits: number;
  facultyId: string;
  color: string;
  room: string;
}
interface Faculty {
  id: string;
  name: string;
  designation: string;
  color: string;
  initials: string;
  subjects: string[];
  email: string | null;
}
interface Component {
  key: string;
  label: string;
  max: number;
}
interface Semester {
  label: string;
  start: string;
  end: string;
  endSemStart: string;
  totalWeeks: number;
  targetDefault: number;
}
interface AuditRow {
  at: string;
  actor: string;
  action: string;
  detail: string;
}
interface Overview {
  semester: Semester;
  counts: {
    students: number;
    faculty: number;
    subjects: number;
    sessions: { held: number; cancelled: number; upcoming: number };
    holidays: number;
    liveNow: number;
    devicesBound: number;
    feedback: number;
  };
  classAvgAttendance: number;
  defaulters: number;
  recent: AuditRow[];
}
interface StudentRow {
  idx: number;
  roll: string;
  name: string;
  percent: number;
  attended: number;
  held: number;
  internal: number;
  shortIn: string[];
  deviceBound: boolean;
  email: string | null;
}
interface StudentDetail {
  attendance: { subjects: { subject: Subject; attended: number; held: number; percent: number; margin: { canSkip: number; mustAttend: number | null; standing: string } }[] };
  marks: { subject: Subject; internal: number; rank: number }[];
  leaves: { date: string; kind: string; label: string }[];
  device: { deviceId: string; boundAt: string } | null;
}

type Tab = "overview" | "students" | "marks" | "timetable" | "catalog" | "calendar" | "settings" | "audit";

const TABS: { value: Tab; label: string; icon: typeof Users }[] = [
  { value: "overview", label: "Overview", icon: LayoutDashboard },
  { value: "students", label: "Students", icon: Users },
  { value: "marks", label: "Marks", icon: GraduationCap },
  { value: "timetable", label: "Timetable", icon: CalendarDays },
  { value: "catalog", label: "Subjects & faculty", icon: BookOpen },
  { value: "calendar", label: "Holidays & leave", icon: CalendarOff },
  { value: "settings", label: "Settings", icon: Settings },
  { value: "audit", label: "Activity", icon: Activity },
];

const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// ---------------------------------------------------------------- small helpers

const input = "w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-primary";
const btn = "inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold transition disabled:opacity-50";
const primaryBtn = cx(btn, "bg-primary text-white shadow-md shadow-indigo-500/20 hover:brightness-110");
const ghostBtn = cx(btn, "border border-line bg-surface text-ink hover:bg-surface-2");
const dangerBtn = cx(btn, "border border-rose-500/30 bg-rose-500/5 text-rose-600 hover:bg-rose-500/10 dark:text-rose-400");

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Load something from the admin API; reload() after a change. */
function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let stop = false;
    admin
      .get<T>(path)
      .then((d) => !stop && (setData(d), setError("")))
      .catch((e) => !stop && setError(errorText(e)));
    return () => {
      stop = true;
    };
  }, [path, n]);
  return { data, error, reload: useCallback(() => setN((x) => x + 1), []) };
}

/** Run an admin change: toast the outcome, refresh the app's data, reload this view. */
function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, ok: string | ((r: T) => string), after?: () => void): Promise<T | null> => {
      setBusy(true);
      try {
        const r = await fn();
        toast(typeof ok === "function" ? ok(r) : ok);
        after?.();
        void refreshData();
        return r;
      } catch (e) {
        toast(errorText(e));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { run, busy };
}

function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 block text-[12px] font-semibold text-muted">{label}</span>
      {children}
    </label>
  );
}

function Notice({ tone = "info", children }: { tone?: "info" | "warn"; children: ReactNode }) {
  return (
    <div
      className={cx(
        "rounded-xl border px-3.5 py-2.5 text-[13px]",
        tone === "warn" ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" : "border-primary/30 bg-primary-soft text-ink",
      )}
    >
      {children}
    </div>
  );
}

function Loading({ error }: { error?: string }) {
  return <p className="p-6 text-sm text-muted">{error ? `Couldn't load: ${error}` : "Loading…"}</p>;
}

// ---------------------------------------------------------------- page

export function Admin() {
  const [name, setName] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");

  useEffect(() => {
    if (DATA_SOURCE !== "api") return;
    const s = getSession();
    if (s?.role === "admin") {
      setName(s.name);
      return;
    }
    (async () => {
      const existing = await admin.whoami();
      if (existing) return setName(existing);
      try {
        setName(await admin.demoSignIn());
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) setNeedsLogin(true);
      }
    })();
  }, []);

  if (DATA_SOURCE !== "api") {
    return (
      <div>
        <PageHeader title="Admin" description="Manage students, faculty, subjects, timetable, marks and settings." />
        <Notice tone="warn">
          The admin panel needs the Hazri API, and the app is on built-in demo data right now. Start the server
          (<code>cd server; npm run dev</code>) and reload.
        </Notice>
      </div>
    );
  }

  if (!name) {
    return (
      <div>
        <PageHeader title="Admin" description="Manage students, faculty, subjects, timetable, marks and settings." />
        {needsLogin ? <SignIn onDone={setName} /> : <Loading />}
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Admin" description="Everything here changes the real records: students, faculty, subjects, timetable, marks and settings. Every change is logged.">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-[13px] font-semibold text-ink">
            <ShieldCheck size={15} className="text-primary" /> {name}
          </span>
          <button
            type="button"
            className={ghostBtn}
            onClick={() => {
              admin.signOut();
              if (getSession()) {
                signOut();
                window.location.assign("/login");
                return;
              }
              setName(null);
              setNeedsLogin(true);
            }}
          >
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </PageHeader>

      <div className="mb-5 overflow-x-auto pb-1">
        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={TABS.map((t) => ({
            value: t.value,
            label: (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <t.icon size={14} /> {t.label}
              </span>
            ),
          }))}
        />
      </div>

      <RevealGroup key={tab} className="space-y-5">
        {tab === "overview" && <OverviewTab openStudents={() => setTab("students")} />}
        {tab === "students" && <StudentsTab />}
        {tab === "marks" && <MarksTab />}
        {tab === "timetable" && <TimetableTab />}
        {tab === "catalog" && <CatalogTab />}
        {tab === "calendar" && <CalendarTab />}
        {tab === "settings" && <SettingsTab />}
        {tab === "audit" && <AuditTab />}
      </RevealGroup>
    </div>
  );
}

function SignIn({ onDone }: { onDone: (name: string) => void }) {
  const toast = useToast();
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <RevealGroup>
      <Card className="mx-auto max-w-sm">
        <CardHeader icon={KeyRound} title="Admin sign-in" subtitle="This server requires an admin account." />
        <form
          className="space-y-3 p-5"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              onDone(await admin.signIn(id.trim(), password));
            } catch (err) {
              toast(errorText(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Admin ID">
            <input className={input} value={id} onChange={(e) => setId(e.target.value)} autoComplete="username" required />
          </Field>
          <Field label="Password">
            <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </Field>
          <button type="submit" className={cx(primaryBtn, "w-full")} disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </Card>
    </RevealGroup>
  );
}

// ---------------------------------------------------------------- overview

function OverviewTab({ openStudents }: { openStudents: () => void }) {
  const { data, error } = useLoad<Overview>("/api/admin/overview");
  const signups = useLoad<{ username: string }[]>("/api/admin/signups");
  if (!data) return <Loading error={error} />;
  const c = data.counts;
  const waiting = signups.data?.length ?? 0;
  return (
    <>
      {waiting > 0 && (
        <button
          type="button"
          onClick={openStudents}
          className="flex w-full items-center gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-left text-[13.5px] font-semibold text-amber-800 transition-colors hover:bg-amber-500/15 dark:text-amber-200"
        >
          <UserPlus size={18} />
          <span className="flex-1">
            {waiting} new student{waiting === 1 ? "" : "s"} waiting for approval
          </span>
          <span className="text-[12.5px] underline">Review</span>
        </button>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile icon={Users} label="Students" value={c.students} sub={`${c.devicesBound} phones bound`} />
        <StatTile icon={BookOpen} label="Subjects" value={c.subjects} sub={`${c.faculty} faculty`} tone="sky" />
        <StatTile icon={Activity} label="Class average" value={`${data.classAvgAttendance.toFixed(1)}%`} sub={`target ${data.semester.targetDefault}%`} tone="emerald" />
        <StatTile icon={TriangleAlert} label="Below target" value={data.defaulters} sub="students short in a subject" tone="rose" />
        <StatTile icon={CalendarDays} label="Class hours" value={c.sessions.held} sub={`${c.sessions.upcoming} to go · ${c.sessions.cancelled} cancelled`} tone="amber" />
        <StatTile icon={Radio} label="Live now" value={c.liveNow} sub={`${c.holidays} holidays · ${c.feedback} ratings`} />
      </div>
      <Card>
        <CardHeader icon={CalendarDays} title={data.semester.label} subtitle={`${data.semester.start} → ${data.semester.end} · end-sem from ${data.semester.endSemStart}`} />
        <div className="p-5" />
      </Card>
      <Card>
        <CardHeader icon={ClipboardList} title="Recent changes" subtitle="Latest admin actions" />
        <AuditList rows={data.recent} />
      </Card>
    </>
  );
}

function AuditList({ rows }: { rows: AuditRow[] }) {
  if (!rows.length) return <p className="p-5 text-sm text-muted">Nothing yet.</p>;
  return (
    <ul className="divide-y divide-line p-2">
      {rows.map((r, i) => (
        <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2.5">
          <span className="rounded-md bg-primary-soft px-2 py-0.5 font-mono text-[11.5px] font-bold text-primary">{r.action}</span>
          <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted" title={r.detail}>
            {r.detail}
          </span>
          <span className="text-[11.5px] text-muted tabular">
            {r.actor} · {new Date(r.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
          </span>
        </li>
      ))}
    </ul>
  );
}

function AuditTab() {
  const { data, error } = useLoad<AuditRow[]>("/api/admin/audit?limit=200");
  return (
    <Card>
      <CardHeader icon={Activity} title="Activity log" subtitle="Every admin change, newest first" />
      {data ? <AuditList rows={data} /> : <Loading error={error} />}
    </Card>
  );
}

// ---------------------------------------------------------------- students

function StudentsTab() {
  const [q, setQ] = useState("");
  const { data, error, reload } = useLoad<StudentRow[]>("/api/admin/students");
  const { run, busy } = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [form, setForm] = useState({ roll: "", name: "", pastClasses: "present" });

  const signups = useLoad<{ username: string; name: string; createdAt: string }[]>("/api/admin/signups");

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data ?? []).filter((r) => !s || r.roll.toLowerCase().includes(s) || r.name.toLowerCase().includes(s));
  }, [data, q]);

  return (
    <>
      {signups.data && signups.data.length > 0 && (
        <Card>
          <CardHeader icon={UserPlus} title={`Waiting for approval (${signups.data.length})`} subtitle="Students who created their own account. Approve to add them to every class." />
          <ul className="mt-3 divide-y divide-line">
            {signups.data.map((s) => (
              <li key={s.username} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <span className="font-mono text-[12.5px] font-bold text-ink">{s.username}</span>
                <span className="flex-1 text-sm text-ink">{s.name}</span>
                <span className="text-[11.5px] text-muted">{new Date(s.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                <button
                  type="button"
                  className={primaryBtn}
                  disabled={busy}
                  onClick={() => void run(() => admin.send("POST", `/api/admin/signups/${s.username}/approve`, {}), `${s.name} is now a student`, () => { signups.reload(); reload(); })}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className={dangerBtn}
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Reject ${s.username}'s sign-up?`)) void run(() => admin.send("DELETE", `/api/admin/signups/${s.username}`), "Sign-up rejected", signups.reload);
                  }}
                >
                  Reject
                </button>
              </li>
            ))}
          </ul>
          <div className="p-2" />
        </Card>
      )}
      <Card>
        <CardHeader icon={UserPlus} title="Add a student" subtitle="Classes already held count as present unless you choose absent" />
        <form
          className="grid gap-3 p-5 sm:grid-cols-[1fr_1.4fr_1fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(
              () => admin.send<{ student: { roll: string }; password?: string }>("POST", "/api/admin/students", form),
              (x) => `Added ${x.student.roll}`,
              reload,
            );
            if (r) {
              setForm({ roll: "", name: "", pastClasses: "present" });
              if (r.password) setSecret(`${r.student.roll} can sign in with password: ${r.password}`);
            }
          }}
        >
          <Field label="Roll no.">
            <input className={input} value={form.roll} onChange={(e) => setForm({ ...form, roll: e.target.value })} placeholder="24CSE061" required />
          </Field>
          <Field label="Full name">
            <input className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </Field>
          <Field label="Classes already held">
            <select className={input} value={form.pastClasses} onChange={(e) => setForm({ ...form, pastClasses: e.target.value })}>
              <option value="present">Count as present</option>
              <option value="absent">Count as absent</option>
            </select>
          </Field>
          <button type="submit" className={primaryBtn} disabled={busy}>
            <Plus size={15} /> Add
          </button>
        </form>
        {secret && (
          <div className="px-5 pb-5">
            <Notice>
              <b>{secret}</b>. It's shown only once; share it with the student.{" "}
              <button type="button" className="font-bold text-primary underline" onClick={() => setSecret(null)}>
                Dismiss
              </button>
            </Notice>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          icon={Users}
          title="Students"
          subtitle={data ? `${rows.length} of ${data.length}` : undefined}
          action={
            <div className="relative w-56">
              <Search size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <input className={cx(input, "pl-9")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search roll or name" />
            </div>
          }
        />
        {!data ? (
          <Loading error={error} />
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-y border-line text-left text-[12px] text-muted">
                  <th className="px-5 py-2 font-semibold">Roll</th>
                  <th className="px-3 py-2 font-semibold">Name</th>
                  <th className="px-3 py-2 text-right font-semibold">Attendance</th>
                  <th className="px-3 py-2 text-right font-semibold">Internal</th>
                  <th className="px-3 py-2 font-semibold">Short in</th>
                  <th className="px-3 py-2 font-semibold">Phone</th>
                  <th className="px-5 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <StudentRowView
                    key={r.roll}
                    row={r}
                    open={open === r.roll}
                    onToggle={() => setOpen(open === r.roll ? null : r.roll)}
                    busy={busy}
                    onReset={async () => {
                      const x = await run(
                        () => admin.send<{ password?: string }>("PATCH", `/api/admin/students/${r.roll}`, { resetPassword: true }),
                        `New password set for ${r.roll}`,
                      );
                      if (x?.password) setSecret(`${r.roll}'s new password: ${x.password}`);
                    }}
                    onEmail={() => {
                      const v = window.prompt(`Google email for ${r.roll} ${r.name} (leave empty to unlink)`, r.email ?? "");
                      if (v === null) return;
                      void run(
                        () => admin.send("PATCH", `/api/admin/students/${r.roll}`, { email: v.trim() || null }),
                        v.trim() ? `${r.roll} can now sign in with Google as ${v.trim()}` : `Unlinked ${r.roll}'s Google email`,
                        reload,
                      );
                    }}
                    onRemove={() => {
                      if (window.confirm(`Remove ${r.roll} ${r.name} and all their attendance and marks? This can't be undone.`)) {
                        void run(() => admin.send("DELETE", `/api/admin/students/${r.roll}`), `Removed ${r.roll}`, reload);
                      }
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function StudentRowView({
  row,
  open,
  onToggle,
  busy,
  onReset,
  onRemove,
  onEmail,
}: {
  row: StudentRow;
  open: boolean;
  onToggle: () => void;
  busy: boolean;
  onReset: () => void;
  onRemove: () => void;
  onEmail: () => void;
}) {
  const { data } = useLoad<StudentDetail>(open ? `/api/admin/students/${row.roll}` : null);
  const tone = row.shortIn.length ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400";
  return (
    <>
      <tr className="border-b border-line/60 hover:bg-surface-2/60">
        <td className="px-5 py-2.5 font-mono text-[12.5px] font-bold text-ink">{row.roll}</td>
        <td className="px-3 py-2.5">
          <button type="button" onClick={onToggle} className="inline-flex items-center gap-1 font-semibold text-ink hover:text-primary">
            {row.name}
            <ChevronDown size={14} className={cx("transition-transform", open && "rotate-180")} />
          </button>
        </td>
        <td className={cx("px-3 py-2.5 text-right font-bold tabular", tone)}>{row.percent.toFixed(1)}%</td>
        <td className="px-3 py-2.5 text-right tabular text-ink">{row.internal}</td>
        <td className="px-3 py-2.5">
          <div className="flex flex-wrap gap-1">
            {row.shortIn.map((s) => (
              <span key={s} className="rounded-md bg-rose-500/10 px-1.5 py-0.5 text-[11px] font-bold text-rose-600 dark:text-rose-400">
                {s}
              </span>
            ))}
          </div>
        </td>
        <td className="px-3 py-2.5">{row.deviceBound ? <Smartphone size={15} className="text-emerald-500" /> : <span className="text-muted">—</span>}</td>
        <td className="px-5 py-2.5">
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              className={cx(ghostBtn, "px-2.5 py-1.5 text-xs", row.email && "border-emerald-500/40 text-emerald-600 dark:text-emerald-400")}
              onClick={onEmail}
              disabled={busy}
              title={row.email ? `Google sign-in: ${row.email}` : "Link a Google email"}
            >
              <AtSign size={13} />
            </button>
            <button type="button" className={cx(ghostBtn, "px-2.5 py-1.5 text-xs")} onClick={onReset} disabled={busy} title="Reset password">
              <KeyRound size={13} />
            </button>
            <button type="button" className={cx(dangerBtn, "px-2.5 py-1.5 text-xs")} onClick={onRemove} disabled={busy} title="Remove student">
              <Trash2 size={13} />
            </button>
          </div>
        </td>
      </tr>
      {open && (
        <tr className="border-b border-line bg-surface-2/40">
          <td colSpan={7} className="px-5 py-4">
            {!data ? (
              <p className="text-sm text-muted">Loading…</p>
            ) : (
              <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  {data.attendance.subjects.map((s) => {
                    const m = data.marks.find((x) => x.subject.id === s.subject.id);
                    return (
                      <div key={s.subject.id} className="rounded-xl border border-line bg-surface p-3">
                        <SubjectChip name={s.subject.short} color={s.subject.color} />
                        <p className={cx("mt-1.5 text-lg font-extrabold tabular", s.margin.standing === "short" ? "text-rose-600 dark:text-rose-400" : "text-ink")}>
                          {s.percent.toFixed(1)}%
                        </p>
                        <p className="text-[11.5px] text-muted">
                          {s.attended}/{s.held} ·{" "}
                          {s.margin.standing === "short" ? `attend next ${s.margin.mustAttend ?? "—"}` : `can skip ${s.margin.canSkip}`}
                        </p>
                        {m && (
                          <p className="text-[11.5px] text-muted">
                            Internal {m.internal} · rank {m.rank}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="space-y-2 text-[13px]">
                  <p className="font-semibold text-ink">Leaves</p>
                  {data.leaves.length ? (
                    data.leaves.map((l) => (
                      <p key={l.date} className="text-muted">
                        {l.date} · {l.kind === "od" ? "On duty" : "Medical"} · {l.label}
                      </p>
                    ))
                  ) : (
                    <p className="text-muted">None</p>
                  )}
                  <p className="pt-2 font-semibold text-ink">Phone</p>
                  <p className="text-muted">{data.device ? `Bound ${new Date(data.device.boundAt).toLocaleString("en-IN")}` : "Not bound yet"}</p>
                </div>
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

// ---------------------------------------------------------------- marks

interface MarksGrid {
  subject: Subject;
  components: Component[];
  internalMax: number;
  rows: { roll: string; name: string; values: Record<string, number | null>; internal: number }[];
}

function MarksTab() {
  const subjects = useLoad<Subject[]>("/api/subjects");
  const [sid, setSid] = useState<string | null>(null);
  const current = sid ?? subjects.data?.[0]?.id ?? null;
  const grid = useLoad<MarksGrid>(current ? `/api/admin/marks/${current}` : null);
  const { run, busy } = useAction();
  const [draft, setDraft] = useState<Record<string, Record<string, string>>>({}); // component -> roll -> text
  const [comp, setComp] = useState({ key: "", label: "", max: "5" });

  useEffect(() => setDraft({}), [current]);

  const dirty = Object.values(draft).reduce((n, m) => n + Object.keys(m).length, 0);
  const save = async () => {
    if (!grid.data) return;
    for (const [component, marks] of Object.entries(draft)) {
      const body = { component, marks: Object.fromEntries(Object.entries(marks).map(([roll, v]) => [roll, Number(v)])) };
      const ok = await run(() => admin.send("PUT", `/api/subjects/${grid.data!.subject.id}/marks`, body), `Saved ${component}`);
      if (!ok) return;
    }
    setDraft({});
    grid.reload();
  };

  if (!subjects.data) return <Loading error={subjects.error} />;
  const g = grid.data && grid.data.subject.id === current ? grid.data : null;
  return (
    <>
      <div className="overflow-x-auto pb-1">
        <Segmented<string> value={current ?? ""} onChange={setSid} options={subjects.data.map((s) => ({ value: s.id, label: s.short }))} />
      </div>
      <Card>
        <CardHeader
          icon={GraduationCap}
          title={g ? `${g.subject.name} · marks` : "Marks"}
          subtitle={g ? `Internal out of ${g.internalMax}. Attendance marks are calculated from attendance.` : undefined}
          action={
            <button type="button" className={primaryBtn} disabled={!dirty || busy} onClick={save}>
              <Save size={15} /> Save {dirty ? `${dirty} change${dirty > 1 ? "s" : ""}` : ""}
            </button>
          }
        />
        {!g ? (
          <Loading error={grid.error} />
        ) : (
          <div className="mt-3 max-h-[560px] overflow-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr className="border-y border-line text-left text-[12px] text-muted">
                  <th className="px-5 py-2 font-semibold">Student</th>
                  {g.components.map((c) => (
                    <th key={c.key} className="px-2 py-2 text-center font-semibold">
                      <span className="block">{c.label}</span>
                      <span className="font-normal">/{c.max}</span>
                      {c.key !== "att" && (
                        <button
                          type="button"
                          title={`Remove ${c.label} for all ${g.subject.type} subjects`}
                          className="ml-1 text-muted hover:text-rose-500"
                          onClick={() => {
                            if (window.confirm(`Remove "${c.label}" from every ${g.subject.type} subject, with all its marks?`)) {
                              void run(() => admin.send("DELETE", `/api/admin/components/${g.subject.type}/${c.key}`), `Removed ${c.label}`, grid.reload);
                            }
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </th>
                  ))}
                  <th className="px-5 py-2 text-right font-semibold">Internal</th>
                </tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.roll} className="border-b border-line/60">
                    <td className="px-5 py-1.5">
                      <span className="font-mono text-[12px] font-bold text-ink">{r.roll}</span> <span className="text-[12.5px] text-muted">{r.name}</span>
                    </td>
                    {g.components.map((c) => {
                      const edited = draft[c.key]?.[r.roll];
                      const value = edited ?? (r.values[c.key] ?? "").toString();
                      return (
                        <td key={c.key} className="px-2 py-1.5 text-center">
                          {c.key === "att" ? (
                            <span className="tabular text-muted">{r.values.att ?? "—"}</span>
                          ) : (
                            <input
                              aria-label={`${r.roll} ${c.label}`}
                              className={cx(
                                "w-16 rounded-lg border bg-surface-2 px-2 py-1 text-center text-sm tabular text-ink outline-none focus:border-primary",
                                edited !== undefined ? "border-primary" : "border-line",
                              )}
                              inputMode="decimal"
                              value={value}
                              onChange={(e) => setDraft((d) => ({ ...d, [c.key]: { ...d[c.key], [r.roll]: e.target.value } }))}
                            />
                          )}
                        </td>
                      );
                    })}
                    <td className="px-5 py-1.5 text-right font-bold tabular text-ink">{r.internal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {g && (
        <Card>
          <CardHeader icon={Plus} title={`Add a ${g.subject.type} component`} subtitle={`Appears for every ${g.subject.type} subject (e.g. Seminar, Quiz 2)`} />
          <form
            className="grid gap-3 p-5 sm:grid-cols-[1fr_1.4fr_0.7fr_auto] sm:items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await run(
                () => admin.send("POST", "/api/admin/components", { type: g.subject.type, key: comp.key, label: comp.label, max: Number(comp.max) }),
                `Added ${comp.label}`,
                grid.reload,
              );
              if (ok) setComp({ key: "", label: "", max: "5" });
            }}
          >
            <Field label="Key">
              <input className={input} value={comp.key} onChange={(e) => setComp({ ...comp, key: e.target.value })} placeholder="seminar" required />
            </Field>
            <Field label="Label">
              <input className={input} value={comp.label} onChange={(e) => setComp({ ...comp, label: e.target.value })} placeholder="Seminar" required />
            </Field>
            <Field label="Max">
              <input className={input} value={comp.max} onChange={(e) => setComp({ ...comp, max: e.target.value })} inputMode="decimal" required />
            </Field>
            <button type="submit" className={primaryBtn} disabled={busy}>
              <Plus size={15} /> Add
            </button>
          </form>
        </Card>
      )}
    </>
  );
}

// ---------------------------------------------------------------- timetable

function TimetableTab() {
  const tt = useLoad<{ timetable: Record<string, (string | null)[]> }>("/api/admin/timetable");
  const subjects = useLoad<Subject[]>("/api/subjects");
  const { run, busy } = useAction();
  if (!tt.data || !subjects.data) return <Loading error={tt.error || subjects.error} />;
  const days = Object.keys(tt.data.timetable).map(Number).sort();
  const byId = new Map(subjects.data.map((s) => [s.id, s]));
  return (
    <Card>
      <CardHeader icon={CalendarDays} title="Weekly timetable" subtitle="Changing a slot rebuilds future class hours. Past attendance is never touched." />
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-y border-line text-[12px] text-muted">
              <th className="px-4 py-2 text-left font-semibold">Day</th>
              {PERIODS.map((p) => (
                <th key={p.no} className="px-2 py-2 font-semibold">
                  H{p.no}
                  <span className="block font-normal">{fmtTime(p.start)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d} className="border-b border-line/60">
                <td className="px-4 py-2 font-bold text-ink">{DAYS[d]}</td>
                {PERIODS.map((p, i) => {
                  const sid = tt.data!.timetable[d]?.[i] ?? null;
                  const s = sid ? byId.get(sid) : null;
                  return (
                    <td key={p.no} className="px-1.5 py-1.5">
                      <select
                        aria-label={`${DAYS[d]} hour ${p.no}`}
                        disabled={busy}
                        className="w-full rounded-lg border border-line bg-surface-2 px-1.5 py-1.5 text-[12.5px] font-semibold text-ink outline-none focus:border-primary"
                        style={s ? { borderColor: s.color, boxShadow: `inset 3px 0 0 ${s.color}` } : undefined}
                        value={sid ?? ""}
                        onChange={(e) =>
                          void run(
                            () =>
                              admin.send<{ upcoming: { added: number; removed: number } }>("PUT", "/api/admin/timetable", {
                                weekday: d,
                                period: p.no,
                                subjectId: e.target.value || null,
                              }),
                            (r) => `Timetable updated · ${r.upcoming.added} class hours added, ${r.upcoming.removed} removed`,
                            tt.reload,
                          )
                        }
                      >
                        <option value="">—</option>
                        {subjects.data!.map((x) => (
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
      <div className="p-4" />
    </Card>
  );
}

// ---------------------------------------------------------------- subjects & faculty

function CatalogTab() {
  const subjects = useLoad<Subject[]>("/api/subjects");
  const faculty = useLoad<Faculty[]>("/api/admin/faculty");
  const { run, busy } = useAction();
  const [secret, setSecret] = useState<string | null>(null);
  const [sf, setSf] = useState({ id: "", code: "", name: "", type: "theory", credits: "3", facultyId: "", room: "" });
  const [ff, setFf] = useState({ id: "", name: "", designation: "Assistant Professor" });
  const reloadAll = () => {
    subjects.reload();
    faculty.reload();
  };
  if (!subjects.data || !faculty.data) return <Loading error={subjects.error || faculty.error} />;
  const facName = new Map(faculty.data.map((f) => [f.id, f.name]));

  return (
    <>
      {secret && <Notice>{secret}</Notice>}
      <Card>
        <CardHeader icon={BookOpen} title="Subjects" subtitle="Reassign a subject to another faculty, or remove it" />
        <ul className="mt-3 divide-y divide-line">
          {subjects.data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <SubjectChip name={s.short} color={s.color} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{s.name}</p>
                <p className="text-[12px] text-muted">
                  {s.code} · {s.type} · {s.credits} credits · {s.room}
                </p>
              </div>
              <select
                aria-label={`Faculty for ${s.short}`}
                className={cx(input, "w-52")}
                value={s.facultyId}
                disabled={busy}
                onChange={(e) =>
                  void run(() => admin.send("PATCH", `/api/admin/subjects/${s.id}`, { facultyId: e.target.value }), `${s.short} → ${facName.get(e.target.value)}`, reloadAll)
                }
              >
                {faculty.data!.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={cx(dangerBtn, "px-2.5")}
                disabled={busy}
                title={`Remove ${s.short}`}
                onClick={() => {
                  if (window.confirm(`Remove ${s.name} with its timetable slots, class hours, attendance and marks? This can't be undone.`)) {
                    void run(() => admin.send("DELETE", `/api/admin/subjects/${s.id}?force=1`), `Removed ${s.short}`, reloadAll);
                  }
                }}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
        <form
          className="grid gap-3 border-t border-line p-5 sm:grid-cols-4 lg:grid-cols-[0.7fr_0.8fr_1.6fr_0.8fr_0.6fr_1.4fr_0.8fr_auto] lg:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(
              () => admin.send("POST", "/api/admin/subjects", { ...sf, credits: Number(sf.credits), facultyId: sf.facultyId || faculty.data![0]?.id }),
              `Added ${sf.id.toUpperCase()}. Give it timetable slots next.`,
              reloadAll,
            );
            if (ok) setSf({ id: "", code: "", name: "", type: "theory", credits: "3", facultyId: "", room: "" });
          }}
        >
          <Field label="ID">
            <input className={input} value={sf.id} onChange={(e) => setSf({ ...sf, id: e.target.value })} placeholder="OS" required />
          </Field>
          <Field label="Code">
            <input className={input} value={sf.code} onChange={(e) => setSf({ ...sf, code: e.target.value })} placeholder="CS306" required />
          </Field>
          <Field label="Name">
            <input className={input} value={sf.name} onChange={(e) => setSf({ ...sf, name: e.target.value })} placeholder="Operating Systems" required />
          </Field>
          <Field label="Type">
            <select className={input} value={sf.type} onChange={(e) => setSf({ ...sf, type: e.target.value })}>
              <option value="theory">Theory</option>
              <option value="lab">Lab</option>
            </select>
          </Field>
          <Field label="Credits">
            <input className={input} value={sf.credits} onChange={(e) => setSf({ ...sf, credits: e.target.value })} inputMode="decimal" required />
          </Field>
          <Field label="Faculty">
            <select className={input} value={sf.facultyId || faculty.data[0]?.id} onChange={(e) => setSf({ ...sf, facultyId: e.target.value })}>
              {faculty.data.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Room">
            <input className={input} value={sf.room} onChange={(e) => setSf({ ...sf, room: e.target.value })} placeholder="LH-204" />
          </Field>
          <button type="submit" className={primaryBtn} disabled={busy}>
            <Plus size={15} /> Add
          </button>
        </form>
      </Card>

      <Card>
        <CardHeader icon={Users} title="Faculty" subtitle="A faculty can be removed once they teach nothing" />
        <ul className="mt-3 divide-y divide-line">
          {faculty.data.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <span className="grid size-9 place-items-center rounded-full text-[12px] font-bold text-white" style={{ background: f.color }}>
                {f.initials}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">
                  {f.name} <span className="font-mono text-[11.5px] text-muted">({f.id})</span>
                </p>
                <p className="text-[12px] text-muted">
                  {f.designation} · {f.subjects.length ? f.subjects.join(", ") : "no subjects"}
                </p>
              </div>
              <button
                type="button"
                className={cx(ghostBtn, "px-2.5", f.email && "border-emerald-500/40 text-emerald-600 dark:text-emerald-400")}
                disabled={busy}
                title={f.email ? `Google sign-in: ${f.email}` : "Link a Google email"}
                onClick={() => {
                  const v = window.prompt(`Google email for ${f.name} (leave empty to unlink)`, f.email ?? "");
                  if (v === null) return;
                  void run(() => admin.send("PATCH", `/api/admin/faculty/${f.id}`, { email: v.trim() || null }), v.trim() ? `${f.name} can now sign in with Google` : "Unlinked", reloadAll);
                }}
              >
                <AtSign size={14} />
              </button>
              <button
                type="button"
                className={cx(ghostBtn, "px-2.5")}
                disabled={busy}
                title="Reset password"
                onClick={async () => {
                  const r = await run(() => admin.send<{ password?: string }>("PATCH", `/api/admin/faculty/${f.id}`, { resetPassword: true }), `New password for ${f.id}`);
                  if (r?.password) setSecret(`${f.name} (${f.id}) can sign in with password: ${r.password}`);
                }}
              >
                <KeyRound size={14} />
              </button>
              <button
                type="button"
                className={cx(dangerBtn, "px-2.5")}
                disabled={busy || f.subjects.length > 0}
                title={f.subjects.length ? "Reassign their subjects first" : `Remove ${f.name}`}
                onClick={() => {
                  if (window.confirm(`Remove ${f.name}?`)) void run(() => admin.send("DELETE", `/api/admin/faculty/${f.id}`), `Removed ${f.name}`, reloadAll);
                }}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
        <form
          className="grid gap-3 border-t border-line p-5 sm:grid-cols-[0.7fr_1.5fr_1.2fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() => admin.send<{ password?: string }>("POST", "/api/admin/faculty", ff), `Added ${ff.name}`, reloadAll);
            if (r) {
              if (r.password) setSecret(`${ff.name} (${ff.id.toLowerCase()}) can sign in with password: ${r.password}`);
              setFf({ id: "", name: "", designation: "Assistant Professor" });
            }
          }}
        >
          <Field label="ID">
            <input className={input} value={ff.id} onChange={(e) => setFf({ ...ff, id: e.target.value })} placeholder="f7" required />
          </Field>
          <Field label="Name">
            <input className={input} value={ff.name} onChange={(e) => setFf({ ...ff, name: e.target.value })} placeholder="Dr. A. Kumar" required />
          </Field>
          <Field label="Designation">
            <input className={input} value={ff.designation} onChange={(e) => setFf({ ...ff, designation: e.target.value })} />
          </Field>
          <button type="submit" className={primaryBtn} disabled={busy}>
            <Plus size={15} /> Add
          </button>
        </form>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- holidays & leave

function CalendarTab() {
  const holidays = useLoad<{ date: string; label: string }[]>("/api/admin/holidays");
  const leaves = useLoad<{ roll: string; name: string; date: string; kind: string; label: string }[]>("/api/admin/leaves");
  const { run, busy } = useAction();
  const [hf, setHf] = useState({ date: "", label: "" });
  const [lf, setLf] = useState({ roll: "", date: "", kind: "od", label: "" });
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card>
        <CardHeader icon={CalendarOff} title="Holidays" subtitle="Classes that haven't started on that day are removed" />
        <form
          className="grid gap-3 p-5 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(
              () => admin.send<{ upcoming: { removed: number } }>("POST", "/api/admin/holidays", hf),
              (r) => `Holiday added · ${r.upcoming.removed} class hours removed`,
              holidays.reload,
            );
            if (ok) setHf({ date: "", label: "" });
          }}
        >
          <Field label="Date">
            <input type="date" className={input} value={hf.date} onChange={(e) => setHf({ ...hf, date: e.target.value })} required />
          </Field>
          <Field label="Reason">
            <input className={input} value={hf.label} onChange={(e) => setHf({ ...hf, label: e.target.value })} placeholder="Diwali" required />
          </Field>
          <button type="submit" className={primaryBtn} disabled={busy}>
            <Plus size={15} /> Add
          </button>
        </form>
        {!holidays.data ? (
          <Loading error={holidays.error} />
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {holidays.data.map((h) => (
              <li key={h.date} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <span className="font-mono text-[12.5px] font-bold text-ink">{h.date}</span>
                <span className="flex-1 text-muted">{h.label}</span>
                <button
                  type="button"
                  className={cx(dangerBtn, "px-2.5 py-1.5")}
                  disabled={busy}
                  title="Remove holiday"
                  onClick={() => void run(() => admin.send<{ upcoming: { added: number } }>("DELETE", `/api/admin/holidays/${h.date}`), (r) => `Holiday removed · ${r.upcoming.added} class hours back`, holidays.reload)}
                >
                  <Trash2 size={13} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader icon={ClipboardList} title="On-duty & medical leave" subtitle="On duty turns that day's absences into OD (counts as attended)" />
        <form
          className="grid gap-3 p-5 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(
              () => admin.send<{ marksChanged: number }>("POST", "/api/admin/leaves", lf),
              (r) => `Leave saved · ${r.marksChanged} class hours changed to OD`,
              leaves.reload,
            );
            if (ok) setLf({ roll: "", date: "", kind: "od", label: "" });
          }}
        >
          <Field label="Roll no.">
            <input className={input} value={lf.roll} onChange={(e) => setLf({ ...lf, roll: e.target.value })} placeholder="24CSE042" required />
          </Field>
          <Field label="Date">
            <input type="date" className={input} value={lf.date} onChange={(e) => setLf({ ...lf, date: e.target.value })} required />
          </Field>
          <Field label="Kind">
            <select className={input} value={lf.kind} onChange={(e) => setLf({ ...lf, kind: e.target.value })}>
              <option value="od">On duty</option>
              <option value="medical">Medical</option>
            </select>
          </Field>
          <Field label="Reason">
            <input className={input} value={lf.label} onChange={(e) => setLf({ ...lf, label: e.target.value })} placeholder="Hackathon" />
          </Field>
          <button type="submit" className={cx(primaryBtn, "sm:col-span-2")} disabled={busy}>
            <Plus size={15} /> Save leave
          </button>
        </form>
        {!leaves.data ? (
          <Loading error={leaves.error} />
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {leaves.data.map((l) => (
              <li key={`${l.roll}${l.date}`} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <span className="font-mono text-[12.5px] font-bold text-ink">{l.date}</span>
                <span className="flex-1 truncate text-muted">
                  {l.roll} {l.name} · {l.kind === "od" ? "On duty" : "Medical"} · {l.label}
                </span>
                <button
                  type="button"
                  className={cx(dangerBtn, "px-2.5 py-1.5")}
                  disabled={busy}
                  title="Remove leave"
                  onClick={() => void run(() => admin.send("DELETE", `/api/admin/leaves/${l.roll}/${l.date}`), "Leave removed", leaves.reload)}
                >
                  <Trash2 size={13} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- settings

function SettingsTab() {
  const { data, error, reload } = useLoad<{ semester: Semester; internalMax: number; endSemMax: number; autofill: boolean }>("/api/admin/settings");
  const { run, busy } = useAction();
  const [f, setF] = useState<{ label: string; targetDefault: string; end: string; endSemStart: string; internalMax: string; endSemMax: string; autofill: boolean } | null>(null);
  useEffect(() => {
    if (data)
      setF({
        label: data.semester.label,
        targetDefault: String(data.semester.targetDefault),
        end: data.semester.end,
        endSemStart: data.semester.endSemStart,
        internalMax: String(data.internalMax),
        endSemMax: String(data.endSemMax),
        autofill: data.autofill,
      });
  }, [data]);
  if (!data || !f) return <Loading error={error} />;
  return (
    <>
      <Card>
        <CardHeader icon={Settings} title="Semester & rules" subtitle="The attendance target applies to every student's margins" />
        <form
          className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              () =>
                admin.send("PATCH", "/api/admin/settings", {
                  label: f.label,
                  targetDefault: Number(f.targetDefault),
                  end: f.end,
                  endSemStart: f.endSemStart,
                  internalMax: Number(f.internalMax),
                  endSemMax: Number(f.endSemMax),
                  autofill: f.autofill,
                }),
              "Settings saved",
              reload,
            );
          }}
        >
          <Field label="Semester name">
            <input className={input} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
          </Field>
          <Field label="Attendance target (%)">
            <input className={input} value={f.targetDefault} onChange={(e) => setF({ ...f, targetDefault: e.target.value })} inputMode="numeric" />
          </Field>
          <Field label={`Last teaching day (started ${data.semester.start})`}>
            <input type="date" className={input} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />
          </Field>
          <Field label="End-sem exams start">
            <input type="date" className={input} value={f.endSemStart} onChange={(e) => setF({ ...f, endSemStart: e.target.value })} />
          </Field>
          <Field label="Internal marks out of">
            <input className={input} value={f.internalMax} onChange={(e) => setF({ ...f, internalMax: e.target.value })} inputMode="numeric" />
          </Field>
          <Field label="End-sem marks out of">
            <input className={input} value={f.endSemMax} onChange={(e) => setF({ ...f, endSemMax: e.target.value })} inputMode="numeric" />
          </Field>
          <label className="flex items-start gap-3 rounded-xl border border-line bg-surface-2 p-3 sm:col-span-2 lg:col-span-3">
            <input type="checkbox" className="mt-1 size-4 accent-[var(--primary)]" checked={f.autofill} onChange={(e) => setF({ ...f, autofill: e.target.checked })} />
            <span>
              <span className="block text-sm font-semibold text-ink">Demo autofill</span>
              <span className="text-[12.5px] text-muted">
                Simulate attendance for class hours nobody marked, so the demo keeps going. Turn off for real use: unmarked hours then stay unmarked.
              </span>
            </span>
          </label>
          <div className="sm:col-span-2 lg:col-span-3">
            <button type="submit" className={primaryBtn} disabled={busy}>
              <Save size={15} /> Save settings
            </button>
          </div>
        </form>
      </Card>
      <Card>
        <CardHeader icon={RotateCcw} title="Reset demo data" subtitle="Regenerates the 60-student demo section relative to today. Every change made here is lost." />
        <div className="p-5">
          <button
            type="button"
            className={dangerBtn}
            disabled={busy}
            onClick={() => {
              if (window.confirm("Wipe all attendance, marks, students and settings and regenerate the demo section? This can't be undone.")) {
                void run(() => admin.send("POST", "/api/admin/reseed"), "Demo data regenerated", reload);
              }
            }}
          >
            <RotateCcw size={15} /> Reset demo data
          </button>
        </div>
      </Card>
    </>
  );
}
