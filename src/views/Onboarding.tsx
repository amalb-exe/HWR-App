import { CalendarDays, Loader2, Lock, ShieldCheck } from "lucide-react";
import { requestNotificationPermission } from "../core/notify";
import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../lib/api";
import type { AuthStatus } from "../core/types";
import { Button, inputClass } from "../components/ui";
import { IS_MOBILE, IS_WEB } from "../lib/platform";

export default function Onboarding({ onDone }: { onDone: (a: AuthStatus) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    try {
      const notice = sessionStorage.getItem("unimanager-notice");
      sessionStorage.removeItem("unimanager-notice");
      return notice;
    } catch {
      return null;
    }
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const status = await api.login(username, password);
      setPassword("");
      // Notifications are optional; the app works without them.
      await requestNotificationPermission();
      onDone(status);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-bg pt-safe pb-safe flex h-full items-center justify-center overflow-y-auto px-4">
      <form onSubmit={submit} className="glass animate-fade-up w-full max-w-md rounded-3xl p-7">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-violet-600 text-white shadow-lg">
            <CalendarDays className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Willkommen bei UniManager</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-neutral-400">
            Stundenplan, Aufgaben, Unterlagen und Hinweise aus deinen E-Mails an einem Ort – für die HWR Berlin (FB2).
          </p>
        </div>

        <label className="mb-1 block text-sm font-medium">HWR-Benutzername</label>
        <input
          className={inputClass}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="s_nachname00"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />
        <label className="mb-1 mt-4 block text-sm font-medium">Kennwort</label>
        <input
          className={inputClass}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />

        {error && <div className="mt-4 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</div>}

        <Button type="submit" variant="primary" className="mt-6 w-full py-2.5" disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
          {busy ? "Anmeldung wird geprüft …" : "Anmelden"}
        </Button>

        <div className="mt-5 flex gap-2 text-xs text-slate-500 dark:text-neutral-400">
          <ShieldCheck className="h-4 w-4 shrink-0 text-green-600" />
          {IS_WEB ? (
            <span>
              Deine Zugangsdaten werden in diesem Browser mit AES-GCM verschlüsselt gespeichert (nicht exportierbarer Schlüssel). Anfragen
              an Moodle und Webmail laufen über das UniManager-Relay, das nur Sitzungs-Cookies im Arbeitsspeicher hält und keine
              Kennwörter speichert. Nutze die Web-Version nur auf eigenen Geräten.
            </span>
          ) : (
            <span>
              Deine Zugangsdaten werden nur im {IS_MOBILE ? "iOS-Schlüsselbund" : "Windows-Anmeldeinformationsspeicher"} gespeichert
              und ausschließlich an moodle.hwr-berlin.de und den HWR-Mailserver gesendet.
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
