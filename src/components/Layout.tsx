import { useEffect, useState } from "react";
import { NavLink, useLocation, useNavigate, useOutlet } from "react-router";
import { AnimatePresence, LayoutGroup, motion, useScroll, useSpring } from "motion/react";
import {
  Bell,
  Calculator,
  CalendarClock,
  ChartColumn,
  GraduationCap,
  LayoutDashboard,
  Menu,
  Moon,
  NotebookPen,
  QrCode,
  ScanLine,
  Sun,
  X,
  type LucideIcon,
  ShieldCheck,
  BookOpen,
  LogOut,
} from "lucide-react";
import { CURRENT_WEEK, DATA_NOTE, DATA_SOURCE, SELF_SUMMARY, SEMESTER, STUDENT, TODAY, getSession, signOut, useDataVersion } from "../data/source";
import { daysBetween, fmtDate } from "../lib/dates";
import { standing } from "../lib/attendance";
import { useTheme } from "../lib/theme";
import { useToast } from "../lib/toast";
import { EASE_OUT } from "./motion";
import { Avatar, cx } from "./ui";

const SHORT_SUBJECTS = SELF_SUMMARY.filter((s) => standing(s.attended, s.held, SEMESTER.targetDefault) === "short").map(
  (s) => s.subject.short,
);

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

const NAV: { heading: string; items: NavItem[] }[] = [
  {
    heading: "Student",
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard },
      { to: "/subjects", label: "My Subjects", icon: BookOpen },
      { to: "/hourwise", label: "Hour-wise", icon: CalendarClock },
      { to: "/planner", label: "75% Planner", icon: Calculator },
      { to: "/calculator", label: "My Calculator", icon: NotebookPen },
      { to: "/marks", label: "Marks & Grades", icon: GraduationCap },
      { to: "/scan", label: "Mark Attendance", icon: ScanLine },
    ],
  },
  {
    heading: "Faculty",
    items: [
      { to: "/faculty", label: "Faculty Analysis", icon: ChartColumn },
      { to: "/live", label: "Live QR Session", icon: QrCode },
    ],
  },
  {
    heading: "Admin",
    items: [{ to: "/admin", label: "Admin Panel", icon: ShieldCheck }],
  },
];

function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <motion.span
        whileHover={{ rotate: -10, scale: 1.08 }}
        transition={{ type: "spring", stiffness: 400, damping: 12 }}
        className="aurora grid size-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 via-purple-500 to-indigo-500 shadow-md shadow-indigo-500/30"
      >
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="white" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
          <motion.path
            d="M5 12.5l4.5 4.5L19 7.5"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.9, delay: 0.25, ease: EASE_OUT }}
          />
        </svg>
      </motion.span>
      <div className="leading-tight">
        <p className="text-[17px] font-extrabold tracking-tight text-ink">Hazri</p>
        <p className="text-[11px] font-medium text-muted">Smart Attendance</p>
      </div>
    </div>
  );
}

/** Menu groups for whoever is signed in (everything on the offline demo). */
function navFor(role: string | undefined) {
  if (role === "student") return NAV.filter((g) => g.heading === "Student");
  if (role === "faculty") return NAV.filter((g) => g.heading === "Faculty");
  if (role === "admin") return NAV.filter((g) => g.heading !== "Student");
  return NAV;
}

function SidebarContent({ group, onNavigate }: { group: string; onNavigate?: () => void }) {
  const session = getSession();
  const navigate = useNavigate();
  const who = session && session.role !== "student"
    ? { name: session.name, sub: session.role === "admin" ? "Administrator" : `Faculty · ${session.id}` }
    : { name: STUDENT.name, sub: `${STUDENT.roll} · ${STUDENT.section}` };
  const initials = who.name.replace(/^(dr|prof).?s+/i, "").split(/s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const totalDays = daysBetween(SEMESTER.start, SEMESTER.end) || 1;
  const elapsed = Math.min(totalDays, Math.max(0, daysBetween(SEMESTER.start, TODAY)));
  const left = Math.max(0, daysBetween(TODAY, SEMESTER.end));
  return (
    <LayoutGroup id={group}>
      <div className="flex h-full flex-col">
        <div className="px-5 pt-5 pb-6">
          <Logo />
        </div>
        <nav className="flex-1 space-y-6 overflow-y-auto px-3">
          {navFor(session?.role).map((g, gi) => (
            <div key={g.heading}>
              <p className="px-3 pb-2 text-[11px] font-bold tracking-wider text-muted uppercase">{g.heading}</p>
              <div className="space-y-0.5">
                {g.items.map((item, i) => (
                  <motion.div
                    key={item.to}
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.08 + (gi * 5 + i) * 0.04, duration: 0.45, ease: EASE_OUT }}
                  >
                    <NavLink
                      to={item.to}
                      end={item.to === "/"}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        cx(
                          "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-semibold transition-colors",
                          isActive ? "text-primary" : "text-muted hover:bg-surface-2 hover:text-ink",
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <>
                              <motion.span
                                layoutId="nav-pill"
                                className="absolute inset-0 rounded-xl bg-primary-soft"
                                transition={{ type: "spring", stiffness: 450, damping: 36 }}
                              />
                              <motion.span
                                layoutId="nav-bar"
                                className="absolute top-2 bottom-2 -left-3 w-1 rounded-r-full bg-primary"
                                transition={{ type: "spring", stiffness: 450, damping: 36 }}
                              />
                            </>
                          )}
                          <item.icon size={18} className="relative shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-6" />
                          <span className="relative">{item.label}</span>
                        </>
                      )}
                    </NavLink>
                  </motion.div>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="space-y-3 p-4">
          <div className="rounded-2xl border border-line bg-surface-2 p-4">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-ink">{SEMESTER.label}</span>
              <span className="text-muted">
                Week {CURRENT_WEEK + 1}/{SEMESTER.totalWeeks}
              </span>
            </div>
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--ring-track)]">
              <motion.div
                className="aurora h-full rounded-full bg-gradient-to-r from-indigo-500 via-purple-500 to-indigo-500"
                initial={{ width: "0%" }}
                animate={{ width: `${(elapsed / totalDays) * 100}%` }}
                transition={{ duration: 1.4, delay: 0.5, ease: EASE_OUT }}
              />
            </div>
            <p className="mt-2 text-[11.5px] text-muted">Classes end in {left} days</p>
          </div>
          <div className="flex items-center gap-3 rounded-2xl px-2 py-1">
            <Avatar initials={initials} color="linear-gradient(135deg,#6366f1,#a855f7)" size={36} />
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-sm font-bold text-ink">{who.name}</p>
              <p className="truncate text-xs text-muted">{who.sub}</p>
            </div>
            {session && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.9 }}
                onClick={() => {
                  signOut();
                  onNavigate?.();
                  navigate("/login", { replace: true });
                }}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-ink"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut size={16} />
              </motion.button>
            )}
          </div>
        </div>
      </div>
    </LayoutGroup>
  );
}

/** Keeps the page that is animating out rendered with its own route. */
function FrozenOutlet() {
  const outlet = useOutlet();
  const [frozen] = useState(outlet);
  return frozen;
}

export function Layout() {
  const { theme, toggle } = useTheme();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  // Header + sidebar re-render after refreshData(); pages read fresh data on their next visit.
  useDataVersion();
  const { scrollYProgress } = useScroll();
  const progress = useSpring(scrollYProgress, { stiffness: 220, damping: 32, restDelta: 0.001 });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="min-h-screen bg-bg">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[260px] border-r border-line bg-surface lg:block">
        <SidebarContent group="nav-desktop" />
      </aside>

      {/* Mobile drawer — swipe left to close */}
      <AnimatePresence>
        {open && (
          <div key="drawer" className="fixed inset-0 z-50 lg:hidden">
            <motion.div
              className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", stiffness: 380, damping: 38 }}
              drag="x"
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={{ left: 0.6, right: 0 }}
              onDragEnd={(_, info) => {
                if (info.offset.x < -70 || info.velocity.x < -450) setOpen(false);
              }}
              className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] border-r border-line bg-surface shadow-2xl"
            >
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="absolute top-5 right-4 z-10 grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2"
                aria-label="Close menu"
              >
                <X size={18} />
              </button>
              <SidebarContent group="nav-mobile" onNavigate={() => setOpen(false)} />
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className="lg:pl-[260px]">
        <header className="sticky top-0 z-20 border-b border-line bg-bg/80 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8">
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={() => setOpen(true)}
              className="grid size-10 place-items-center rounded-xl border border-line bg-surface text-ink lg:hidden"
              aria-label="Open menu"
            >
              <Menu size={18} />
            </motion.button>
            <div className="lg:hidden">
              <Logo />
            </div>
            <p className="hidden text-sm font-medium text-muted lg:block">
              {getSession() && getSession()!.role !== "student" ? SEMESTER.label : `${STUDENT.program} · ${STUDENT.section} · ${SEMESTER.label}`}
            </p>
            <div className="ml-auto flex items-center gap-2">
              <span
                title={DATA_SOURCE === "api" ? "Connected to the Hazri API" : `Built-in demo data (${DATA_NOTE})`}
                className={cx(
                  "hidden items-center gap-1.5 rounded-xl border px-3 py-2 text-[12px] font-bold md:inline-flex",
                  DATA_SOURCE === "api"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
                )}
              >
                <span className={cx("size-1.5 rounded-full", DATA_SOURCE === "api" ? "live-dot bg-emerald-500" : "bg-amber-500")} />
                {DATA_SOURCE === "api" ? "Live data" : "Demo data"}
              </span>
              <span className="hidden rounded-xl border border-line bg-surface px-3 py-2 text-[13px] font-semibold text-ink sm:inline-block">
                {fmtDate(TODAY, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
              </span>
              <motion.button
                type="button"
                whileTap={{ scale: 0.88 }}
                whileHover={{ scale: 1.05 }}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  toggle({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
                }}
                className="grid size-10 place-items-center overflow-hidden rounded-xl border border-line bg-surface text-ink transition-colors hover:bg-surface-2"
                aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={theme}
                    initial={{ rotate: -90, scale: 0, opacity: 0 }}
                    animate={{ rotate: 0, scale: 1, opacity: 1 }}
                    exit={{ rotate: 90, scale: 0, opacity: 0 }}
                    transition={{ duration: 0.22 }}
                    className="grid place-items-center"
                  >
                    {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
                  </motion.span>
                </AnimatePresence>
              </motion.button>
              <motion.button
                type="button"
                whileHover={{ rotate: [0, -16, 13, -9, 5, 0] }}
                transition={{ duration: 0.6 }}
                onClick={() =>
                  toast(
                    SHORT_SUBJECTS.length
                      ? `Below ${SEMESTER.targetDefault}%: ${SHORT_SUBJECTS.join(", ")}`
                      : "You're above the line in every subject",
                  )
                }
                className="relative hidden size-10 place-items-center rounded-xl border border-line bg-surface text-ink sm:grid"
                aria-label="Notifications"
              >
                <Bell size={18} />
                <span className="absolute top-2.5 right-2.5 flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-rose-400 opacity-75" />
                  <span className="relative inline-flex size-2 rounded-full bg-rose-500 ring-2 ring-[var(--surface)]" />
                </span>
              </motion.button>
            </div>
          </div>
          {/* reading progress */}
          <motion.div
            className="absolute inset-x-0 -bottom-px h-[2px] origin-left bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500"
            style={{ scaleX: progress }}
          />
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          <AnimatePresence mode="wait" onExitComplete={() => window.scrollTo({ top: 0 })}>
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8, transition: { duration: 0.16, ease: "easeIn" } }}
              transition={{ duration: 0.35, ease: EASE_OUT }}
            >
              <FrozenOutlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
