import { Bot, CheckCircle2, KeyRound, Loader2, Server, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import {
  AI_MODELS,
  AI_PROVIDERS,
  CUSTOM_PRESETS,
  DEFAULT_AI_MODEL,
  PROVIDER_MODELS,
  defaultModelForProvider,
  detectAiProvider,
  type AiMode,
  type AiProvider,
} from "../lib/ai";
import { api, errorMessage } from "../lib/api";
import { useData } from "../lib/store";
import { Button, Segmented, cx, inputClass } from "./ui";

const PROVIDER_PRIVACY_NAME: Record<AiProvider, string> = {
  gemini: "Google Gemini",
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI",
  custom: "den konfigurierten KI-Anbieter",
};

function resolveProvider(raw: string | undefined, model: string | undefined): AiProvider {
  if (raw === "gemini" || raw === "anthropic" || raw === "openai" || raw === "custom") return raw;
  if (model && /^gemini-/i.test(model)) return "gemini";
  if (model && /^(?:gpt-|o[134](?:-|$))/i.test(model)) return "openai";
  return "anthropic";
}

/** Settings › KI: how HWR App reaches AI (off / own server / own API key) and which provider/model it uses. */
export default function AiSettings() {
  const { settings, updateSetting, showToast } = useData();
  const localCfg: { url?: string; model?: string } = (() => {
    try {
      return JSON.parse(settings.ai_local || "{}");
    } catch {
      return {};
    }
  })();
  const saveLocal = (v: { url?: string; model?: string }) =>
    void updateSetting("ai_local", v.url && v.model ? JSON.stringify(v) : v.url || v.model ? JSON.stringify(v) : "");

  const mode = (settings.ai_mode ?? "off") as AiMode;
  const provider: AiProvider = mode === "server" ? "anthropic" : resolveProvider(settings.ai_provider, settings.ai_model);
  const providerMeta = AI_PROVIDERS.find((p) => p.id === provider) ?? AI_PROVIDERS[0];
  const presets = provider === "custom" ? [] : PROVIDER_MODELS[provider];
  const currentModel = settings.ai_model?.trim() || (mode === "server" ? DEFAULT_AI_MODEL : defaultModelForProvider(provider));
  const isCustomModel = provider !== "custom" && !presets.some((m) => m.id === currentModel);

  const [serverStatus, setServerStatus] = useState<{ available: boolean; reason?: string } | null>(null);
  const [hasKey, setHasKey] = useState(false);
  const [key, setKey] = useState("");
  const [customModelOpen, setCustomModelOpen] = useState(false);
  const [modelDraft, setModelDraft] = useState(currentModel);
  const [baseUrlDraft, setBaseUrlDraft] = useState(settings.ai_base_url ?? "");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api.ai.hasKey().then(setHasKey);
  }, []);

  useEffect(() => {
    if (mode === "server") api.ai.serverStatus().then(setServerStatus);
  }, [mode]);

  useEffect(() => {
    setModelDraft(currentModel);
  }, [currentModel]);

  useEffect(() => {
    setBaseUrlDraft(settings.ai_base_url ?? "");
  }, [settings.ai_base_url]);

  async function change(settingKey: string, value: string) {
    try {
      await updateSetting(settingKey, value);
      setTestResult(null);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function selectProvider(next: AiProvider) {
    try {
      await updateSetting("ai_provider", next);
      const nextPresets = next === "custom" ? [] : PROVIDER_MODELS[next];
      if (!nextPresets.some((m) => m.id === settings.ai_model)) {
        await updateSetting("ai_model", defaultModelForProvider(next));
      }
      setCustomModelOpen(false);
      setTestResult(null);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function saveKey() {
    try {
      const trimmed = key.trim();
      await api.ai.saveKey(trimmed);
      setHasKey(!!trimmed);
      setKey("");
      if (trimmed) {
        const detected = detectAiProvider(trimmed);
        if (detected && (detected.provider !== provider || (detected.baseUrl && !settings.ai_base_url))) {
          await updateSetting("ai_provider", detected.provider);
          await updateSetting("ai_model", detected.model);
          if (detected.baseUrl) await updateSetting("ai_base_url", detected.baseUrl);
          const detectedLabel = AI_PROVIDERS.find((p) => p.id === detected.provider)?.label ?? detected.provider;
          showToast(`API-Schlüssel gespeichert (${detectedLabel} erkannt)`);
          setTestResult(null);
          return;
        }
      }
      showToast(trimmed ? "API-Schlüssel verschlüsselt auf diesem Gerät gespeichert" : "API-Schlüssel entfernt");
      setTestResult(null);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function applyCustomPreset(preset: (typeof CUSTOM_PRESETS)[number]) {
    try {
      await updateSetting("ai_provider", "custom");
      await updateSetting("ai_base_url", preset.baseUrl);
      await updateSetting("ai_model", preset.model);
      setBaseUrlDraft(preset.baseUrl);
      setModelDraft(preset.model);
      setTestResult(null);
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
          KI sortiert dein Postfach, schreibt Kurz-Zusammenfassungen, ordnet Kursunterlagen nach Themen und erstellt Lernpläne (Gemini, Claude,
          OpenAI oder beliebige OpenAI-kompatible API). Ohne KI arbeitet die HWR App mit eigenen Regeln weiter.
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
        <div className="space-y-3">
          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-neutral-300">Anbieter</span>
            <Segmented<AiProvider>
              value={provider}
              onChange={(v) => void selectProvider(v)}
              options={AI_PROVIDERS.map((p) => ({ value: p.id, label: p.label }))}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              <KeyRound className="h-4 w-4" /> {providerMeta.label}-API-Schlüssel{" "}
              {hasKey && <span className="text-xs font-normal text-green-700 dark:text-green-400">gespeichert</span>}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                className={inputClass}
                type="password"
                autoComplete="off"
                placeholder={hasKey ? "•••••••• (neuen Schlüssel eingeben zum Ersetzen)" : providerMeta.placeholder}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              <Button onClick={saveKey} disabled={!key.trim() && !hasKey}>
                {key.trim() ? "Speichern" : "Entfernen"}
              </Button>
            </div>
            <div className="text-xs text-slate-500 dark:text-neutral-400">
              Bleibt verschlüsselt auf diesem Gerät und wird nicht synchronisiert. Quelle: {providerMeta.hint}. Bekannte Schlüsselformate (
              <code>AIza…</code>, <code>sk-ant-…</code>, <code>sk-…</code>, <code>sk-or-…</code>, <code>gsk_…</code>) werden beim Speichern
              automatisch erkannt.
            </div>
          </div>

          {provider === "custom" && (
            <div className="space-y-2 rounded-2xl bg-slate-900/[0.03] p-3 dark:bg-white/5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-neutral-300">Vorlagen:</span>
                {CUSTOM_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => void applyCustomPreset(p)}
                    className="rounded-lg bg-slate-900/5 px-2 py-1 text-xs font-medium hover:bg-slate-900/10 dark:bg-white/10 dark:hover:bg-white/15"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">API-Basis-URL (OpenAI-kompatibel)</span>
                <input
                  className={inputClass}
                  placeholder="https://openrouter.ai/api/v1"
                  value={baseUrlDraft}
                  onChange={(e) => setBaseUrlDraft(e.target.value)}
                  onBlur={() => {
                    const trimmed = baseUrlDraft.trim();
                    if (trimmed !== (settings.ai_base_url ?? "")) void change("ai_base_url", trimmed);
                  }}
                />
              </label>
            </div>
          )}
        </div>
      )}

      {mode !== "off" && (
        <>
          {mode === "server" ? (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Modell</span>
              <select className={inputClass} value={currentModel} onChange={(e) => change("ai_model", e.target.value)}>
                {AI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          ) : provider === "custom" ? (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Modell-ID</span>
              <input
                className={inputClass}
                placeholder="z. B. google/gemini-4-hydrogen oder llama-3.3-70b-versatile"
                value={modelDraft}
                onChange={(e) => setModelDraft(e.target.value)}
                onBlur={() => {
                  const trimmed = modelDraft.trim();
                  if (trimmed && trimmed !== settings.ai_model) void change("ai_model", trimmed);
                }}
              />
            </label>
          ) : (
            <div className="space-y-2">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Modell</span>
                <select
                  className={inputClass}
                  value={isCustomModel || customModelOpen ? "__custom__" : currentModel}
                  onChange={(e) => {
                    if (e.target.value === "__custom__") {
                      setCustomModelOpen(true);
                    } else {
                      setCustomModelOpen(false);
                      void change("ai_model", e.target.value);
                    }
                  }}
                >
                  {presets.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  <option value="__custom__">Eigenes Modell…</option>
                </select>
              </label>
              {(isCustomModel || customModelOpen) && (
                <input
                  className={inputClass}
                  placeholder={`Modell-ID, z. B. ${defaultModelForProvider(provider)}`}
                  value={modelDraft}
                  onChange={(e) => setModelDraft(e.target.value)}
                  onBlur={() => {
                    const trimmed = modelDraft.trim();
                    if (trimmed && trimmed !== settings.ai_model) void change("ai_model", trimmed);
                  }}
                />
              )}
            </div>
          )}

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
              Für die KI-Funktionen werden Inhalte (E-Mails, Textauszüge deiner Unterlagen) an {PROVIDER_PRIVACY_NAME[provider]} gesendet – nur wenn
              du eine KI-Funktion startest oder die automatische Einordnung einschaltest. Je nach Anbieter können API-Kosten entstehen.
            </span>
          </div>
        </>
      )}
      <div className="space-y-1 border-t border-slate-900/5 pt-3 dark:border-white/5">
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
