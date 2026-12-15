import { Download, Upload } from "lucide-react";
import { useRef } from "react";
import { api, errorMessage } from "../lib/api";
import { makeBackup, parseBackup } from "../lib/backup";
import { useData } from "../lib/store";
import { Button } from "./ui";

/** Local JSON backup: study plans, notes, exams and configuration – export and import with schema check. */
export default function BackupSettings() {
  const { settings, updateSetting, showToast, reload } = useData();
  const input = useRef<HTMLInputElement>(null);

  async function exportJson() {
    try {
      const backup = makeBackup(settings, await api.exams());
      const name = `HWR-App-Backup-${backup.exportedAt.slice(0, 10)}.json`;
      const r = await api.saveText(JSON.stringify(backup, null, 2), name, "application/json");
      if (r) showToast(r.message);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function importJson(file: File) {
    try {
      const { backup, ignored } = parseBackup(await file.text());
      const n = Object.keys(backup.settings).length;
      if (!window.confirm(`Sicherung vom ${backup.exportedAt.slice(0, 10) || "?"} wiederherstellen? ${n} Einstellungen und ${backup.exams.length} Prüfung(en) ersetzen die aktuellen Werte.`)) return;
      for (const [k, v] of Object.entries(backup.settings)) await updateSetting(k, v);
      for (const e of await api.exams()) if (e.id != null) await api.deleteExam(e.id);
      for (const e of backup.exams) await api.saveExam(e);
      await reload();
      showToast(`Sicherung wiederhergestellt${ignored.length ? ` (${ignored.length} unbekannte Einträge ignoriert)` : ""}`);
    } catch (e) {
      showToast(`Import fehlgeschlagen: ${errorMessage(e)}`);
    }
  }

  return (
    <div className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="text-sm font-medium">Lokale Sicherung (JSON)</div>
        <div className="text-xs text-slate-500 dark:text-neutral-400">Lernpläne mit Notizen, Prüfungen, Ordner, Regeln und Einstellungen – ohne Passwörter</div>
      </div>
      <div className="flex shrink-0 gap-2 sm:w-72">
        <Button className="flex-1" onClick={exportJson}>
          <Download className="h-4 w-4" /> Exportieren
        </Button>
        <Button className="flex-1" onClick={() => input.current?.click()}>
          <Upload className="h-4 w-4" /> Importieren
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void importJson(f);
          }}
        />
      </div>
    </div>
  );
}
