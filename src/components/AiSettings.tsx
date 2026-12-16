import { Bot, CheckCircle2, KeyRound, Loader2, Server, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { AI_MODELS, DEFAULT_AI_MODEL, type AiMode } from "../lib/ai";
import { api, errorMessage } from "../lib/api";
import { useData } from "../lib/store";
import { Button, Segmented, cx, inputClass } from "./ui";

/** Settings › KI: how HWR App reaches Claude (off / own server / own API key) and which model it uses. */
export default function AiSettings() {
  const { settings, updateSetting, showToast } = useData();
  const localCfg: { url?: string; model?: string } = (() => {
    try {
      return JSON.parse(settings.ai_local || "{}");
    } catch {
      return {};
    }
  })();
  const saveLocal = (v: { url?: string; model?: string }) => void updateSetting("ai_local", v.url && v.model ? JSON.stringify(v) : v.url || v.model ? JSON.stringify(v) : "");
  const mode = (settings.ai_mode ?? "off") as AiMode;
  const [serverStatus, setServerStatus] = useState<{ available: boolean; reason?: string } | null>(null);
  const [hasKey, setHasKey] = useState(false);
  const [key, setKey] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api.ai.hasKey().then(setHasKey);
  }, []);

  useEffect(() => {
    if (mode === "server") api.ai.serverStatus().then(setServerStatus);
  }, [mode]);

  async function change(key: string, value: string) {
    try {
      await updateSetting(key, value);
      setTestResult(null);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function saveKey() {
    try {
      await api.ai.saveKey(key);
      setHasKey(!!key.trim());
      setKey("");
      showToast(key.trim() ? "API-Schlüssel verschlüsselt auf diesem Gerät gespeichert" : "API-Schlüssel entfernt");
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function test() {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult({ ok: true, text: await api.ai.test() });
    } catch (e) {
      setTestResult({ ok: false, text: errorMessage(e) });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-start gap-2">
        <Bot className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
        <div className="text-sm text-slate-600 dark:text-neutral-300">
          Claude sortiert dein Postfach, schreibt Kurz-Zusammenfassungen, ordnet Kursunterlagen nach Themen und erstellt Lernpläne. Ohne KI
          arbeitet die HWR App mit eigenen Regeln weiter.
        </div>
      </div>

      <Segmented<AiMode>
        value={mode}
        onChange={(v) => change("ai_mode", v)}
        options={[
          { value: "off", label: "Aus" },
          { value: "server", label: "Über Server" },
          { value: "key", label: "Eigener Schlüssel" },
        ]}
      />

      {mode === "server" && (
        <div className="space-y-1 rounded-2xl bg-slate-900/[0.03] p-3 text-sm dark:bg-white/5">
          <div className="flex items-center gap-2 font-medium">
            <Server className="h-4 w-4" /> HWR-App-Server
          </div>
          {serverStatus == null ? (
            <div className="flex items-center gap-2 text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> prüfe …
            </div>
          ) : serverStatus.available ? (
            <div className="text-green-700 dark:text-green-400">KI auf dem Server verfügbar.</div>
          ) : (
            <div className="text-red-600 dark:text-red-400">{serverStatus.reason ?? "KI auf dem Server nicht verfügbar."}</div>
          )}
          <div className="text-xs text-slate-500 dark:text-neutral-400">
            Einrichtung auf dem Server-Rechner: <code>ant auth login</code> ausführen oder <code>ANTHROPIC_API_KEY</code> in <code>.env</code>{" "}
            eintragen. Nutzbar von allen Geräten, auf denen der Geräte-Sync aktiv ist.
          </div>
        </div>
      )}

      {mode === "key" && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <KeyRound className="h-4 w-4" /> Claude-API-Schlüssel {hasKey && <span className="text-xs font-normal text-green-700 dark:text-green-400">gespeichert</span>}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              className={inputClass}
              type="password"
              autoComplete="off"
              placeholder={hasKey ? "•••••••• (neuen Schlüssel eingeben zum Ersetzen)" : "sk-ant-…"}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
            <Button onClick={saveKey} disabled={!key.trim() && !hasKey}>
              {key.trim() ? "Speichern" : "Entfernen"}
            </Button>
          </div>
          <div className="text-xs text-slate-500 dark:text-neutral-400">
            Bleibt verschlüsselt auf diesem Gerät und wird nicht mit anderen Geräten synchronisiert. Schlüssel gibt es in der Claude Console
            (console.anthropic.com).
          </div>
        </div>
      )}

      {mode !== "off" && (
        <>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Modell</span>
            <select className={inputClass} value={settings.ai_model ?? DEFAULT_AI_MODEL} onChange={(e) => change("ai_model", e.target.value)}>
              {AI_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-blue-600"
              checked={settings.ai_auto === "1"}
              onChange={(e) => change("ai_auto", e.target.checked ? "1" : "")}
            />
            Neue E-Mails nach jeder Synchronisierung automatisch einordnen und zusammenfassen
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={test} disabled={testing}>
              {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Verbindung testen
            </Button>
            {testResult && (
              <span className={cx("text-sm", testResult.ok ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400")}>{testResult.text}</span>
            )}
          </div>

          <div className="flex gap-2 rounded-2xl bg-amber-400/10 p-3 text-xs text-amber-900 dark:text-amber-200">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              Für die KI-Funktionen werden Inhalte (E-Mails, Textauszüge deiner Unterlagen) an die Claude-API von Anthropic gesendet – nur wenn du
              eine KI-Funktion startest oder die automatische Einordnung einschaltest. Jede Anfrage verursacht API-Kosten.
            </span>
          </div>
        </>
      )}
      <div className="space-y-1 border-t border-slate-900/5 dark:border-white/5 pt-3">
        <div className="text-sm font-medium">Lokale KI für den Skript-Copilot (Ollama, optional)</div>
        <p className="text-xs text-slate-500">Skripte verlassen das Gerät nicht. Voraussetzung: „ollama serve“ läuft auf diesem Rechner und erlaubt die App-Herkunft (OLLAMA_ORIGINS).</p>
        <div className="flex flex-wrap gap-2">
          <input className={cx(inputClass, "flex-1")} placeholder="http://localhost:11434" defaultValue={localCfg.url ?? ""} onBlur={(e) => saveLocal({ ...localCfg, url: e.target.value.trim() })} />
          <input className={cx(inputClass, "w-40")} placeholder="Modell, z. B. llama3.1" defaultValue={localCfg.model ?? ""} onBlur={(e) => saveLocal({ ...localCfg, model: e.target.value.trim() })} />
        </div>
      </div>
    </div>
  );
}
