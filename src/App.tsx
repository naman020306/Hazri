import { Suspense, lazy, useEffect, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { MotionConfig, preloadFeatures } from "motion/react";
import { Layout } from "./components/Layout";
import { ToastProvider } from "./lib/toast";
import { registerPage, warmPagesInIdle } from "./lib/pages";
// Pages load on demand: the first screen only downloads its own code.
const page = <K extends string>(path: string, load: () => Promise<Record<K, () => ReactNode>>, name: K) => {
  registerPage(path, load);
  return lazy(() => load().then((m) => ({ default: m[name] as () => ReactNode })));
};
const Dashboard = page("/", () => import("./pages/Dashboard"), "Dashboard");
const HourWise = page("/hourwise", () => import("./pages/HourWise"), "HourWise");
const Planner = page("/planner", () => import("./pages/Planner"), "Planner");
const Calculator = page("/calculator", () => import("./pages/Calculator"), "Calculator");
const Gpa = page("/gpa", () => import("./pages/Gpa"), "Gpa");
const Marks = page("/marks", () => import("./pages/Marks"), "Marks");
const ScanAttendance = page("/scan", () => import("./pages/ScanAttendance"), "ScanAttendance");
const FacultyAnalysis = page("/faculty", () => import("./pages/FacultyAnalysis"), "FacultyAnalysis");
const LiveSession = page("/live", () => import("./pages/LiveSession"), "LiveSession");
const Admin = page("/admin", () => import("./pages/Admin"), "Admin");
const Login = page("/login", () => import("./pages/Login"), "Login");
const MySubjects = page("/subjects", () => import("./pages/MySubjects"), "MySubjects");

function PageLoading() {
  return (
    <div className="grid min-h-[40vh] place-items-center">
      <span className="size-7 animate-spin rounded-full border-2 border-primary/30 border-t-primary" aria-label="Loading" />
    </div>
  );
}

import { ROLE_HOME, ROLE_PAGES, SUBJECTS, getSession, mustSignIn, useDataVersion } from "./data/source";

/** On the API, everything needs a sign-in, and each role only reaches its own pages. */
function RequireSignIn({ children }: { children: ReactNode }) {
  useDataVersion(); // re-check after sign-in / sign-out
  const { pathname } = useLocation();
  if (mustSignIn()) return <Navigate to="/login" replace state={{ from: pathname }} />;
  const s = getSession();
  if (s && !ROLE_PAGES[s.role].includes(pathname)) return <Navigate to={ROLE_HOME[s.role]} replace />;
  // A student's pages are built from their own subjects: add at least one first.
  // (A timetable is optional: subjects with only "classes held so far" still work.)
  if (s?.role === "student" && !["/subjects", "/calculator", "/gpa"].includes(pathname) && SUBJECTS.length === 0) {
    return <Navigate to="/subjects" replace />;
  }
  return <>{children}</>;
}

export function App() {
  // motion fetches its layout/drag code lazily; grab it now so the first
  // sliding pill or drag isn't missed.
  useEffect(() => {
    preloadFeatures().catch(() => {});
  }, []);
  // After sign-in (not on the login page), fetch the rest of that role's pages in idle time.
  const version = useDataVersion();
  const role = getSession()?.role;
  useEffect(() => {
    if (role) warmPagesInIdle(ROLE_PAGES[role]);
  }, [role, version]);

  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <BrowserRouter>
          <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="login" element={<Login />} />
            <Route
              element={
                <RequireSignIn>
                  <Layout />
                </RequireSignIn>
              }
            >
              <Route index element={<Dashboard />} />
              <Route path="hourwise" element={<HourWise />} />
              <Route path="planner" element={<Planner />} />
              <Route path="calculator" element={<Calculator />} />
              <Route path="gpa" element={<Gpa />} />
              <Route path="marks" element={<Marks />} />
              <Route path="scan" element={<ScanAttendance />} />
              <Route path="faculty" element={<FacultyAnalysis />} />
              <Route path="live" element={<LiveSession />} />
              <Route path="admin" element={<Admin />} />
              <Route path="subjects" element={<MySubjects />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </MotionConfig>
  );
}
