import { AlarmClock, ArrowLeft, ArrowRight, CalendarCheck, CheckCircle2, GraduationCap, KeyRound, Loader2 } from "lucide-react";
import { useState } from "react";
import TimetableImport from "../components/TimetableImport";
import { Button, cx, inputClass } from "../components/ui";
import { DEFAULT_RULES, LEAD_PRESETS } from "../core/alarm";
import { normalizeIcsUrl } from "../core/icsImport";
import { detectAiProvider, isValidAiKey } from "../lib/ai";
import { api, errorMessage, type TimetableSource } from "../lib/api";

/** Reads a course shared via `?kurs=<ics>&name=<label>` (see api.shareCourse). */
export function sharedCourseFromUrl(): { icsUrl: string; label: string } | null {
  try {
    const p = new URLSearchParams(window.location.search);
    const raw = p.get("kurs");
    if (!raw) return null;
    return { icsUrl: normalizeIcsUrl(raw), label: p.get("name")?.slice(0, 80) || "Geteilter Stundenplan" };
  } catch {
    return null;
  }
}

export function clearSharedCourseParam(): void {
  const u = new URL(window.location.href);
  if (!u.searchParams.has("kurs")) return;
  u.searchParams.delete("kurs");
  u.searchParams.delete("name");
  window.history.replaceState(null, "", u.pathname + (u.search ? u.search : "") + u.hash);
}

const STEPS = ["Stundenplan", "Moodle", "Schlüssel", "Wecker", "Fertig"] as const;

/** First-run wizard after the login: timetable (.ics), personal Moodle calendar URL, lecture alarm. */
export default function Setup({ onDone }: { onDone: () => void }) {
  const shared = sharedCourseFromUrl();
  const [step, setStep] = useState(0);
  const [source, setSource] = useState<TimetableSource | null>(null);
  const initialSource: TimetableSource | null = shared ? { url: shared.icsUrl, data: null, fileName: null, label: shared.label, filter: [] } : null;
  const [alarmOn, setAlarmOn] = useState(false);
  const [aiKey, setAiKey] = useState("");
  const [moodleToken, setMoodleToken] = useState("");
  const [lead, setLead] = useState(DEFAULT_RULES.leadMin);
  const [calUrl, setCalUrl] = useState("");
  const [calState, setCalState] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function testCalendar(): Promise<boolean> {
    if (!calUrl.trim()) return true;
    setTesting(true);
    try {
      const n = await api.testCalendarUrl(calUrl);
      setCalState({ ok: true, text: `Verbunden – ${n} Termin${n === 1 ? "" : "e"} gefunden.` });
      return true;
    } catch (e) {
      setCalState({ ok: false, text: errorMessage(e) });
      return false;
    } finally {
      setTesting(false);
    }
  }

  async function finish() {
    setSaving(true);
    setError(null);
    try {
      if (source) await api.saveTimetableSource(source);
      await api.setSetting("moodle_calendar_url", calUrl.trim());
      await api.alarm.save({ ...DEFAULT_RULES, enabled: alarmOn, leadMin: lead });
      if (aiKey.trim()) {
        await api.ai.saveKey(aiKey);
        const detected = detectAiProvider(aiKey);
        if (detected) {
          await api.setSetting("ai_provider", detected.provider);
          await api.setSetting("ai_model", detected.model);
          if (detected.baseUrl) await api.setSetting("ai_base_url", detected.baseUrl);
        }
        await api.setSetting("ai_mode", "key");
      }
      if (moodleToken.trim()) await api.moodleToken.save(moodleToken);
      await api.setSetting("setup_done", "1");
      clearSharedCourseParam();
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function next() {
    if (step === 1 && !(await testCalendar())) return;
    if (step === 2) {
      // Validate the formats before going on (the values are saved at the end).
      try {
        if (aiKey.trim() && !isValidAiKey(aiKey)) throw new Error("Der KI-Schlüssel muss mindestens 8 Zeichen ohne Leerzeichen haben.");
        if (moodleToken.trim() && !/^[0-9a-f]{32}$/i.test(moodleToken.trim())) throw new Error("Ein Moodle-Token besteht aus 32 Zeichen (0–9, a–f).");
        setError(null);
      } catch (e) {
        setError(errorMessage(e));
        return;
      }
    }
    if (step < STEPS.length - 1) setStep(step + 1);
    else await finish();
  }

  return (
    <div className="app-bg flex h-full flex-col overflow-y-auto overflow-x-hidden pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="glass animate-fade-up m-auto w-[min(100%-24px,540px)] min-w-0 rounded-2xl p-5 sm:p-7">
        <ol className="mb-6 flex min-w-0 items-center gap-1.5 text-xs font-medium">
          {STEPS.map((s, i) => (
            <li key={s} className={cx("flex min-w-0 items-center gap-1.5", i < STEPS.length - 1 && "flex-1")}>
              <span
                className={
                  i <= step
                    ? "flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white"
                    : "flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900/10 text-slate-500 dark:bg-white/10"
                }
              >
                {i + 1}
              </span>
              {/* Only the current step is labelled on phones; all labels from sm up. */}
              <span className={cx("truncate", i === step ? "" : "hidden text-slate-500 sm:inline dark:text-neutral-400")}>{s}</span>
              {i < STEPS.length - 1 && <span className="h-px flex-1 bg-slate-900/10 dark:bg-white/10" />}
            </li>
          ))}
        </ol>

        {step === 0 && (
          <>
            <h1 className="mb-1 flex items-center gap-2 text-xl font-semibold">
              <GraduationCap className="h-5 w-5 text-blue-600" /> Dein Stundenplan
            </h1>
            <p className="mb-4 text-sm text-slate-500 dark:text-neutral-400">
              Füge den Kalender-Link deines Kurses ein (bleibt automatisch aktuell) oder lade eine .ics-Datei hoch. Enthält die Datei mehrere
              Kurse, kannst du deinen auswählen.
              {shared && " Der Link deines Freundes ist schon eingetragen."}
            </p>
            <TimetableImport initial={initialSource} onChange={setSource} />
          </>
        )}

        {step === 1 && (
          <>
            <h1 className="mb-1 flex items-center gap-2 text-xl font-semibold">
              <CalendarCheck className="h-5 w-5 text-blue-600" /> Dein Moodle-Kalender <span className="text-sm font-normal text-slate-400">(optional)</span>
            </h1>
            <p className="mb-4 text-sm text-slate-500 dark:text-neutral-400">
              Damit erscheinen Abgaben und Termine aus Moodle unter Aufgaben. In Moodle: <b>Kalender › Kalender exportieren</b> → „Alle“ und
              „Kürzlich und nächste 60 Tage“ → <b>Kalender-URL abfragen</b> und die URL hier einfügen. Sie bleibt nur auf diesem Gerät und wird
              beim Teilen nie mitgeschickt.
            </p>
            <input
              className={inputClass}
              placeholder="https://moodle.hwr-berlin.de/calendar/export_execute.php?userid=…&authtoken=…"
              value={calUrl}
              onChange={(e) => {
                setCalUrl(e.target.value);
                setCalState(null);
              }}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
            <div className="mt-2 flex items-center gap-2">
              <Button onClick={testCalendar} disabled={!calUrl.trim() || testing}>
                {testing && <Loader2 className="h-4 w-4 animate-spin" />} Verbindung testen
              </Button>
              {calState && <span className={calState.ok ? "text-sm text-green-700 dark:text-green-400" : "text-sm text-red-600 dark:text-red-400"}>{calState.text}</span>}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h1 className="mb-1 flex items-center gap-2 text-xl font-semibold">
              <KeyRound className="h-5 w-5 text-blue-600" /> Eigene Schlüssel <span className="text-sm font-normal text-slate-400">(optional)</span>
            </h1>
            <p className="mb-4 text-sm text-slate-500 dark:text-neutral-400">
              Beides bleibt verschlüsselt auf diesem Gerät und kann jederzeit unter Einstellungen geändert werden.
            </p>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">KI-API-Schlüssel</span>
              <input
                className={inputClass}
                type="password"
                autoComplete="off"
                placeholder="AIza…, sk-ant-…, sk-…"
                value={aiKey}
                onChange={(e) => setAiKey(e.target.value)}
              />
              <span className="mt-1 block text-xs text-slate-500 dark:text-neutral-400">
                Unterstützt Gemini (aistudio.google.com/apikey), Claude, OpenAI und kompatible APIs. Ohne Schlüssel arbeitet die App mit
                eingebauten Regeln.
              </span>
            </label>
            <label className="mt-4 block">
              <span className="mb-1 block text-sm font-medium">Moodle-Token</span>
              <input
                className={inputClass}
                type="password"
                autoComplete="off"
                placeholder="32-stelliger Token"
                value={moodleToken}
                onChange={(e) => setMoodleToken(e.target.value)}
              />
              <span className="mt-1 block text-xs text-slate-500 dark:text-neutral-400">
                Nur nötig, wenn Moodle mit deiner Anmeldung keinen Token ausgibt: Moodle › Profil › Einstellungen › Sicherheitsschlüssel.
              </span>
            </label>
          </>
        )}

        {step === 3 && (
          <>
            <h1 className="mb-1 flex items-center gap-2 text-xl font-semibold">
              <AlarmClock className="h-5 w-5 text-blue-600" /> Vorlesungs-Wecker <span className="text-sm font-normal text-slate-400">(optional)</span>
            </h1>
            <p className="mb-4 text-sm text-slate-500 dark:text-neutral-400">
              Weckt dich mit festem Vorlauf vor der ersten Vorlesung des Tages – auf Android als echter Alarm, auf dem iPhone als Mitteilung oder
              über die Uhr-App. Feinheiten (Wochentage, eigener Vorlauf) später unter Einstellungen › Wecker.
            </p>
            <label className="mb-3 flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={alarmOn} onChange={(e) => setAlarmOn(e.target.checked)} />
              Wecker einschalten
            </label>
            <div className={alarmOn ? "flex flex-wrap gap-1.5" : "pointer-events-none flex flex-wrap gap-1.5 opacity-50"}>
              {LEAD_PRESETS.map((m) => (
                <button
                  key={m}
                  onClick={() => setLead(m)}
                  className={
                    lead === m
                      ? "rounded-full bg-blue-600 px-3.5 py-1.5 text-sm font-medium text-white"
                      : "rounded-full bg-slate-900/5 px-3.5 py-1.5 text-sm font-medium dark:bg-white/10"
                  }
                >
                  {m === 90 ? "1,5 Std" : `${m / 60} Std`} vorher
                </button>
              ))}
            </div>
          </>
        )}

        {step === 4 && (
          <div className="py-4 text-center">
            <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-green-600" />
            <h1 className="text-xl font-semibold">Alles bereit</h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-neutral-400">
              Stundenplan: <b>{source ? source.label : "noch nicht importiert (später unter Einstellungen)"}</b>
              <br />
              Moodle-Kalender: <b>{calUrl.trim() ? "verbunden" : "nicht eingerichtet"}</b>
              <br />
              Wecker: <b>{alarmOn ? `${lead} Minuten vor der ersten Vorlesung` : "aus"}</b>
              <br />
              KI: <b>{aiKey.trim() ? "mit eigenem Schlüssel" : "aus (eingebaute Regeln)"}</b>
              <br />
              Du bleibst angemeldet; der Stundenplan wird lokal gespeichert und ist auch offline verfügbar.
            </p>
          </div>
        )}

        {error && <div className="mt-4 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</div>}

        <div className="mt-6 flex items-center justify-between gap-2">
          <Button variant="ghost" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0 || saving}>
            <ArrowLeft className="h-4 w-4" /> Zurück
          </Button>
          <div className="flex gap-2">
            {((step === 0 && !source) || (step === 1 && !calUrl.trim()) || (step === 2 && !aiKey.trim() && !moodleToken.trim())) && (
              <Button variant="ghost" onClick={() => setStep(step + 1)}>
                Überspringen
              </Button>
            )}
            <Button variant="primary" onClick={next} disabled={saving || testing}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {step === STEPS.length - 1 ? "Los geht's" : "Weiter"}
              {step < STEPS.length - 1 && <ArrowRight className="h-4 w-4" />}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
