import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { api } from "./lib/api";
import { DataProvider } from "./lib/store";
import type { AuthStatus } from "./core/types";
import Layout, { type ViewId } from "./components/Layout";
import Onboarding from "./views/Onboarding";
import Dashboard from "./views/Dashboard";
import Timetable from "./views/Timetable";
import Inbox from "./views/Inbox";
import StudyPlanView from "./views/StudyPlan";
import Tasks from "./views/Tasks";
import Documents from "./views/Documents";
import Exams from "./views/Exams";
import SettingsView from "./views/Settings";
import Setup, { clearSharedCourseParam, sharedCourseFromUrl } from "./views/Setup";

export default function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [setupDone, setSetupDone] = useState<boolean | null>(null);
  const [view, setView] = useState<ViewId>("timetable");

  useEffect(() => {
    // Auto-login: credentials and the cached timetable are stored locally, so the app opens
    // straight into the (offline-available) timetable and refreshes in the background.
    Promise.all([api.authStatus(), api.settings()])
      .then(async ([a, s]) => {
        setAuth(a);
        const done = s.setup_done === "1";
        setSetupDone(done);
        // A course shared by a friend (?kurs=…) while already set up: offer to switch.
        const shared = sharedCourseFromUrl();
        if (a.loggedIn && done && shared) {
          if (shared.icsUrl !== s.timetable_ics_url && window.confirm(`Stundenplan „${shared.label}“ aus dem geteilten Link übernehmen?`)) {
            await api.saveTimetableSource({ url: shared.icsUrl, data: null, fileName: null, label: shared.label, filter: [] });
          }
          clearSharedCourseParam();
        }
      })
      .catch(() => {
        setAuth({ loggedIn: false, username: null, mailOk: null });
        setSetupDone(false);
      });
  }, []);

  if (!auth || setupDone === null) {
    return (
      <div className="app-bg flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    );
  }

  if (!auth.loggedIn) {
    return <Onboarding onDone={(a) => setAuth(a)} />;
  }

  if (!setupDone) {
    return <Setup onDone={() => setSetupDone(true)} />;
  }

  return (
    <DataProvider>
      <Layout view={view} onNavigate={setView}>
        {view === "dashboard" && <Dashboard onNavigate={setView} />}
        {view === "timetable" && <Timetable onNavigate={setView} />}
        {view === "inbox" && <Inbox />}
        {view === "tasks" && <Tasks />}
        {view === "documents" && <Documents />}
        {view === "study" && <StudyPlanView />}
        {view === "exams" && <Exams />}
        {view === "settings" && (
          <SettingsView
            username={auth.username}
            onLoggedOut={() => {
              setView("timetable");
              setSetupDone(false);
              setAuth({ loggedIn: false, username: null, mailOk: null });
            }}
          />
        )}
      </Layout>
    </DataProvider>
  );
}
