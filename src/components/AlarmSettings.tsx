import { AlarmClock, BellRing, CalendarPlus, ChevronDown, Smartphone } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { DEFAULT_RULES, isIos, LEAD_PRESETS, SHORTCUT_NAME, type AlarmRules, type PlannedAlarm } from "../core/alarm";
import { CAPACITOR_PLATFORM, IS_CAPACITOR } from "../core/platform";
import { api, errorMessage } from "../lib/api";
import { fmtDuration, fmtShortDate, fmtTime } from "../lib/format";
import { openUrl } from "../lib/open";
import { useData } from "../lib/store";
import { Button, cx, inputClass } from "./ui";

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

function leadLabel(min: number): string {
  return min % 60 === 0 ? `${min / 60} Std` : min > 60 ? `${Math.floor(min / 60)},${String(Math.round(((min % 60) / 60) * 10))} Std` : `${min} Min`;
}

/** Settings + preview for the lecture alarm (rules sync to all devices of the account). */
export default function AlarmSettings() {
  const { lectures, showToast } = useData();
  const [rules, setRules] = useState<AlarmRules>(DEFAULT_RULES);
  const [loaded, setLoaded] = useState(false);
  const [custom, setCustom] = useState("");
  const [plan, setPlan] = useState<PlannedAlarm[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);

  useEffect(() => {
    api.alarm.rules().then((r) => {
      setRules(r);
      if (!(LEAD_PRESETS as readonly number[]).includes(r.leadMin)) setCustom(String(r.leadMin));
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (loaded) api.alarm.plan(rules).then(setPlan).catch(() => setPlan([]));
  }, [rules, lectures, loaded]);

  const save = useCallback(
    async (next: AlarmRules) => {
      setRules(next);
      try {
        await api.alarm.save(next);
        setStatus(await api.alarm.apply());
      } catch (e) {
        setStatus(errorMessage(e));
        showToast(errorMessage(e));
      }
    },
    [showToast],
  );

  async function exportIcs() {
    try {
      const r = await api.alarm.exportIcs();
      if (r) showToast(r.message);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  const next = plan[0];
  const isCustom = !(LEAD_PRESETS as readonly number[]).includes(rules.leadMin);
  const ios = isIos();

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <AlarmClock className="h-5 w-5 text-blue-600" />
          <div>
            <div className="text-sm font-medium">Vorlesungs-Wecker</div>
            <div className="text-xs text-slate-500 dark:text-neutral-400">Klingelt vor der ersten Vorlesung des Tages</div>
          </div>
        </div>
        <button
          role="switch"
          aria-checked={rules.enabled}
          onClick={() => save({ ...rules, enabled: !rules.enabled })}
          className={cx("relative h-7 w-12 shrink-0 rounded-full transition", rules.enabled ? "bg-green-500" : "bg-slate-300 dark:bg-neutral-600")}
        >
          <span className={cx("absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all", rules.enabled ? "left-[22px]" : "left-0.5")} />
        </button>
      </div>

      <div className={cx("space-y-4", !rules.enabled && "pointer-events-none opacity-50")}>
        <div>
          <div className="mb-1.5 text-xs font-medium text-slate-600 dark:text-neutral-300">Vorlauf vor Unterrichtsbeginn</div>
          <div className="flex flex-wrap items-center gap-1.5">
            {LEAD_PRESETS.map((m) => (
              <button
                key={m}
                onClick={() => {
                  setCustom("");
                  void save({ ...rules, leadMin: m });
                }}
                className={cx(
                  "rounded-full px-3.5 py-1.5 text-sm font-medium transition",
                  rules.leadMin === m && !isCustom ? "bg-blue-600 text-white" : "bg-slate-900/5 text-slate-700 dark:bg-white/10 dark:text-neutral-200",
                )}
              >
                {leadLabel(m)}
              </button>
            ))}
            <div className="flex items-center gap-1.5">
              <input
                className={cx(inputClass, "w-20", isCustom && "border-blue-500")}
                type="number"
                inputMode="numeric"
                min={5}
                max={600}
                step={5}
                placeholder="75"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onBlur={() => {
                  const n = Math.round(Number(custom));
                  if (custom && Number.isFinite(n) && n >= 5 && n <= 600) void save({ ...rules, leadMin: n });
                }}
              />
              <span className="text-sm text-slate-500">Min</span>
            </div>
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-xs font-medium text-slate-600 dark:text-neutral-300">An diesen Tagen</div>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d, i) => {
              const on = rules.weekdays.includes(i);
              return (
                <button
                  key={d}
                  onClick={() => save({ ...rules, weekdays: on ? rules.weekdays.filter((x) => x !== i) : [...rules.weekdays, i].sort() })}
                  className={cx(
                    "h-9 w-10 rounded-xl text-sm font-medium transition",
                    on ? "bg-blue-600 text-white" : "bg-slate-900/5 text-slate-600 dark:bg-white/10 dark:text-neutral-300",
                  )}
                >
                  {d}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={rules.skipOnline} onChange={(e) => save({ ...rules, skipOnline: e.target.checked })} />
          Online-Vorlesungen ignorieren (kein Weg zur Uni)
        </label>

        <div className="rounded-2xl bg-slate-900/[0.03] p-3 dark:bg-white/5">
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <BellRing className="h-3.5 w-3.5" /> Nächste Wecker
          </div>
          {plan.length === 0 ? (
            <div className="text-sm text-slate-500 dark:text-neutral-400">Keine anstehenden Vorlesungen an den gewählten Tagen.</div>
          ) : (
            <ul className="space-y-1 text-sm">
              {plan.slice(0, 5).map((a) => (
                <li key={a.dayKey} className="flex gap-2">
                  <span className="w-32 shrink-0 font-semibold tabular-nums">
                    {fmtShortDate(a.at)} {fmtTime(a.at)}
                  </span>
                  <span className="min-w-0 truncate text-slate-600 dark:text-neutral-300">
                    {fmtTime(a.lecture.startTs)} {a.lecture.title}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {next && <div className="mt-1 text-xs text-slate-500">Nächster Wecker in {fmtDuration(next.at - Math.floor(Date.now() / 1000))}</div>}
        </div>

        {status && <div className="text-xs text-slate-600 dark:text-neutral-300">{status}</div>}

        <div className="flex flex-wrap gap-2">
          <Button onClick={exportIcs}>
            <CalendarPlus className="h-4 w-4" /> Wecker als .ics (mit Alarm)
          </Button>
          {ios && next && (
            <Button onClick={() => openUrl(api.alarm.shortcutUrl(next.at))}>
              <Smartphone className="h-4 w-4" /> In Apple-Wecker übernehmen
            </Button>
          )}
        </div>

        {IS_CAPACITOR && CAPACITOR_PLATFORM === "android" && (
          <p className="text-xs text-slate-500 dark:text-neutral-400">
            Android: Der Wecker läuft als exakter Alarm über den Kanal „Vorlesungs-Wecker“ – auch bei geschlossener App und im Energiesparmodus.
            Ton und „Bitte nicht stören“-Ausnahme stellst du in den Kanal-Einstellungen der App ein.
          </p>
        )}
        {ios && (
          <div className="text-xs text-slate-500 dark:text-neutral-400">
            {IS_CAPACITOR ? "iOS: Die App plant lokale Mitteilungen. " : "iPhone im Browser: Importiere die .ics-Datei in den Kalender – der Alarm klingelt dann auch ohne App. "}
            Für einen echten Wecker in der Uhr-App:
            <button className="ml-1 inline-flex items-center font-medium text-blue-600" onClick={() => setShowShortcutHelp((v) => !v)}>
              Kurzbefehl einrichten <ChevronDown className={cx("h-3.5 w-3.5 transition", showShortcutHelp && "rotate-180")} />
            </button>
            {showShortcutHelp && (
              <ol className="mt-1 list-decimal space-y-0.5 pl-5">
                <li>App „Kurzbefehle“ öffnen › „+“ › Name: „{SHORTCUT_NAME}“.</li>
                <li>Aktion „Wecker erstellen“ hinzufügen, als Uhrzeit „Kurzbefehleingabe“ wählen.</li>
                <li>Unter „Details“ „Eingabe empfangen: Text“ aktivieren.</li>
                <li>Hier „In Apple-Wecker übernehmen“ tippen – der Wecker wird für den nächsten Vorlesungstag gestellt.</li>
              </ol>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
