import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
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
            <Route element={<Layout />}>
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
