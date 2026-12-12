import { KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { useData } from "../lib/store";
import { Button, inputClass } from "./ui";

/** Optional own Moodle web-service token (instead of fetching one with the login). */
export default function MoodleTokenSettings() {
  const { showToast } = useData();
  const [has, setHas] = useState(false);
  const [token, setToken] = useState("");

  useEffect(() => {
    api.moodleToken.has().then(setHas);
  }, []);

  async function save() {
    try {
      await api.moodleToken.save(token);
      setHas(!!token.trim());
      setToken("");
      showToast(token.trim() ? "Moodle-Token gespeichert – wird bei der nächsten Synchronisierung genutzt" : "Moodle-Token entfernt");
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  return (
    <div className="space-y-2 px-4 py-3.5">
      <div className="flex items-center gap-2 text-sm font-medium">
        <KeyRound className="h-4 w-4" /> Moodle-Token (optional) {has && <span className="text-xs font-normal text-green-700 dark:text-green-400">gespeichert</span>}
      </div>
      <div className="text-xs text-slate-500 dark:text-neutral-400">
        Ohne Eintrag holt die HWR App den Token mit deiner Anmeldung. Eigenen Token findest du in Moodle unter Profil › Einstellungen ›
        Sicherheitsschlüssel („Moodle mobile web service“). Verschlüsselt auf diesem Gerät gespeichert.
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          className={inputClass}
          type="password"
          autoComplete="off"
          placeholder={has ? "•••••••• (neuen eingeben zum Ersetzen)" : "32-stelliger Token"}
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
        <Button onClick={save} disabled={!token.trim() && !has}>
          {token.trim() ? "Speichern" : "Entfernen"}
        </Button>
      </div>
    </div>
  );
}
