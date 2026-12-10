import { CirclePlay } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { useData } from "../lib/store";
import { Button, inputClass } from "./ui";

/** Settings › Lernvideos: optional YouTube Data API key for concrete video suggestions in study plans. */
export default function VideoSettings() {
  const { showToast } = useData();
  const [has, setHas] = useState(false);
  const [key, setKey] = useState("");

  useEffect(() => {
    api.videos.hasYoutubeKey().then(setHas);
  }, []);

  async function save() {
    try {
      await api.videos.saveYoutubeKey(key);
      setHas(!!key.trim());
      setKey("");
      showToast(key.trim() ? "YouTube-Schlüssel gespeichert" : "YouTube-Schlüssel entfernt");
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  return (
    <div className="space-y-2 p-4">
      <div className="flex items-start gap-2 text-sm text-slate-600 dark:text-neutral-300">
        <CirclePlay className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
        <span>
          Lernpläne verlinken zu jedem Thema Such-Links für YouTube und Studyflix, über den UniManager-Server passende Studyflix-Videos und
          mit KI zusätzlich Treffer aus der Websuche. Mit einem eigenen YouTube-API-Schlüssel (Google Cloud › YouTube Data API v3) erscheinen
          auch konkrete YouTube-Videos.
        </span>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          className={inputClass}
          type="password"
          autoComplete="off"
          placeholder={has ? "•••••••• (gespeichert – neuen eingeben zum Ersetzen)" : "YouTube-API-Schlüssel (optional, AIza…)"}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <Button onClick={save} disabled={!key.trim() && !has}>
          {key.trim() ? "Speichern" : "Entfernen"}
        </Button>
      </div>
      <div className="text-xs text-slate-500 dark:text-neutral-400">Bleibt verschlüsselt auf diesem Gerät.</div>
    </div>
  );
}
