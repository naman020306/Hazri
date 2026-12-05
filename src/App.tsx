import { useEffect, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { MotionConfig, preloadFeatures } from "motion/react";
import { Layout } from "./components/Layout";
import { ToastProvider } from "./lib/toast";
import { Dashboard } from "./pages/Dashboard";
import { HourWise } from "./pages/HourWise";
import { Planner } from "./pages/Planner";
import { Calculator } from "./pages/Calculator";
import { Marks } from "./pages/Marks";
import { ScanAttendance } from "./pages/ScanAttendance";
import { FacultyAnalysis } from "./pages/FacultyAnalysis";
import { LiveSession } from "./pages/LiveSession";
import { Admin } from "./pages/Admin";
import { Login } from "./pages/Login";
import { ROLE_HOME, ROLE_PAGES, getSession, mustSignIn, useDataVersion } from "./data/source";

/** On the API, everything needs a sign-in, and each role only reaches its own pages. */
function RequireSignIn({ children }: { children: ReactNode }) {
  useDataVersion(); // re-check after sign-in / sign-out
  const { pathname } = useLocation();
  if (mustSignIn()) return <Navigate to="/login" replace state={{ from: pathname }} />;
  const s = getSession();
  if (s && !ROLE_PAGES[s.role].includes(pathname)) return <Navigate to={ROLE_HOME[s.role]} replace />;
  return <>{children}</>;
}

export function App() {
  // motion fetches its layout/drag code lazily; grab it now so the first
  // sliding pill or drag isn't missed.
  useEffect(() => {
    preloadFeatures().catch(() => {});
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <BrowserRouter>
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
              <Route path="marks" element={<Marks />} />
              <Route path="scan" element={<ScanAttendance />} />
              <Route path="faculty" element={<FacultyAnalysis />} />
              <Route path="live" element={<LiveSession />} />
              <Route path="admin" element={<Admin />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </MotionConfig>
  );
}
